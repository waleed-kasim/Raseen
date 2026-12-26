import { toTilawaWordKey } from './tilawaWordMap.js';

/**
 * Pure reducer and SRS policy for Tilawa v6 word-only memorization checker events.
 * Tajweed/pronunciation events are strictly rejected per Council Spec (`docs/TILAWA_ENGINE_SPEC.md`).
 */

export const TILAWA_MEMORIZATION_CLASSES = Object.freeze([
  'wrong_word',
  'omitted_word',
  'added_word',
  'skipped_passage',
]);

export const TILAWA_PRONUNCIATION_CLASSES = Object.freeze([
  'short_vowel',
  'long_vowel',
  'vowel_length',
  'consonant_h_ha',
  'consonant_ain_hamza',
  'consonant_sad_sin',
  'consonant_dad_dal',
  'consonant_ta_ta',
  'consonant_qaf_kaf',
  'consonant_dhal_zay',
  'consonant_tha_sin',
  'consonant_zha_dhal',
  'consonant_kha_ha',
  'consonant_shin_sin',
  'consonant_other',
  'missing_shadda',
  'madd_natural',
  'tafkheem',
  'ghunna',
  'qalqalah',
]);

export const TILAWA_ERROR_CLASSES = TILAWA_MEMORIZATION_CLASSES;

export function isPronunciationErrorClass(errorClass) {
  return TILAWA_PRONUNCIATION_CLASSES.includes(errorClass);
}

export const RECALL_LEVELS = Object.freeze({
  1: { level: 1, key: 'smooth', label: 'متقن' },
  2: { level: 2, key: 'slight_pause', label: 'تأمل بسيط' },
  3: { level: 3, key: 'hesitation', label: 'تردد' },
  4: { level: 4, key: 'hard_recall', label: 'توقف للتذكر' },
  5: { level: 5, key: 'stuck_recall', label: 'تعثر طويل' },
});

/**
 * Classify a silence duration (ms) into 5 recall difficulty levels (1 = smooth .. 5 = stuck).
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
 * Build a dynamic Arabic label for a skipped span:
 * - 1 word: "نسيان كلمة"
 * - 2 words: "نسيان كلمتين"
 * - 3+ words inside one ayah (partial): "تجاوز مقطع (X كلمات)"
 * - full single ayah (only when full count matches): "تجاوز آية Y"
 * - multi-ayah span: "تجاوز آيات Y–Z"
 */
export function formatSkipRangeLabel(spanKeys = [], errorClass = 'skipped_passage', ayahWordCounts = null) {
  const keys = Array.isArray(spanKeys) ? spanKeys.filter(Boolean) : [];
  if (keys.length === 1) return 'نسيان كلمة';
  if (keys.length === 2) return 'نسيان كلمتين';
  if (errorClass === 'omitted_word') {
    return keys.length === 2 ? 'نسيان كلمتين' : 'نسيان كلمة';
  }
  if (keys.length === 0) return 'تجاوز مقطع';
  const ayahs = Array.from(new Set(keys.map((k) => Number(String(k).split(':')[1])).filter((n) => n > 0))).sort((a, b) => a - b);
  if (ayahs.length > 1) {
    return `تجاوز آيات ${ayahs[0]}–${ayahs[ayahs.length - 1]}`;
  }
  if (ayahs.length === 1) {
    const ayahKey = ayahs[0];
    const fullCount = ayahWordCounts && (ayahWordCounts[ayahKey] ?? ayahWordCounts[String(ayahKey)]);
    if (typeof fullCount === 'number' && fullCount > 0 && keys.length >= fullCount) {
      return `تجاوز آية ${ayahKey}`;
    }
  }
  return `تجاوز مقطع (${keys.length} كلمات)`;
}

/**
 * Reduce a single Tilawa v6 `checker` event into a Record keyed by `event.id`.
 * Strictly word-only memorization: ignores all pronunciation/tajweed classes and `preRevealedKeys`.
 * @param {Record<string, object>} current
 * @param {object} event
 * @param {Set<string> | null} [allowedKeys]
 * @param {Set<string> | null} [preRevealedKeys]
 * @returns {Record<string, object>}
 */
export function applyVoiceCheckerEvent(current, event, allowedKeys = null, preRevealedKeys = null, ayahWordCounts = null) {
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

  if (state !== 'suspected' && state !== 'due' && state !== 'confirmed') {
    return prev;
  }

  const rawClass = String(event.errorClass || '');
  // Hard word-only lock: reject all tajweed/pronunciation events
  if (isPronunciationErrorClass(rawClass)) {
    return prev;
  }
  const errorClass = TILAWA_MEMORIZATION_CLASSES.includes(rawClass)
    ? rawClass
    : 'wrong_word';

  const existing = prev[id];
  const rawKey = toTilawaWordKey(event.location);
  const key = rawKey || null;
  if (allowedKeys && key && !allowedKeys.has(key)) {
    return prev;
  }
  if (preRevealedKeys && key && preRevealedKeys.has(key)) {
    return prev;
  }

  const rawSpan = Array.isArray(event.spanKeys) && event.spanKeys.length > 0
    ? event.spanKeys.filter((k) => (!allowedKeys || allowedKeys.has(k)) && (!preRevealedKeys || !preRevealedKeys.has(k)))
    : null;
  const spanKeys = rawSpan && rawSpan.length > 0 ? rawSpan : (existing?.spanKeys || null);
  // Classify 1-2 skipped words as omitted_word (نسيان كلمة / كلمتين), NOT skipped_passage (تجاوز آية)!
  const resolvedClass = (errorClass === 'skipped_passage' && spanKeys && spanKeys.length <= 2)
    ? 'omitted_word'
    : errorClass;
  const rangeLabel = spanKeys && (resolvedClass === 'skipped_passage' || resolvedClass === 'omitted_word')
    ? formatSkipRangeLabel(spanKeys, resolvedClass, ayahWordCounts)
    : (existing?.rangeLabel || null);
  const isApproximateSpan = Boolean(event.isApproximateSpan ?? existing?.isApproximateSpan ?? false);

  const expected = typeof event.expected === 'string' && event.expected.trim()
    ? event.expected.trim()
    : (existing?.expected || null);
  const observed = typeof event.observed === 'string' && event.observed.trim()
    ? event.observed.trim()
    : (existing?.observed || null);
  const confidence = typeof event.confidence === 'number'
    ? event.confidence
    : (existing?.confidence ?? null);

  if (
    existing &&
    existing.state === state &&
    existing.errorClass === resolvedClass &&
    existing.key === key &&
    existing.rangeLabel === rangeLabel &&
    JSON.stringify(existing.spanKeys || null) === JSON.stringify(spanKeys || null)
  ) {
    return prev;
  }

  return {
    ...prev,
    [id]: {
      id,
      state,
      errorClass: resolvedClass,
      isPronunciation: false,
      key,
      spanKeys,
      rangeLabel,
      isApproximateSpan,
      expected,
      observed,
      confidence,
      occurrence: event.occurrence ?? null,
      timeMs: typeof event.timeMs === 'number' ? event.timeMs : null,
    },
  };
}

/**
 * Removes the most recently recorded confirmed memorization mistake from checkerById.
 */
export function dismissLatestVoiceMistake(checkerById) {
  if (!checkerById || typeof checkerById !== 'object') {
    return { nextCheckerById: checkerById, dismissed: null };
  }

  const entries = Object.entries(checkerById).filter(([, entry]) => Boolean(entry) && !entry.isPronunciation);
  const confirmed = entries.filter(([, entry]) => entry.state === 'confirmed');
  const pool = confirmed.length > 0
    ? confirmed
    : entries.filter(([, entry]) => entry.state === 'due' || entry.state === 'suspected');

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

  const nextCheckerById = { ...checkerById };
  delete nextCheckerById[bestId];
  return { nextCheckerById, dismissed: bestEntry };
}

/**
 * Removes a specific mistake entry by its id from checkerById.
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
  const nextCheckerById = { ...checkerById };
  delete nextCheckerById[targetId];
  return { nextCheckerById, dismissed };
}

/**
 * Summarize memorization checker state into counts and per-word mark overlays
 * (marking full `spanKeys` for skipped passages and omitted spans).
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
    if (!entry || entry.isPronunciation || isPronunciationErrorClass(entry.errorClass)) continue;

    const keysToMark = Array.isArray(entry.spanKeys) && entry.spanKeys.length > 0
      ? entry.spanKeys
      : (entry.key ? [entry.key] : []);

    if (entry.state === 'confirmed') {
      confirmedCount += 1;
      if (entry.errorClass in countsByClass) {
        countsByClass[entry.errorClass] += 1;
      }
      confirmedEvents.push(entry);
      for (const mk of keysToMark) {
        const existing = marksByKey[mk];
        marksByKey[mk] = {
          state: 'confirmed',
          errorClass: entry.errorClass,
          rangeLabel: entry.rangeLabel || null,
          isApproximateSpan: Boolean(entry.isApproximateSpan),
          count: (existing?.count || 0) + 1,
        };
      }
    } else if (entry.state === 'due' || entry.state === 'suspected') {
      suspectedCount += 1;
      for (const mk of keysToMark) {
        if (!marksByKey[mk] || marksByKey[mk].state !== 'confirmed') {
          marksByKey[mk] = {
            state: entry.state === 'due' ? 'suspected' : 'suspected',
            errorClass: entry.errorClass,
            rangeLabel: entry.rangeLabel || null,
            isApproximateSpan: Boolean(entry.isApproximateSpan),
            count: marksByKey[mk]?.count || 1,
          };
        }
      }
    }
  }

  return { confirmedCount, suspectedCount, countsByClass, confirmedEvents, marksByKey };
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

export function calibrateVoiceWeights({ suggestion = null, report = null, userGrade, currentWeights = null, persist = true } = {}) {
  const grade = Number(userGrade);
  const weights = currentWeights ? { ...currentWeights } : getVoiceCalibrationWeights();
  if (!Number.isFinite(grade) || grade < 1 || grade > 5) return weights;
  if (!report && !suggestion) return weights;

  const expectedGrade = suggestion?.suggestedGrade ?? 5;
  const diff = expectedGrade - grade;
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
  const backtrackCount = Number(fluency.unjustifiedBacktrackCount ?? fluency.backtrackCount ?? 0);
  const selfCorrectionCount = Number(fluency.selfCorrectionCount || 0);

  const skips = Number(countsByClass.skipped_passage || 0);
  const nonSkips = Math.max(0, confirmedCount - skips);

  const errorPenalty = (nonSkips * 1.0 + skips * 2.8) * clampWeight('errorWeight', w.errorWeight);
  const recallPenalty = (RECALL_PENALTY_BY_LEVEL[maxRecallLevel] ?? 0) * clampWeight('recallWeight', w.recallWeight);
  const backtrackPenalty = Math.min(1.5, backtrackCount * clampWeight('backtrackWeight', w.backtrackWeight));
  const selfCorrectionPenalty = Math.min(1.0, selfCorrectionCount * clampWeight('selfCorrectionWeight', w.selfCorrectionWeight));

  const totalPenalty = Number((errorPenalty + recallPenalty + backtrackPenalty + selfCorrectionPenalty).toFixed(2));

  // With zero confirmed mistakes, never discourage the user over brief hesitations or engine doubts.
  if (confirmedCount <= 0) {
    if (maxRecallLevel >= 4 && totalPenalty >= 1.5) {
      return {
        suggestedGrade: 4,
        confirmedCount,
        countsByClass,
        maxRecallLevel,
        backtrackCount,
        selfCorrectionCount,
        totalPenalty,
      };
    }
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
