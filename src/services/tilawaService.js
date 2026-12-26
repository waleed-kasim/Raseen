import {
  applyVoiceCheckerEvent,
  classifyRecallPauseLevel,
  dismissLatestVoiceMistake,
  dismissVoiceMistakeById,
  formatSkipRangeLabel,
  summarizeVoiceMistakes,
} from './tilawaMistakes.js';
import { buildCompactReferenceIndex, toTilawaWordKey, validateTilawaTarget } from './tilawaWordMap.js';

/**
 * Locked Tilawa v6 Lite (`@tilawa/core@3.0.0`) voice service implementing the Council Spec:
 * - Single engine: `v6 Lite` (41.7 MB offline)
 * - Word-only memorization (`pronunciation: false`)
 * - Safe confirmation policy (`confirm: { after: 'delay', ms: 2500 }`, never `next-word`)
 * - Anti-spoiler, no-flicker reveal gate
 * - Full skipped-passage `spanKeys` resolution with boundary fallbacks
 * - Silence-only pause timer with speech gate and 3s anti-deadlock cap
 * - Word-level frontier & `preRevealedKeys` filtering
 */

export const TILAWA_ORT_VERSION = '1.30.0';
export const TILAWA_CONFIRM_DELAY_MS = 2500;
export const TILAWA_REVEAL_MIN_CONFIDENCE = 0.7;
export const TILAWA_REVEAL_MAX_PER = 0.25;
export const TILAWA_SPEECH_GATE_MIN_LEVEL = 0.22;
export const TILAWA_SPEECH_GATE_SUSTAIN_MS = 250;
export const TILAWA_TRACKER_SUSPEND_CAP_MS = 3000;
export const TILAWA_FIRST_LETTER_HINT_MS = 7000;
export const TILAWA_AUTO_REVEAL_MS = 21000;

const cachedReferenceIndices = new Map();
const cachedReferencePromises = new Map();

// Shared singleton engine across review pages so navigating never reloads the ONNX models
const sharedEngine = {
  tilawaInstance: null,
  referenceIndex: null,
  preparePromise: null,
  progress: 0,
  loadingStage: null,
  progressListeners: new Set(),
};
let backgroundPrewarmScheduled = false;

export function prewarmTilawaInBackground() {
  if (typeof window === 'undefined') return;
  if (backgroundPrewarmScheduled || sharedEngine.tilawaInstance || sharedEngine.preparePromise) return;
  backgroundPrewarmScheduled = true;

  const run = async () => {
    if (sharedEngine.tilawaInstance || sharedEngine.preparePromise) return;
    const ctrl = createTilawaController();
    ctrl.prepare().catch(() => { });
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    window.setTimeout(run, 1200);
  }
}

export function prepareTilawaMicrophone() {
  try {
    if (typeof window === 'undefined' || !navigator?.mediaDevices?.getUserMedia) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    const context = new AudioCtx();
    void context.resume().catch(() => { });
    const stream = navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    stream.catch(() => { });
    let released = false;
    return {
      context,
      stream,
      release() {
        if (released) return;
        released = true;
        void stream.then((s) => s.getTracks().forEach((t) => t.stop()), () => { });
        void context.close().catch(() => { });
      },
    };
  } catch {
    return null;
  }
}

export function resolveTilawaAssetBase() {
  if (typeof window !== 'undefined' && window.location) {
    if (window.location.protocol === 'file:') {
      return 'raseen-tilawa://bundle/tilawa/v6/';
    }
    return new URL('./tilawa/v6/', window.location.href).href;
  }
  return './tilawa/v6/';
}

export async function loadCompactReferenceIndex(assetBase = resolveTilawaAssetBase()) {
  const cacheKey = `${assetBase}reference/ref-v6-45.json`;
  if (cachedReferenceIndices.has(cacheKey)) return cachedReferenceIndices.get(cacheKey);
  if (cachedReferencePromises.has(cacheKey)) return cachedReferencePromises.get(cacheKey);

  const p = (async () => {
    const res = await fetch(cacheKey);
    if (!res.ok) {
      throw new Error(`Reference load failed: HTTP ${res.status}`);
    }
    const json = await res.json();
    const index = buildCompactReferenceIndex(json);
    cachedReferenceIndices.set(cacheKey, index);
    return index;
  })();

  cachedReferencePromises.set(cacheKey, p);
  try {
    return await p;
  } catch (err) {
    cachedReferencePromises.delete(cacheKey);
    throw err;
  }
}

function normalizeTilawaError(err) {
  const name = err?.name || '';
  const reason = err?.reason || '';
  const msg = String(err?.message || '').toLowerCase();

  if (msg.includes('surah_not_in_reference')) return 'SURAH_NOT_IN_REFERENCE';
  if (msg.includes('ayah_not_in_reference')) return 'AYAH_NOT_IN_REFERENCE';
  if (msg.includes('reference_unavailable')) return 'REFERENCE_UNAVAILABLE';
  if (msg.includes('not_prepared')) return 'NOT_PREPARED';
  if (name === 'MicrophoneError' || reason === 'denied' || msg.includes('permission') || msg.includes('notallowederror')) {
    if (reason === 'insecure-context') return 'INSECURE_CONTEXT';
    if (reason === 'unavailable' || msg.includes('notfounderror')) return 'MIC_UNAVAILABLE';
    return 'MIC_DENIED';
  }
  if (msg.includes('out of memory') || msg.includes('oom')) return 'MODEL_OOM_HINT';
  if (name === 'AbortError' || msg.includes('aborted')) return 'ABORTED';
  return 'MODEL_OR_SESSION_ERROR';
}

function buildSpanKeysForEvent(ev, orderedKeys, keyOrder, lastStableLockedIdx, preRevealedKeys, recentSkipGaps = []) {
  const locKey = toTilawaWordKey(ev?.location);
  const locIdx = locKey ? keyOrder.get(locKey) : undefined;
  if (typeof locIdx !== 'number' || orderedKeys.length === 0) {
    return { spanKeys: null, isApproximateSpan: false };
  }

  const isPassageSkip = ev.errorClass === 'skipped_passage';
  const expectedTokens = typeof ev.expected === 'string'
    ? ev.expected.trim().split(/\s+/).filter(Boolean)
    : [];

  let startIdx = locIdx;
  let endIdx = locIdx;
  let isApproximateSpan = false;

  // First check if a real multi-word locked gap already covered `locIdx` (handles 2500ms delayed confirmation!)
  const matchedGap = Array.isArray(recentSkipGaps)
    ? recentSkipGaps.find((g) => locIdx >= g.startIdx && locIdx <= g.endIdx)
    : null;

  if (matchedGap) {
    startIdx = matchedGap.startIdx;
    endIdx = matchedGap.endIdx;
    isApproximateSpan = false;
  } else if (isPassageSkip) {
    // Only span words that are ACTUALLY evidenced as skipped — NEVER invent words forward to the end of the ayah!
    if (expectedTokens.length > 1) {
      if (lastStableLockedIdx >= 0 && lastStableLockedIdx + 1 < locIdx) {
        startIdx = lastStableLockedIdx + 1;
      }
      endIdx = Math.min(orderedKeys.length - 1, startIdx + expectedTokens.length - 1);
    } else if (lastStableLockedIdx >= 0 && lastStableLockedIdx + 1 < locIdx) {
      // Gap between last cleanly locked word and the reported location (stop AT locIdx, not end of ayah)
      startIdx = lastStableLockedIdx + 1;
      endIdx = locIdx;
      isApproximateSpan = true;
    } else {
      // Engine reported only a single word location with no multi-word evidence — keep exact 1-word span
      startIdx = locIdx;
      endIdx = locIdx;
      isApproximateSpan = false;
    }
  } else if (expectedTokens.length > 1) {
    endIdx = Math.min(orderedKeys.length - 1, startIdx + expectedTokens.length - 1);
  }

  const rawSpan = orderedKeys.slice(startIdx, endIdx + 1).filter((k) => !preRevealedKeys.has(k));
  return {
    spanKeys: rawSpan.length > 0 ? rawSpan : null,
    isApproximateSpan,
  };
}

/**
 * Create a serialized, generation-fenced Tilawa v6 Lite voice controller.
 */
export function createTilawaController(options = {}) {
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : () => { };
  const createTilawaFn = options.createTilawaFn || null;
  const loadReferenceFn = options.loadReferenceFn || loadCompactReferenceIndex;
  const useShared = !options.createTilawaFn && !options.isolated;

  let generation = 0;
  let opQueue = Promise.resolve();
  let localTilawaInstance = null;
  let localReferenceIndex = null;

  const getEngine = () => (useShared ? sharedEngine : {
    tilawaInstance: localTilawaInstance,
    referenceIndex: localReferenceIndex,
  });

  const setEngine = (inst, refIdx) => {
    if (useShared) {
      sharedEngine.tilawaInstance = inst;
      sharedEngine.referenceIndex = refIdx;
    } else {
      localTilawaInstance = inst;
      localReferenceIndex = refIdx;
    }
  };

  let activeSession = null;
  let activeMic = null;
  let activeUnsubscribe = null;
  let activeTarget = null;
  let activeAllowedKeys = null;
  let activePreRevealedKeys = new Set();
  let activeOrderedKeys = [];
  let activeKeyOrder = new Map();
  let activeAyahWordCounts = {};
  let checkerById = {};
  let capabilities = null;
  let currentKey = null;
  let lastStableLockedIdx = -1;
  let recentSkipGaps = [];
  let trackerState = 'idle';
  let uncertainStateSinceMs = 0;

  // Silence-only pause timer with speech gate & 3s anti-deadlock cap
  let lastTickAt = 0;
  let silentPauseMs = 0;
  let noiseFloor = 0.08;
  let sustainedSpeechMs = 0;
  let currentIsSpeaking = false;
  let waitingKeyOverride = null;
  let recallMarksByKey = {};
  let selfCorrectionCount = 0;
  let pauseTimer = null;

  const micLevelListeners = new Set();
  const notifyMicLevel = (payload) => {
    for (const fn of micLevelListeners) {
      try {
        fn(payload);
      } catch {
        // Ignore subscriber error
      }
    }
  };
  const subscribeMicLevel = (fn) => {
    if (typeof fn !== 'function') return () => { };
    micLevelListeners.add(fn);
    return () => micLevelListeners.delete(fn);
  };

  const hasActiveMistakeOnKey = (key) => {
    if (!key) return false;
    for (const entry of Object.values(checkerById)) {
      if (!entry) continue;
      if (entry.state !== 'suspected' && entry.state !== 'due' && entry.state !== 'confirmed') continue;
      if (entry.key === key) return true;
      if (Array.isArray(entry.spanKeys) && entry.spanKeys.includes(key)) return true;
    }
    return false;
  };

  const buildFluencySnapshot = () => {
    let maxRecallLevel = 1;
    for (const m of Object.values(recallMarksByKey)) {
      if (m && m.level > maxRecallLevel) maxRecallLevel = m.level;
    }
    return {
      recallMarksByKey,
      maxRecallLevel,
      backtrackCount: 0,
      unjustifiedBacktrackCount: 0,
      selfCorrectionCount,
    };
  };

  const upsertRecallMark = (key, level, reason) => {
    if (!key || level < 2) return;
    const prev = recallMarksByKey[key];
    if (prev && prev.level >= level && (!reason || prev.reason === reason)) return;
    recallMarksByKey = {
      ...recallMarksByKey,
      [key]: {
        level: Math.max(prev?.level || 1, level),
        reason: prev?.level > level ? prev.reason : (reason || prev?.reason || 'pause'),
      },
    };
  };

  const stopPauseTimer = () => {
    if (pauseTimer) {
      clearInterval(pauseTimer);
      pauseTimer = null;
    }
  };

  const startPauseTimer = () => {
    stopPauseTimer();
    lastTickAt = Date.now();
    silentPauseMs = 0;
    sustainedSpeechMs = 0;
    uncertainStateSinceMs = 0;

    pauseTimer = setInterval(() => {
      if (!activeMic) return;
      const now = Date.now();
      const dt = Math.max(0, now - lastTickAt);
      lastTickAt = now;

      const isUncertainTracker =
        trackerState === 'ambiguous' || trackerState === 'lost' || trackerState === 'acquiring';
      let isSuspended = false;
      if (isUncertainTracker) {
        if (!uncertainStateSinceMs) uncertainStateSinceMs = now;
        isSuspended = now - uncertainStateSinceMs < TILAWA_TRACKER_SUSPEND_CAP_MS;
      } else {
        uncertainStateSinceMs = 0;
      }

      if (currentIsSpeaking) {
        silentPauseMs = 0;
      } else if (!isSuspended) {
        silentPauseMs += dt;
      }

      const level = classifyRecallPauseLevel(silentPauseMs);
      const targetKey = waitingKeyOverride || currentKey || null;
      // Never latch a permanent recall penalty while the engine itself is uncertain/acquiring
      if (level >= 2 && targetKey && !isUncertainTracker) {
        upsertRecallMark(targetKey, level, 'pause');
      }
      const showFirstLetterHint =
        silentPauseMs >= TILAWA_FIRST_LETTER_HINT_MS && silentPauseMs < TILAWA_AUTO_REVEAL_MS;

      emit({
        pauseElapsedMs: silentPauseMs,
        showFirstLetterHint,
        ...(level >= 2 ? { fluency: buildFluencySnapshot() } : {}),
      });
    }, 400);
  };

  const initialEngine = getEngine();
  const alreadyReady = Boolean(initialEngine.tilawaInstance && initialEngine.referenceIndex);

  let snapshot = {
    phase: alreadyReady ? 'ready' : 'idle',
    progress: alreadyReady ? 1 : 0,
    loadingStage: null,
    micLevel: 0,
    isSpeaking: false,
    pauseElapsedMs: 0,
    showFirstLetterHint: false,
    currentKey: null,
    activeTargetId: null,
    checkerById: {},
    summary: summarizeVoiceMistakes({}),
    capabilities: null,
    fluency: { recallMarksByKey: {}, maxRecallLevel: 1, backtrackCount: 0, unjustifiedBacktrackCount: 0, selfCorrectionCount: 0 },
    errorCode: null,
  };
  let lastLevelEmitAt = 0;

  const emit = (patch) => {
    snapshot = { ...snapshot, ...patch };
    onUpdate(snapshot);
  };

  const serialize = (fn) => {
    const run = opQueue.then(fn, fn);
    opQueue = run.catch(() => { });
    return run;
  };

  const cleanupCapture = async () => {
    stopPauseTimer();
    const mic = activeMic;
    const sess = activeSession;
    const unsub = activeUnsubscribe;

    activeMic = null;
    activeSession = null;
    activeUnsubscribe = null;

    let finalEvents = [];
    if (mic) {
      try {
        const res = await mic.stop();
        if (Array.isArray(res)) finalEvents = res;
      } catch {
        // Ignore stop errors on already closed handle
      }
    } else if (sess) {
      try {
        const res = await sess.end();
        if (Array.isArray(res)) finalEvents = res;
      } catch {
        // Ignore end errors
      }
    }

    if (finalEvents.length > 0) {
      for (const ev of finalEvents) {
        handleEvent(ev);
      }
    }

    if (typeof unsub === 'function') {
      try {
        unsub();
      } catch {
        // Ignore
      }
    }
  };

  const handleEvent = (ev) => {
    if (!ev || typeof ev !== 'object') return;

    if (ev.type === 'capabilities') {
      capabilities = {
        supported: ev.supported || [],
        modelVersion: ev.modelVersion || null,
        referenceVersion: ev.referenceVersion || 'ref-v6-45',
        tier: 'lite',
        backend: ev.backend || 'wasm',
      };
      emit({ capabilities });
      return;
    }

    if (ev.type === 'position') {
      trackerState = ev.state || 'idle';
      if (ev.state !== 'locked') return;

      // Anti-Spoiler, No-Flicker Gate: ignore holds, spanHolds, withdrawn words, low confidence, high PER, or active mistakes
      if (ev.hold || ev.spanHold) return;

      const withdrawnKeys = new Set(
        Array.isArray(ev.withdrawn)
          ? ev.withdrawn.map((w) => toTilawaWordKey(w?.word || w)).filter(Boolean)
          : []
      );
      if (currentKey && withdrawnKeys.has(currentKey)) {
        currentKey = null;
        emit({ currentKey: null, verifiedSpanKeys: [] });
        return;
      }

      const firstObserved = Array.isArray(ev.observed) ? ev.observed[0] : null;
      if (!firstObserved) return;

      // NOTE: per @tilawa/core events.d.ts, `confidence` and `per` live on PositionCandidate (`ev.observed[0]`);
      // also check `ev` directly as fallback for contract/mock events.
      const candConfidence = typeof firstObserved.confidence === 'number' ? firstObserved.confidence : ev.confidence;
      const candPer = typeof firstObserved.per === 'number' ? firstObserved.per : ev.per;
      if (typeof candConfidence === 'number' && candConfidence < TILAWA_REVEAL_MIN_CONFIDENCE) return;
      if (typeof candPer === 'number' && candPer > TILAWA_REVEAL_MAX_PER) return;

      const obsKey = toTilawaWordKey(firstObserved.word);
      if (!obsKey || withdrawnKeys.has(obsKey)) return;
      if (activeAllowedKeys && !activeAllowedKeys.has(obsKey)) return;
      if (hasActiveMistakeOnKey(obsKey)) return;

      // Extract the exact engine-verified span from `firstObserved.span` (eliminates guesswork catch-up band-aids!)
      const verifiedSpanKeys = [];
      const spanStartKey = firstObserved.span?.start ? toTilawaWordKey(firstObserved.span.start) : null;
      const spanEndKey = firstObserved.span?.end ? toTilawaWordKey(firstObserved.span.end) : obsKey;
      const spanStartIdx = spanStartKey ? activeKeyOrder.get(spanStartKey) : undefined;
      const spanEndIdx = spanEndKey ? activeKeyOrder.get(spanEndKey) : activeKeyOrder.get(obsKey);
      if (typeof spanStartIdx === 'number' && typeof spanEndIdx === 'number' && spanStartIdx <= spanEndIdx) {
        for (let i = spanStartIdx; i <= spanEndIdx; i += 1) {
          const k = activeOrderedKeys[i];
          if (!k || withdrawnKeys.has(k) || hasActiveMistakeOnKey(k)) continue;
          verifiedSpanKeys.push(k);
        }
      } else {
        verifiedSpanKeys.push(obsKey);
      }

      const prevLockedIdx = lastStableLockedIdx;
      const obsIdx = activeKeyOrder.get(obsKey);
      let refinedSkipSpan = false;
      if (typeof obsIdx === 'number' && obsIdx > lastStableLockedIdx) {
        // When the reciter cleanly resumes locking after a gap, refine any skip/omission inside [prevLockedIdx+1 .. obsIdx-1]
        // to the EXACT skipped word range (e.g., 4 exact skipped words — not 1 word and not the whole ayah).
        if (prevLockedIdx >= 0 && obsIdx > prevLockedIdx + 1) {
          const gapStart = prevLockedIdx + 1;
          const gapEnd = obsIdx - 1;
          // Record the exact skipped interval so delayed checker events (confirm: delay 2500ms) still match the full gap!
          recentSkipGaps.push({ startIdx: gapStart, endIdx: gapEnd });
          if (recentSkipGaps.length > 20) recentSkipGaps.shift();
          const gapSpan = activeOrderedKeys
            .slice(gapStart, gapEnd + 1)
            .filter((k) => !activePreRevealedKeys.has(k));
          if (gapSpan.length > 0) {
            const nextChecker = { ...checkerById };
            for (const [entryId, entry] of Object.entries(nextChecker)) {
              if (!entry || (entry.errorClass !== 'skipped_passage' && entry.errorClass !== 'omitted_word')) continue;
              const eIdx = entry.key ? activeKeyOrder.get(entry.key) : undefined;
              if (typeof eIdx !== 'number' || eIdx < gapStart || eIdx > gapEnd) continue;
              const refinedClass = gapSpan.length <= 2 ? 'omitted_word' : 'skipped_passage';
              const refinedLabel = formatSkipRangeLabel(gapSpan, refinedClass, activeAyahWordCounts);
              if (
                entry.errorClass !== refinedClass ||
                entry.rangeLabel !== refinedLabel ||
                JSON.stringify(entry.spanKeys || null) !== JSON.stringify(gapSpan)
              ) {
                nextChecker[entryId] = {
                  ...entry,
                  errorClass: refinedClass,
                  spanKeys: gapSpan,
                  rangeLabel: refinedLabel,
                  isApproximateSpan: false,
                };
                refinedSkipSpan = true;
              }
            }
            if (refinedSkipSpan) {
              checkerById = nextChecker;
            }
          }
        }
        lastStableLockedIdx = obsIdx;
      }

      currentKey = obsKey;
      waitingKeyOverride = null;
      silentPauseMs = 0;
      uncertainStateSinceMs = 0;
      // Clear brief hesitation mark once the reciter reads the word cleanly
      let clearedBriefRecall = false;
      if (recallMarksByKey[obsKey] && recallMarksByKey[obsKey].level <= 3) {
        const nextRecall = { ...recallMarksByKey };
        delete nextRecall[obsKey];
        recallMarksByKey = nextRecall;
        clearedBriefRecall = true;
      }
      emit({
        currentKey,
        verifiedSpanKeys,
        pauseElapsedMs: 0,
        showFirstLetterHint: false,
        ...(refinedSkipSpan ? { checkerById } : {}),
        ...(clearedBriefRecall ? { fluency: buildFluencySnapshot() } : {}),
      });
      return;
    }

    if (ev.type === 'checker') {
      let enrichedEv = ev;
      if (
        (ev.errorClass === 'skipped_passage' || ev.errorClass === 'omitted_word') &&
        (ev.state === 'confirmed' || ev.state === 'due')
      ) {
        const { spanKeys, isApproximateSpan } = buildSpanKeysForEvent(
          ev,
          activeOrderedKeys,
          activeKeyOrder,
          lastStableLockedIdx,
          activePreRevealedKeys,
          recentSkipGaps
        );
        if (spanKeys) {
          enrichedEv = { ...ev, spanKeys, isApproximateSpan };
        }
      }

      const prevEntry = ev.id ? checkerById[String(ev.id)] : null;
      const nextMap = applyVoiceCheckerEvent(
        checkerById,
        enrichedEv,
        activeAllowedKeys,
        activePreRevealedKeys,
        activeAyahWordCounts
      );
      if (nextMap !== checkerById) {
        checkerById = nextMap;
        let fluencyChanged = false;
        // Only count self-correction if an error was actually CONFIRMED first — never penalize engine's own resolved doubts!
        if (ev.state === 'resolved' && prevEntry && prevEntry.state === 'confirmed') {
          selfCorrectionCount += 1;
          fluencyChanged = true;
        }
        emit({
          checkerById,
          summary: summarizeVoiceMistakes(checkerById),
          ...(fluencyChanged ? { fluency: buildFluencySnapshot() } : {}),
        });
      }
    }
  };

  async function prepare() {
    return serialize(async () => {
      const eng = getEngine();
      if (eng.tilawaInstance && eng.referenceIndex) {
        emit({ phase: 'ready', progress: 1, errorCode: null });
        return;
      }

      const myGen = ++generation;
      await cleanupCapture();

      if (useShared && sharedEngine.preparePromise) {
        emit({
          phase: 'preparing',
          progress: sharedEngine.progress || 0,
          loadingStage: sharedEngine.loadingStage || 'model',
          errorCode: null,
        });
        const onSharedProgress = (p) => {
          if (generation === myGen) emit(p);
        };
        sharedEngine.progressListeners.add(onSharedProgress);
        try {
          await sharedEngine.preparePromise;
        } catch {
          // Fall through to retry if previous prepare failed
        } finally {
          sharedEngine.progressListeners.delete(onSharedProgress);
        }
        const refreshed = getEngine();
        if (refreshed.tilawaInstance && refreshed.referenceIndex) {
          emit({ phase: 'ready', progress: 1, loadingStage: null, errorCode: null });
          return;
        }
      }

      emit({ phase: 'preparing', progress: 0, loadingStage: 'model', errorCode: null });
      await new Promise((r) => setTimeout(r, 0));

      const doLoad = async () => {
        const assetBase = resolveTilawaAssetBase();
        const wasmPaths = `${assetBase}runtime/ort/${TILAWA_ORT_VERSION}/`;
        const createFn = createTilawaFn || (await import('@tilawa/core/web')).createTilawa;
        const requestedThreads =
          typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
            ? Math.min(4, Math.max(2, navigator.hardwareConcurrency))
            : 2;
        const [instance, refIdx] = await Promise.all([
          createFn({
            assetBase,
            wasmPaths,
            providers: ['wasm'],
            threads: requestedThreads,
            onProgress: (p) => {
              const frac = typeof p?.fraction === 'number' ? Math.max(0, Math.min(1, p.fraction)) : 0;
              const stage = p?.stage === 'warmup' ? 'warmup' : 'model';
              if (useShared) {
                sharedEngine.progress = frac;
                sharedEngine.loadingStage = stage;
                for (const listener of sharedEngine.progressListeners) {
                  listener({ progress: frac, loadingStage: stage });
                }
              }
              if (generation === myGen) {
                emit({ progress: frac, loadingStage: stage });
              }
            },
          }),
          loadReferenceFn(assetBase),
        ]);
        return { instance, refIdx };
      };

      try {
        const loadPromise = doLoad();
        if (useShared) sharedEngine.preparePromise = loadPromise;
        const { instance, refIdx } = await loadPromise;
        if (useShared && sharedEngine.preparePromise === loadPromise) {
          sharedEngine.preparePromise = null;
        }

        if (generation !== myGen) {
          if (!useShared) {
            try {
              await instance.dispose();
            } catch {
              // Ignore late dispose
            }
          } else {
            setEngine(instance, refIdx);
          }
          return;
        }

        setEngine(instance, refIdx);
        emit({ phase: 'ready', progress: 1, loadingStage: null, errorCode: null });
      } catch (err) {
        if (useShared) sharedEngine.preparePromise = null;
        if (generation !== myGen) return;
        emit({
          phase: 'error',
          errorCode: normalizeTilawaError(err),
        });
        throw err;
      }
    });
  }

  function cancelPrepare() {
    generation += 1;
    emit({
      phase: getEngine().tilawaInstance ? 'ready' : 'idle',
      progress: getEngine().tilawaInstance ? 1 : 0,
      loadingStage: null,
      errorCode: null,
    });
  }

  async function start(target, startOptions = {}) {
    return serialize(async () => {
      const myGen = ++generation;
      let pendingPreparedMic = startOptions?.prepared || null;
      await cleanupCapture();
      if (generation !== myGen) {
        pendingPreparedMic?.release?.();
        return;
      }

      const eng = getEngine();
      if (!eng.tilawaInstance || !eng.referenceIndex) {
        pendingPreparedMic?.release?.();
        emit({ phase: 'error', errorCode: 'NOT_PREPARED' });
        throw new Error('NOT_PREPARED');
      }

      const validated = validateTilawaTarget(target, eng.referenceIndex);
      if (!validated.valid) {
        pendingPreparedMic?.release?.();
        emit({ phase: 'error', errorCode: validated.reason || 'INVALID_RANGE' });
        throw new Error(validated.reason || 'INVALID_RANGE');
      }

      activeTarget = validated.target;
      activeOrderedKeys = validated.keys;
      activeKeyOrder = new Map(validated.keys.map((k, idx) => [k, idx]));
      activeAyahWordCounts = {};
      for (const k of validated.keys) {
        const ayahNum = Number(String(k).split(':')[1]);
        if (ayahNum > 0) {
          activeAyahWordCounts[ayahNum] = (activeAyahWordCounts[ayahNum] || 0) + 1;
        }
      }
      activeAllowedKeys = new Set(validated.keys);
      activePreRevealedKeys = new Set(
        Array.isArray(startOptions?.preRevealedKeys)
          ? startOptions.preRevealedKeys
          : (Array.isArray(target?.preRevealedKeys) ? target.preRevealedKeys : [])
      );
      checkerById = {};
      capabilities = null;
      currentKey = null;
      lastStableLockedIdx = -1;
      recentSkipGaps = [];
      trackerState = 'idle';
      uncertainStateSinceMs = 0;
      waitingKeyOverride = null;
      silentPauseMs = 0;
      sustainedSpeechMs = 0;
      noiseFloor = 0.08;
      recallMarksByKey = {};
      selfCorrectionCount = 0;

      emit({
        phase: 'starting',
        currentKey: null,
        activeTargetId: validated.target.targetId,
        pauseElapsedMs: 0,
        showFirstLetterHint: false,
        checkerById: {},
        summary: summarizeVoiceMistakes({}),
        fluency: buildFluencySnapshot(),
        errorCode: null,
      });

      const onLevel = (db) => {
        if (generation !== myGen) return;
        const now = Date.now();
        const dt = lastLevelEmitAt ? Math.min(250, now - lastLevelEmitAt) : 0;
        if (now - lastLevelEmitAt < 80) return;
        lastLevelEmitAt = now;
        const level = Number.isFinite(db) ? Math.max(0, Math.min(1, (db + 55) / 50)) : 0;

        // Track gentle ambient noise floor when quiet
        if (level < 0.2) {
          noiseFloor = noiseFloor * 0.92 + level * 0.08;
        }
        const speechThreshold = Math.max(TILAWA_SPEECH_GATE_MIN_LEVEL, noiseFloor + 0.1);
        if (level > speechThreshold) {
          sustainedSpeechMs += dt;
        } else {
          sustainedSpeechMs = 0;
        }
        currentIsSpeaking = sustainedSpeechMs >= TILAWA_SPEECH_GATE_SUSTAIN_MS;
        if (currentIsSpeaking) {
          silentPauseMs = 0;
        }
        notifyMicLevel({ micLevel: level, isSpeaking: currentIsSpeaking });
      };

      try {
        // Hard word-only lock + safe delay confirmation (never `next-word`)
        const session = eng.tilawaInstance.startMemorization(
          {
            surah: validated.target.surah,
            fromAyah: validated.target.fromAyah,
            toAyah: validated.target.toAyah,
          },
          {
            pronunciation: false,
            confirm: { after: 'delay', ms: TILAWA_CONFIRM_DELAY_MS },
          }
        );
        const unsub = session.subscribe(handleEvent);
        activeSession = session;
        activeUnsubscribe = unsub;

        const listenOpts = { onLevel };
        if (pendingPreparedMic) {
          listenOpts.prepared = pendingPreparedMic;
          pendingPreparedMic = null;
        }
        const mic = await eng.tilawaInstance.listen(session, listenOpts);
        if (generation !== myGen) {
          try {
            await mic.stop();
          } catch {
            // Stop late microphone handle immediately
          }
          if (typeof unsub === 'function') unsub();
          return;
        }

        activeMic = mic;
        startPauseTimer();
        emit({
          phase: 'listening',
          activeTargetId: validated.target.targetId,
          micLevel: 0,
          isSpeaking: false,
          errorCode: null,
        });
      } catch (err) {
        pendingPreparedMic?.release?.();
        await cleanupCapture();
        if (generation !== myGen) return;
        emit({
          phase: 'error',
          errorCode: normalizeTilawaError(err),
        });
        throw err;
      }
    });
  }

  async function stop(reason = 'user') {
    return serialize(async () => {
      generation += 1;
      if (!activeSession && !activeMic) {
        return null;
      }

      emit({ phase: 'stopping' });
      const sess = activeSession;
      const target = activeTarget;
      await cleanupCapture();

      const summary = summarizeVoiceMistakes(checkerById);
      const fluency = buildFluencySnapshot();
      const report = target
        ? {
          sessionId: sess?.id || `local-${Date.now()}`,
          targetId: target.targetId,
          chunkId: target.chunkId,
          status: reason === 'canceled' || reason === 'error' ? 'canceled' : 'completed',
          reason,
          checkerById: { ...checkerById },
          summary,
          fluency,
          capabilities,
        }
        : null;

      emit({
        phase: getEngine().tilawaInstance ? 'ready' : 'idle',
        micLevel: 0,
        isSpeaking: false,
        pauseElapsedMs: 0,
        showFirstLetterHint: false,
        currentKey: null,
        summary,
        fluency,
      });

      return report;
    });
  }

  async function dispose() {
    return serialize(async () => {
      generation += 1;
      await cleanupCapture();
      if (!useShared) {
        if (localTilawaInstance) {
          try {
            await localTilawaInstance.dispose();
          } catch {
            // Ignore dispose error
          }
        }
        localTilawaInstance = null;
      }
      activeTarget = null;
      activeAllowedKeys = null;
      activePreRevealedKeys = new Set();
      checkerById = {};
      currentKey = null;
      emit({
        phase: getEngine().tilawaInstance ? 'ready' : 'idle',
        progress: getEngine().tilawaInstance ? 1 : 0,
        micLevel: 0,
        isSpeaking: false,
        pauseElapsedMs: 0,
        showFirstLetterHint: false,
        currentKey: null,
        checkerById: {},
        summary: summarizeVoiceMistakes({}),
        capabilities: null,
        errorCode: null,
      });
    });
  }

  function resetPauseTimer(nextWaitingKey = null) {
    lastTickAt = Date.now();
    silentPauseMs = 0;
    if (nextWaitingKey) {
      waitingKeyOverride = nextWaitingKey;
    }
    emit({ pauseElapsedMs: 0, showFirstLetterHint: false });
  }

  function dismissLatestMistake() {
    const { nextCheckerById, dismissed } = dismissLatestVoiceMistake(checkerById);
    if (!dismissed) return null;
    checkerById = nextCheckerById;
    emit({
      checkerById,
      summary: summarizeVoiceMistakes(checkerById),
    });
    return dismissed;
  }

  function dismissMistakeById(mistakeId) {
    const { nextCheckerById, dismissed } = dismissVoiceMistakeById(checkerById, mistakeId);
    if (!dismissed) return null;
    checkerById = nextCheckerById;
    emit({
      checkerById,
      summary: summarizeVoiceMistakes(checkerById),
    });
    return dismissed;
  }

  return {
    prepare,
    cancelPrepare,
    start,
    stop,
    dispose,
    resetPauseTimer,
    dismissLatestMistake,
    dismissMistakeById,
    subscribeMicLevel,
    getSnapshot: () => snapshot,
  };
}
