import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createTilawaController, getTilawaRecitationMode, getTilawaTier, prepareTilawaMicrophone } from '../services/tilawaService';
import { dismissLatestVoiceMistake, dismissVoiceMistakeById, summarizeVoiceMistakes } from '../services/tilawaMistakes';
import { SRSService } from '../services/srs';
import { recordVoiceSessionStats } from '../services/statsService';

/**
 * T3 React controller binding a review group's displayed targets to T1 tilawaService.
 * Stops capture on target change, reviewKey change, hidden document, or unmount.
 */
export function useVoiceRecitation({ reviewKey, targets = [], enabled = true }) {
  const controllerRef = useRef(null);
  const mountedRef = useRef(true);
  const reviewKeyRef = useRef(reviewKey);

  const [selectedTargetId, setSelectedTargetId] = useState('');
  const [reportState, setReportState] = useState({ reviewKey, reports: {} });
  const [snapshot, setSnapshot] = useState(() => ({
    phase: 'idle',
    tier: getTilawaTier(),
    progress: 0,
    loadingStage: null,
    micLevel: 0,
    isSpeaking: false,
    currentKey: null,
    summary: { confirmedCount: 0, suspectedCount: 0, countsByClass: {}, confirmedEvents: [], marksByKey: {} },
    capabilities: null,
    errorCode: null,
  }));

  const reportsByTarget = useMemo(
    () => (reportState.reviewKey === reviewKey ? reportState.reports : {}),
    [reportState, reviewKey]
  );

  const getController = useCallback(() => {
    if (!controllerRef.current) {
      controllerRef.current = createTilawaController({
        onUpdate: (next) => {
          if (mountedRef.current) {
            setSnapshot(next);
          }
        },
      });
    }
    return controllerRef.current;
  }, []);

  useEffect(() => {
    reviewKeyRef.current = reviewKey;
  }, [reviewKey]);

  const targetsRef = useRef(targets);
  useEffect(() => {
    targetsRef.current = targets;
  }, [targets]);

  const activeTargetId = snapshot.activeTargetId || selectedTargetId;
  const selectedTarget = useMemo(
    () => targets.find((t) => t.targetId === activeTargetId) || targets[0] || null,
    [targets, activeTargetId]
  );

  // Build quick wordId <-> canonical key lookup across all candidate targets
  const { wordIdToKey, keyToWordId, keyToWordText } = useMemo(() => {
    const w2k = new Map();
    const k2w = new Map();
    const k2t = new Map();
    for (const t of targets) {
      const displayBindings = t?.allBindings || t?.bindings;
      if (displayBindings) {
        for (const b of displayBindings) {
          if (!w2k.has(b.wordId)) w2k.set(b.wordId, b.key);
          if (!k2w.has(b.key)) k2w.set(b.key, b.wordId);
          if (b.text && !k2t.has(b.key)) k2t.set(b.key, b.text);
        }
      }
    }
    return { wordIdToKey: w2k, keyToWordId: k2w, keyToWordText: k2t };
  }, [targets]);

  const stop = useCallback(async (reason = 'user') => {
    const ctrl = controllerRef.current;
    if (!ctrl) return null;
    const captureReviewKey = reviewKeyRef.current;
    const report = await ctrl.stop(reason);
    if (report && report.status === 'completed') {
      const targetForReport = targetsRef.current.find((t) => t.targetId === report.targetId) || null;
      recordVoiceSessionStats(report, targetForReport);
    }
    if (mountedRef.current && report && captureReviewKey === reviewKeyRef.current) {
      setReportState((prev) => {
        const base = prev.reviewKey === captureReviewKey ? prev.reports : {};
        return {
          reviewKey: captureReviewKey,
          reports: {
            ...base,
            [report.targetId]: report,
          },
        };
      });
    }
    return report;
  }, []);

  const prepare = useCallback(async () => {
    await getController().prepare({ tier: getTilawaTier() });
  }, [getController]);

  const start = useCallback(async () => {
    if (!selectedTarget || !enabled) return;
    // Capture AudioContext + Mic synchronously inside the click gesture (required on iOS/Android)
    const preparedMic = prepareTilawaMicrophone();
    try {
      const ctrl = getController();
      const snap = ctrl.getSnapshot();
      const recMode = getTilawaRecitationMode();
      const wantedTier = recMode === 'accuracy' ? 'full' : getTilawaTier();
      if (snap.phase !== 'ready' || snap.tier !== wantedTier) {
        await ctrl.prepare({ tier: wantedTier });
      }
      await ctrl.start(selectedTarget, targets, { prepared: preparedMic, mode: recMode });
    } catch (err) {
      preparedMic?.release?.();
      throw err;
    }
  }, [getController, selectedTarget, targets, enabled]);

  const selectTarget = useCallback(async (nextId) => {
    await stop('target-change');
    setSelectedTargetId(nextId);
  }, [stop]);

  // Stop capture when reviewKey changes
  useEffect(() => {
    stop('navigation');
  }, [reviewKey, stop]);

  // Stop capture when disabled
  useEffect(() => {
    if (!enabled) {
      stop('disabled');
    }
  }, [enabled, stop]);

  // Dispose controller on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.dispose();
    };
  }, []);

  const chunkIds = useMemo(
    () => Array.from(new Set(targets.map((t) => t.chunkId).filter(Boolean))),
    [targets]
  );

  const suggestion = useMemo(
    () => SRSService.suggestGroupVoiceRating({ reportsByTarget, chunkIds }),
    [reportsByTarget, chunkIds]
  );

  const resetPauseTimer = useCallback((nextWordId = null) => {
    const nextKey = nextWordId ? (wordIdToKey.get(nextWordId) || null) : null;
    controllerRef.current?.resetPauseTimer?.(nextKey);
  }, [wordIdToKey]);

  const dismissMistakeById = useCallback((mistakeId) => {
    const dismissed = controllerRef.current?.dismissMistakeById?.(mistakeId) || null;
    const targetId = selectedTarget?.targetId;
    if (targetId && mistakeId != null) {
      setReportState((prev) => {
        const existing = prev.reports?.[targetId];
        if (!existing || !existing.checkerById) return prev;
        const { nextCheckerById, dismissed: reportDismissed } = dismissVoiceMistakeById(existing.checkerById, mistakeId);
        if (!reportDismissed) return prev;
        return {
          ...prev,
          reports: {
            ...prev.reports,
            [targetId]: {
              ...existing,
              checkerById: nextCheckerById,
              summary: summarizeVoiceMistakes(nextCheckerById),
            },
          },
        };
      });
    }
    return dismissed;
  }, [selectedTarget?.targetId]);

  const subscribeMicLevel = useCallback(
    (fn) => getController().subscribeMicLevel(fn),
    [getController]
  );

  const dismissLatestMistake = useCallback(() => {
    const dismissed = controllerRef.current?.dismissLatestMistake?.() || null;
    const targetId = selectedTarget?.targetId;
    if (targetId) {
      setReportState((prev) => {
        const existing = prev.reports?.[targetId];
        if (!existing || !existing.checkerById) return prev;
        const { nextCheckerById, dismissed: reportDismissed } = dismissLatestVoiceMistake(existing.checkerById);
        if (!reportDismissed) return prev;
        return {
          ...prev,
          reports: {
            ...prev.reports,
            [targetId]: {
              ...existing,
              checkerById: nextCheckerById,
              summary: summarizeVoiceMistakes(nextCheckerById),
            },
          },
        };
      });
    }
    return dismissed;
  }, [selectedTarget?.targetId]);

  return {
    targets,
    selectedTarget,
    selectedTargetId: selectedTarget?.targetId || '',
    wordIdToKey,
    keyToWordId,
    keyToWordText,
    phase: snapshot.phase,
    tier: snapshot.tier,
    recitationMode: snapshot.recitationMode || getTilawaRecitationMode(),
    progress: snapshot.progress,
    loadingStage: snapshot.loadingStage || null,
    micLevel: snapshot.micLevel || 0,
    isSpeaking: Boolean(snapshot.isSpeaking),
    pauseElapsedMs: snapshot.pauseElapsedMs || 0,
    error: snapshot.errorCode,
    currentKey: snapshot.currentKey,
    discoveryPrefixKeys: snapshot.discoveryPrefixKeys || [],
    marksByKey: snapshot.summary?.marksByKey || {},
    recallMarksByKey: snapshot.fluency?.recallMarksByKey || {},
    fluency: snapshot.fluency || { recallMarksByKey: {}, maxRecallLevel: 1, backtrackCount: 0, selfCorrectionCount: 0 },
    confirmedCount: snapshot.summary?.confirmedCount || 0,
    confirmedEvents: snapshot.summary?.confirmedEvents || [],
    countsByClass: snapshot.summary?.countsByClass || { wrong_word: 0, omitted_word: 0, added_word: 0, skipped_passage: 0 },
    reportsByTarget,
    lastReport: selectedTarget ? (reportsByTarget[selectedTarget.targetId] || null) : null,
    suggestion,
    prepare,
    start,
    stop,
    selectTarget,
    resetPauseTimer,
    dismissLatestMistake,
    dismissMistakeById,
    subscribeMicLevel,
  };
}
