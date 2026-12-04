import { toTilawaWordKey } from './tilawaWordMap.js';

/**
 * Pure T1 reducer and SRS policy for Tilawa checker events.
 */

export const TILAWA_ERROR_CLASSES = Object.freeze([
  'wrong_word',
  'omitted_word',
  'added_word',
  'skipped_passage',
]);

export const RECALL_LEVELS = Object.freeze({
  1: { level: 1, key: 'smooth', label: 'متقن' },
  2: { level: 2, key: 'slight_pause', label: 'تأمل بسيط' },
  3: { level: 3, key: 'hesitation', label: 'تردد' },
  4: { level: 4, key: 'hard_recall', label: 'توقف للتذكر' },
  5: { level: 5, key: 'stuck_recall', label: 'تعثر طويل' },
});

/**
 * Classify a pause duration (ms) into 5 recall difficulty levels (1 = smooth .. 5 = stuck).
 * @param {number} elapsedMs
 * @returns {1 | 2 | 3 | 4 | 5}
 */
export function classifyRecallPauseLevel(elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 3000) return 1;
  if (elapsedMs < 4500) return 2;
  if (elapsedMs < 7000) return 3;
  if (elapsedMs < 11000) return 4;
  return 5;
}

/**
 * Reduce a single Tilawa `checker` event into a Map/Record keyed by `event.id`.
 * - `suspected`: provisional mark
 * - `confirmed`: persistent mark for the session
 * - `resolved`: removes that event's mark and count immediately (self-correction)
 * - `uncertain`: never counts, removes any prior provisional mark for that id
 * @param {Record<string, object>} current
 * @param {object} event
 * @param {Set<string> | null} [allowedKeys]
 * @returns {Record<string, object>}
 */
export function applyVoiceCheckerEvent(current, event, allowedKeys = null) {
  const prev = current && typeof current === 'object' ? current : {};
  if (!event || event.type !== 'checker' || !event.id) return prev;

  const id = String(event.id);
  const state = event.state;

  if (state === 'resolved' || state === 'uncertain') {
    if (!(id in prev)) return prev;
    const next = { ...prev };
    delete next[id];
    return next;
  }

  if (state !== 'suspected' && state !== 'confirmed') {
    return prev;
  }

  const errorClass = TILAWA_ERROR_CLASSES.includes(event.errorClass)
    ? event.errorClass
    : 'wrong_word';

  const existing = prev[id];
  const rawKey = toTilawaWordKey(event.location);
  const key = rawKey || null;
  const spanKeys = Array.isArray(event.spanKeys) && event.spanKeys.length > 0
    ? event.spanKeys.filter((k) => !allowedKeys || allowedKeys.has(k))
    : null;
  const expected = typeof event.expected === 'string' && event.expected.trim()
    ? event.expected.trim()
    : (existing?.expected || null);
  if (
    existing &&
    existing.state === state &&
    existing.errorClass === errorClass &&
    existing.key === key &&
    JSON.stringify(existing.spanKeys || null) === JSON.stringify(spanKeys || existing?.spanKeys || null)
  ) {
    return prev;
  }

  return {
    ...prev,
    [id]: {
      id,
      state,
      errorClass,
      key,
      expected,
      spanKeys: spanKeys || existing?.spanKeys || null,
      occurrence: event.occurrence ?? null,
      timeMs: typeof event.timeMs === 'number' ? event.timeMs : null,
    },
  };
}

/**
 * Remove any checker entries whose mapped key is in `keysToClear` (used when a reciter backtracks to self-correct).
 * @param {Record<string, object>} checkerById
 * @param {Iterable<string>} keysToClear
 * @returns {Record<string, object>}
 */
export function clearErrorsForKeys(checkerById, keysToClear) {
  if (!checkerById || typeof checkerById !== 'object') return checkerById;
  const clearSet = new Set(Array.from(keysToClear || []).filter(Boolean));
  if (clearSet.size === 0) return checkerById;

  let changed = false;
  const next = {};
  for (const [id, entry] of Object.entries(checkerById)) {
    if (entry && entry.key && clearSet.has(entry.key)) {
      changed = true;
      continue;
    }
    next[id] = entry;
  }
  return changed ? next : checkerById;
}

/**
 * Removes the most recently recorded mistake from checkerById,
 * prioritizing confirmed mistakes before suspected ones.
 * @param {Record<string, object>} checkerById
 * @returns {{ nextCheckerById: Record<string, object>, dismissed: object|null }}
 */
export function dismissLatestVoiceMistake(checkerById) {
  if (!checkerById || typeof checkerById !== 'object') {
    return { nextCheckerById: checkerById, dismissed: null };
  }

  const entries = Object.entries(checkerById).filter(([, entry]) => Boolean(entry));
  const confirmed = entries.filter(([, entry]) => entry.state === 'confirmed');
  const pool = confirmed.length > 0
    ? confirmed
    : entries.filter(([, entry]) => entry.state === 'suspected');

  if (pool.length === 0) {
    return { nextCheckerById: checkerById, dismissed: null };
  }

  let bestId = pool[0][0];
  let bestEntry = pool[0][1];
  let bestTime = Number.isFinite(bestEntry.timeMs) ? bestEntry.timeMs : -1;

  for (let i = 1; i < pool.length; i += 1) {
    const [id, entry] = pool[i];
    const t = Number.isFinite(entry.timeMs) ? entry.timeMs : -1;
    if (t >= bestTime) {
      bestId = id;
      bestEntry = entry;
      bestTime = t;
    }
  }

  const nextCheckerById = {};
  for (const [id, entry] of entries) {
    if (id === bestId) continue;
    nextCheckerById[id] = entry;
  }
  return { nextCheckerById, dismissed: bestEntry };
}

/**
 * Removes a specific mistake entry by its id from checkerById.
 * @param {Record<string, object>} checkerById
 * @param {string|number} mistakeId
 * @returns {{ nextCheckerById: Record<string, object>, dismissed: object|null }}
 */
export function dismissVoiceMistakeById(checkerById, mistakeId) {
  if (!checkerById || typeof checkerById !== 'object' || mistakeId == null) {
    return { nextCheckerById: checkerById, dismissed: null };
  }
  const targetId = String(mistakeId);
  if (!(targetId in checkerById) || !checkerById[targetId]) {
    return { nextCheckerById: checkerById, dismissed: null };
  }
  const dismissed = checkerById[targetId];
  const nextCheckerById = {};
  for (const [id, entry] of Object.entries(checkerById)) {
    if (id === targetId || !entry) continue;
    nextCheckerById[id] = entry;
  }
  return { nextCheckerById, dismissed };
}

/**
 * Promote any unresolved `suspected` mistakes to `confirmed` at the end of an Accuracy Mode evaluation
 * (after the reciter has finished the passage and had full opportunity to self-correct).
 * @param {Record<string, object>} checkerById
 * @returns {Record<string, object>}
 */
export function promoteSuspectedMistakes(checkerById) {
  if (!checkerById || typeof checkerById !== 'object') return checkerById;
  let changed = false;
  const next = {};
  for (const [id, entry] of Object.entries(checkerById)) {
    if (entry && entry.state === 'suspected') {
      changed = true;
      next[id] = { ...entry, state: 'confirmed' };
    } else {
      next[id] = entry;
    }
  }
  return changed ? next : checkerById;
}

/**
 * Summarize checker state into counts and per-word mark overlays.
 * Distinct confirmed IDs at one word remain distinct in `confirmedEvents`.
 * @param {Record<string, object>} checkerById
 */
export function summarizeVoiceMistakes(checkerById) {
  const countsByClass = {
    wrong_word: 0,
    omitted_word: 0,
    added_word: 0,
    skipped_passage: 0,
  };
  const confirmedEvents = [];
  const marksByKey = {};
  let confirmedCount = 0;
  let suspectedCount = 0;

  if (!checkerById || typeof checkerById !== 'object') {
    return { confirmedCount, suspectedCount, countsByClass, confirmedEvents, marksByKey };
  }

  for (const entry of Object.values(checkerById)) {
    if (!entry) continue;
    if (entry.state === 'confirmed') {
      confirmedCount += 1;
      if (entry.errorClass in countsByClass) {
        countsByClass[entry.errorClass] += 1;
      }
      confirmedEvents.push(entry);
      const keysToMark = Array.isArray(entry.spanKeys) && entry.spanKeys.length > 0
        ? entry.spanKeys
        : (entry.key ? [entry.key] : []);
      for (const mk of keysToMark) {
        const existing = marksByKey[mk];
        marksByKey[mk] = {
          state: 'confirmed',
          errorClass: entry.errorClass,
          count: (existing?.count || 0) + 1,
        };
      }
    } else if (entry.state === 'suspected') {
      suspectedCount += 1;
      const keysToMark = Array.isArray(entry.spanKeys) && entry.spanKeys.length > 0
        ? entry.spanKeys
        : (entry.key ? [entry.key] : []);
      for (const mk of keysToMark) {
        if (!marksByKey[mk] || marksByKey[mk].state !== 'confirmed') {
          marksByKey[mk] = {
            state: 'suspected',
            errorClass: entry.errorClass,
            count: marksByKey[mk]?.count || 1,
          };
        }
      }
    }
  }

  return {
    confirmedCount,
    suspectedCount,
    countsByClass,
    confirmedEvents,
    marksByKey,
  };
}

const RECALL_PENALTY_BY_LEVEL = { 1: 0, 2: 0.25, 3: 0.6, 4: 1.45, 5: 1.85 };

export const VOICE_CALIBRATION_KEY = 'raseen.voice.calibration';

export const VOICE_WEIGHT_BOUNDS = Object.freeze({
  errorWeight: { default: 1.0, min: 0.65, max: 1.45, step: 0.05 },
  recallWeight: { default: 1.0, min: 0.55, max: 1.45, step: 0.05 },
  backtrackWeight: { default: 0.35, min: 0.15, max: 0.65, step: 0.03 },
  selfCorrectionWeight: { default: 0.25, min: 0.10, max: 0.50, step: 0.02 },
});

function clampWeight(name, value) {
  const b = VOICE_WEIGHT_BOUNDS[name];
  if (!b) return value;
  const num = Number(value);
  if (!Number.isFinite(num)) return b.default;
  return Number(Math.max(b.min, Math.min(b.max, num)).toFixed(3));
}

/**
 * Read bounded voice rating calibration weights from localStorage.
 */
export function getVoiceCalibrationWeights() {
  const defaults = {
    errorWeight: VOICE_WEIGHT_BOUNDS.errorWeight.default,
    recallWeight: VOICE_WEIGHT_BOUNDS.recallWeight.default,
    backtrackWeight: VOICE_WEIGHT_BOUNDS.backtrackWeight.default,
    selfCorrectionWeight: VOICE_WEIGHT_BOUNDS.selfCorrectionWeight.default,
    samplesCount: 0,
  };
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const raw = localStorage.getItem(VOICE_CALIBRATION_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      errorWeight: clampWeight('errorWeight', parsed.errorWeight),
      recallWeight: clampWeight('recallWeight', parsed.recallWeight),
      backtrackWeight: clampWeight('backtrackWeight', parsed.backtrackWeight),
      selfCorrectionWeight: clampWeight('selfCorrectionWeight', parsed.selfCorrectionWeight),
      samplesCount: Number.isInteger(parsed.samplesCount) ? parsed.samplesCount : 0,
    };
  } catch {
    return defaults;
  }
}

/**
 * Bounded adaptive update when user submits a manual grade that differs from the voice suggestion.
 * Never exceeds VOICE_WEIGHT_BOUNDS regardless of how many ratings are submitted.
 * @param {{ suggestion?: object | null, report?: object | null, userGrade: number, currentWeights?: object, persist?: boolean }} params
 */
export function calibrateVoiceWeights({ suggestion = null, report = null, userGrade, currentWeights = null, persist = true } = {}) {
  const grade = Number(userGrade);
  const weights = currentWeights ? { ...currentWeights } : getVoiceCalibrationWeights();
  if (!Number.isFinite(grade) || grade < 1 || grade > 5) return weights;
  if (!report && !suggestion) return weights;

  const expectedGrade = suggestion?.suggestedGrade ?? 5;
  const diff = expectedGrade - grade; // > 0 => user was stricter; < 0 => user was more lenient
  if (diff === 0) return weights;

  const direction = diff > 0 ? 1 : -1;
  const confirmedCount = Number(suggestion?.confirmedCount ?? report?.summary?.confirmedCount ?? 0);
  const maxRecallLevel = Number(suggestion?.maxRecallLevel ?? report?.fluency?.maxRecallLevel ?? 1);
  const backtrackCount = Number(suggestion?.backtrackCount ?? report?.fluency?.backtrackCount ?? 0);
  const selfCorrectionCount = Number(suggestion?.selfCorrectionCount ?? report?.fluency?.selfCorrectionCount ?? 0);

  const next = { ...weights, samplesCount: (weights.samplesCount || 0) + 1 };

  if (confirmedCount > 0) {
    next.errorWeight = clampWeight('errorWeight', weights.errorWeight + direction * VOICE_WEIGHT_BOUNDS.errorWeight.step);
  }
  if (maxRecallLevel >= 2) {
    next.recallWeight = clampWeight('recallWeight', weights.recallWeight + direction * VOICE_WEIGHT_BOUNDS.recallWeight.step);
  }
  if (backtrackCount > 0) {
    next.backtrackWeight = clampWeight('backtrackWeight', weights.backtrackWeight + direction * VOICE_WEIGHT_BOUNDS.backtrackWeight.step);
  }
  if (selfCorrectionCount > 0) {
    next.selfCorrectionWeight = clampWeight('selfCorrectionWeight', weights.selfCorrectionWeight + direction * VOICE_WEIGHT_BOUNDS.selfCorrectionWeight.step);
  }

  if (persist) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(VOICE_CALIBRATION_KEY, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota/unavailable errors
    }
  }

  return next;
}

/**
 * Read-only SRS grade suggestion for a finalized VoiceReport on an exact chunkId.
 * Combines confirmed errors, skipped passages, 5-level recall pauses, backtracks, and self-corrections,
 * using bounded user-calibrated weights.
 * @param {{ report?: object | null, chunkId?: string, weights?: object | null }} params
 */
export function suggestVoiceRatingForReport({ report, chunkId, weights = null } = {}) {
  if (!report || !chunkId || report.chunkId !== chunkId) return null;
  if (report.status !== 'completed') return null;

  const w = weights || getVoiceCalibrationWeights();
  const summary = report.summary || summarizeVoiceMistakes(report.checkerById);
  const confirmedCount = Number(summary.confirmedCount || 0);
  const countsByClass = summary.countsByClass || {
    wrong_word: 0,
    omitted_word: 0,
    added_word: 0,
    skipped_passage: 0,
  };

  const fluency = report.fluency || {};
  const maxRecallLevel = Number(fluency.maxRecallLevel || 1);
  // Only count unjustified/hesitation backtracks (not normal waqf/ibtida' repetitions)
  const backtrackCount = Number(fluency.unjustifiedBacktrackCount ?? fluency.backtrackCount ?? 0);
  const selfCorrectionCount = Number(fluency.selfCorrectionCount || 0);

  const skips = Number(countsByClass.skipped_passage || 0);
  const nonSkips = Math.max(0, confirmedCount - skips);

  const errorPenalty = (nonSkips * 1.0 + skips * 2.8) * clampWeight('errorWeight', w.errorWeight);
  const recallPenalty = (RECALL_PENALTY_BY_LEVEL[maxRecallLevel] ?? 0) * clampWeight('recallWeight', w.recallWeight);
  const backtrackPenalty = Math.min(1.5, backtrackCount * clampWeight('backtrackWeight', w.backtrackWeight));
  const selfCorrectionPenalty = Math.min(1.0, selfCorrectionCount * clampWeight('selfCorrectionWeight', w.selfCorrectionWeight));

  const totalPenalty = Number((errorPenalty + recallPenalty + backtrackPenalty + selfCorrectionPenalty).toFixed(2));

  if (confirmedCount <= 0 && totalPenalty < 0.75) {
    return null;
  }

  let suggestedGrade = 4;
  if (totalPenalty >= 4.8 || skips >= 2 || confirmedCount >= 5) {
    suggestedGrade = 1;
  } else if (totalPenalty >= 2.8) {
    suggestedGrade = 2;
  } else if (totalPenalty >= 1.8) {
    suggestedGrade = 3;
  } else {
    suggestedGrade = 4;
  }

  return {
    suggestedGrade,
    confirmedCount,
    countsByClass,
    maxRecallLevel,
    backtrackCount,
    selfCorrectionCount,
    totalPenalty,
  };
}
