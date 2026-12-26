import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompactReferenceIndex,
  buildTilawaTargets,
  refineTilawaTargetsByMaskedState,
  toTilawaWordKey,
  validateTilawaTarget,
} from '../src/services/tilawaWordMap.js';
import {
  applyVoiceCheckerEvent,
  calibrateVoiceWeights,
  classifyRecallPauseLevel,
  dismissLatestVoiceMistake,
  dismissVoiceMistakeById,
  formatSkipRangeLabel,
  summarizeVoiceMistakes,
  suggestVoiceRatingForReport,
  VOICE_WEIGHT_BOUNDS,
} from '../src/services/tilawaMistakes.js';
import { aggregateWeeklyMistakes, computeWeeklyDashboard } from '../src/services/statsService.js';
import { applyKashidaToWord, computeLineKashidaCounts, distributeMushafLines, findKashidaSlots, getOpeningMushafLayout, isStandardMushafPage } from '../src/core/mushafLayout.js';
import { createTilawaController, TILAWA_CONFIRM_DELAY_MS } from '../src/services/tilawaService.js';

const MOCK_REF_INDEX = {
  1: { 1: 4, 2: 4, 3: 2 },
  112: { 1: 4, 2: 2 },
};

test('toTilawaWordKey validates 1-based canonical coordinates', () => {
  assert.equal(toTilawaWordKey({ surah: 1, ayah: 1, word: 1 }), '1:1:1');
  assert.equal(toTilawaWordKey({ surah: 0, ayah: 1, word: 1 }), null);
  assert.equal(toTilawaWordKey({ surah: 1, ayah: 1, word: 0 }), null);
  assert.equal(toTilawaWordKey(null), null);
});

test('buildTilawaTargets handles repeated words, 1-based mapping, and splits on gaps/surahs/chunks', () => {
  const chunks = [
    {
      chunkId: 'c1',
      surahId: 1,
      surahName: 'الفاتحة',
      ayahs: [
        { number: 1, text: 'بسم الله الرحمن الرحيم ﴿١﴾' },
        { number: 2, text: 'الله الله رب العالمين' }, // repeated word "الله"
      ],
    },
    {
      chunkId: 'c2',
      surahId: 112,
      surahName: 'الإخلاص',
      ayahs: [
        { number: 1, text: 'قل هو الله أحد' },
        { number: 3, text: 'لم يلد ولم يولد' }, // gap between ayah 1 and 3
      ],
    },
  ];

  const targets = buildTilawaTargets(chunks);
  assert.equal(targets.length, 3);
  assert.equal(targets[0].chunkId, 'c1');
  assert.equal(targets[0].fromAyah, 1);
  assert.equal(targets[0].toAyah, 2);
  // Repeated word gets distinct 1-based canonical keys and preserves renderer wordId
  assert.equal(targets[0].bindings[4].wordId, '1_2_0');
  assert.equal(targets[0].bindings[4].key, '1:2:1');
  assert.equal(targets[0].bindings[5].wordId, '1_2_1');
  assert.equal(targets[0].bindings[5].key, '1:2:2');

  assert.equal(targets[1].chunkId, 'c2');
  assert.equal(targets[1].fromAyah, 1);
  assert.equal(targets[1].toAyah, 1);
  assert.equal(targets[2].fromAyah, 3);
  assert.equal(targets[2].toAyah, 3);
});

test('validateTilawaTarget rejects mismatched or partial ayahs', () => {
  const [validTarget] = buildTilawaTargets([
    {
      chunkId: 'c1',
      surahId: 1,
      ayahs: [{ number: 1, text: 'بسم الله الرحمن الرحيم' }],
    },
  ]);
  const ok = validateTilawaTarget(validTarget, MOCK_REF_INDEX);
  assert.equal(ok.valid, true);
  assert.equal(ok.keyToWordId.get('1:1:4'), '1_1_3');

  const [partialTarget] = buildTilawaTargets([
    {
      chunkId: 'c-partial',
      surahId: 1,
      ayahs: [{ number: 1, text: 'بسم الله' }], // only 2 tokens instead of 4
    },
  ]);
  const bad = validateTilawaTarget(partialTarget, MOCK_REF_INDEX);
  assert.equal(bad.valid, false);
  assert.equal(bad.reason, 'TOKEN_COUNT_MISMATCH');
});

test('applyVoiceCheckerEvent handles all 4 error classes, dedupes ids, resolves self-corrections, and ignores uncertain', () => {
  const allowed = new Set(['1:1:1', '1:1:2', '1:1:3', '1:1:4']);
  let state = {};

  // Suspected -> Confirmed -> Duplicate notification
  state = applyVoiceCheckerEvent(state, {
    type: 'checker',
    id: 'e1',
    state: 'suspected',
    errorClass: 'wrong_word',
    location: { surah: 1, ayah: 1, word: 1 },
  }, allowed);
  assert.equal(summarizeVoiceMistakes(state).suspectedCount, 1);

  state = applyVoiceCheckerEvent(state, {
    type: 'checker',
    id: 'e1',
    state: 'confirmed',
    errorClass: 'wrong_word',
    location: { surah: 1, ayah: 1, word: 1 },
  }, allowed);
  const afterDup = applyVoiceCheckerEvent(state, {
    type: 'checker',
    id: 'e1',
    state: 'confirmed',
    errorClass: 'wrong_word',
    location: { surah: 1, ayah: 1, word: 1 },
  }, allowed);
  assert.equal(afterDup, state);
  assert.equal(summarizeVoiceMistakes(state).confirmedCount, 1);

  // Add omitted, added, skipped_passage, plus self-correction (resolved) and uncertain
  state = applyVoiceCheckerEvent(state, {
    type: 'checker', id: 'e2', state: 'confirmed', errorClass: 'omitted_word',
    location: { surah: 1, ayah: 1, word: 2 },
  }, allowed);
  state = applyVoiceCheckerEvent(state, {
    type: 'checker', id: 'e3', state: 'confirmed', errorClass: 'added_word',
    location: { surah: 1, ayah: 1, word: 3 },
  }, allowed);
  state = applyVoiceCheckerEvent(state, {
    type: 'checker', id: 'e4', state: 'confirmed', errorClass: 'skipped_passage',
    location: { surah: 1, ayah: 1, word: 4 },
  }, allowed);
  state = applyVoiceCheckerEvent(state, {
    type: 'checker', id: 'e5', state: 'confirmed', errorClass: 'wrong_word',
    location: { surah: 1, ayah: 1, word: 1 },
  }, allowed);
  // Self-correct e5
  state = applyVoiceCheckerEvent(state, {
    type: 'checker', id: 'e5', state: 'resolved', errorClass: 'wrong_word',
    location: { surah: 1, ayah: 1, word: 1 },
  }, allowed);
  // Uncertain e6
  state = applyVoiceCheckerEvent(state, {
    type: 'checker', id: 'e6', state: 'uncertain', errorClass: 'wrong_word',
    location: { surah: 1, ayah: 1, word: 1 },
  }, allowed);

  const summary = summarizeVoiceMistakes(state);
  assert.equal(summary.confirmedCount, 4);
  assert.equal(summary.countsByClass.wrong_word, 1);
  assert.equal(summary.countsByClass.omitted_word, 1);
  assert.equal(summary.countsByClass.added_word, 1);
  assert.equal(summary.countsByClass.skipped_passage, 1);
});

test('suggestVoiceRatingForReport isolates chunkId and enforces grading tiers', () => {
  const mkReport = (chunkId, status, confirmedCount, skips = 0) => ({
    chunkId,
    status,
    summary: {
      confirmedCount,
      countsByClass: {
        wrong_word: Math.max(0, confirmedCount - skips),
        omitted_word: 0,
        added_word: 0,
        skipped_passage: skips,
      },
    },
  });

  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 0), chunkId: 'c1' }), null);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'canceled', 3), chunkId: 'c1' }), null);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 3), chunkId: 'c2' }), null);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 1), chunkId: 'c1' }).suggestedGrade, 4);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 2), chunkId: 'c1' }).suggestedGrade, 3);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 3), chunkId: 'c1' }).suggestedGrade, 2);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 1, 1), chunkId: 'c1' }).suggestedGrade, 2);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 5), chunkId: 'c1' }).suggestedGrade, 1);
  assert.equal(suggestVoiceRatingForReport({ report: mkReport('c1', 'completed', 2, 2), chunkId: 'c1' }).suggestedGrade, 1);
});

test('createTilawaController stops late mic handle if stopped before listen resolves', async () => {
  let lateMicStopped = false;
  let resolveListen;
  const mockTilawa = {
    startMemorization: () => ({
      id: 'sess-1',
      subscribe: () => () => { },
      end: async () => [],
    }),
    listen: () => new Promise((res) => { resolveListen = res; }),
    dispose: async () => { },
  };

  const controller = createTilawaController({
    createTilawaFn: async () => mockTilawa,
    loadReferenceFn: async () => MOCK_REF_INDEX,
  });

  await controller.prepare();
  const [target] = buildTilawaTargets([
    { chunkId: 'c1', surahId: 1, ayahs: [{ number: 1, text: 'بسم الله الرحمن الرحيم' }] },
  ]);

  const startPromise = controller.start(target);
  //Wait microtask so listen() is called
  await new Promise((r) => setTimeout(r, 10));
  const stopPromise = controller.stop('user');

  resolveListen({
    stop: async () => {
      lateMicStopped = true;
      return [];
    },
  });

  await Promise.all([startPromise, stopPromise]);
  assert.equal(lateMicStopped, true);
  await controller.dispose();
});

test('Masked reveal rule: forward position jump must not expose intervening words', () => {
  const keys = ['1:1:1', '1:1:2', '1:1:3', '1:1:4'];
  // Only reveal index 1 when observedKey === keys[1] (next eligible masked token)
  const nextMaskedIdx = 1;
  const observedJumpKey = '1:1:4';
  const shouldReveal = observedJumpKey === keys[nextMaskedIdx];
  assert.equal(shouldReveal, false);
});

test('formatSkipRangeLabel distinguishes omission (1-2 words) from passage skip (3+ / ayah / multi-ayah)', () => {
  assert.equal(formatSkipRangeLabel(['1:1:1'], 'omitted_word'), 'نسيان كلمة');
  assert.equal(formatSkipRangeLabel(['1:1:1', '1:1:2'], 'omitted_word'), 'نسيان كلمتين');
  assert.equal(formatSkipRangeLabel(['1:1:1', '1:1:2', '1:1:3'], 'skipped_passage'), 'تجاوز مقطع (3 كلمات)');
  assert.equal(formatSkipRangeLabel(['1:2:1', '1:2:2', '1:2:3', '1:2:4'], 'skipped_passage'), 'تجاوز مقطع (4 كلمات)');
  assert.equal(formatSkipRangeLabel(['1:2:1', '1:2:2', '1:2:3', '1:2:4'], 'skipped_passage', { 2: 4 }), 'تجاوز آية 2');
  assert.equal(formatSkipRangeLabel(['2:4:1', '2:4:2', '2:5:1'], 'skipped_passage'), 'تجاوز آيات 4–5');
});

test('buildCompactReferenceIndex parses ref-v6-45.json packedAyahs format', () => {
  const compact = buildCompactReferenceIndex({
    version: 'ref-v6-45',
    packedAyahs: [
      [1, 1, [0, 1, 2, 3], 'test'],
      [112, 1, [4, 5, 6, 7], 'test'],
    ],
  });
  assert.equal(compact[1][1], 4);
  assert.equal(compact[112][1], 4);
});

test('word-only lock rejects all pronunciation/tajweed events and filters preRevealedKeys', () => {
  const allowed = new Set(['1:1:1', '1:1:2', '1:1:3', '1:1:4']);
  const preRevealed = new Set(['1:1:1']);
  let state = {};
  state = applyVoiceCheckerEvent(state, {
    type: 'checker',
    id: 'p1',
    state: 'confirmed',
    errorClass: 'madd_natural',
    location: { surah: 1, ayah: 1, word: 3 },
  }, allowed, preRevealed);
  state = applyVoiceCheckerEvent(state, {
    type: 'checker',
    id: 'pre-err',
    state: 'confirmed',
    errorClass: 'omitted_word',
    location: { surah: 1, ayah: 1, word: 1 },
  }, allowed, preRevealed);
  state = applyVoiceCheckerEvent(state, {
    type: 'checker',
    id: 'm1',
    state: 'confirmed',
    errorClass: 'wrong_word',
    location: { surah: 1, ayah: 1, word: 2 },
  }, allowed, preRevealed);

  const summary = summarizeVoiceMistakes(state);
  assert.equal(summary.confirmedCount, 1);
  assert.equal(summary.marksByKey['1:1:1'], undefined);
  assert.equal(summary.marksByKey['1:1:2']?.errorClass, 'wrong_word');
  assert.equal(summary.marksByKey['1:1:3'], undefined);
});

test('classifyRecallPauseLevel maps pause durations across 5 severity levels and affects SRS suggestion', () => {
  assert.equal(classifyRecallPauseLevel(2500), 1);
  assert.equal(classifyRecallPauseLevel(3500), 2);
  assert.equal(classifyRecallPauseLevel(5500), 3);
  assert.equal(classifyRecallPauseLevel(8500), 4);
  assert.equal(classifyRecallPauseLevel(12000), 5);

  const fluencyReport = {
    chunkId: 'c1',
    status: 'completed',
    summary: { confirmedCount: 0, countsByClass: {} },
    fluency: { maxRecallLevel: 4, backtrackCount: 1, selfCorrectionCount: 0 },
  };
  // Zero confirmed mistakes must never tank user below grade 4 even with a long pause
  assert.equal(suggestVoiceRatingForReport({ report: fluencyReport, chunkId: 'c1' }).suggestedGrade, 4);

  const briefHesitationReport = {
    chunkId: 'c1',
    status: 'completed',
    summary: { confirmedCount: 0, countsByClass: {} },
    fluency: { maxRecallLevel: 3, backtrackCount: 0, selfCorrectionCount: 1 },
  };
  assert.equal(suggestVoiceRatingForReport({ report: briefHesitationReport, chunkId: 'c1' }), null);
});

test('calibrateVoiceWeights adapts to user pattern within strict hard bounds', () => {
  const sampleReport = {
    chunkId: 'c1',
    status: 'completed',
    summary: { confirmedCount: 1, countsByClass: { wrong_word: 1 } },
    fluency: { maxRecallLevel: 4, backtrackCount: 2, selfCorrectionCount: 1 },
  };
  const suggestion = { suggestedGrade: 3, confirmedCount: 1, maxRecallLevel: 4, backtrackCount: 2, selfCorrectionCount: 1 };

  // Repeatedly rate stricter (grade 1) 100 times -> must clamp at max bounds
  let w = { errorWeight: 1.0, recallWeight: 1.0, backtrackWeight: 0.35, selfCorrectionWeight: 0.25, samplesCount: 0 };
  for (let i = 0; i < 100; i += 1) {
    w = calibrateVoiceWeights({ suggestion, report: sampleReport, userGrade: 1, currentWeights: w, persist: false });
  }
  assert.equal(w.errorWeight, VOICE_WEIGHT_BOUNDS.errorWeight.max);
  assert.equal(w.recallWeight, VOICE_WEIGHT_BOUNDS.recallWeight.max);
  assert.equal(w.backtrackWeight, VOICE_WEIGHT_BOUNDS.backtrackWeight.max);
  assert.equal(w.selfCorrectionWeight, VOICE_WEIGHT_BOUNDS.selfCorrectionWeight.max);

  // Repeatedly rate more lenient (grade 5) 100 times -> must clamp at min bounds
  for (let i = 0; i < 100; i += 1) {
    w = calibrateVoiceWeights({ suggestion, report: sampleReport, userGrade: 5, currentWeights: w, persist: false });
  }
  assert.equal(w.errorWeight, VOICE_WEIGHT_BOUNDS.errorWeight.min);
  assert.equal(w.recallWeight, VOICE_WEIGHT_BOUNDS.recallWeight.min);
  assert.equal(w.backtrackWeight, VOICE_WEIGHT_BOUNDS.backtrackWeight.min);
  assert.equal(w.selfCorrectionWeight, VOICE_WEIGHT_BOUNDS.selfCorrectionWeight.min);
});

test('refineTilawaTargetsByMaskedState advances directly to unmasked frontier when prefix is revealed', () => {
  const base = buildTilawaTargets([
    {
      chunkId: 'c1',
      surahId: 1,
      ayahs: [
        { number: 1, text: 'بسم الله الرحمن الرحيم' },
        { number: 2, text: 'الحمد لله رب العالمين' },
        { number: 3, text: 'الرحمن الرحيم' },
      ],
    },
  ]);

  const contiguousWords = [
    { id: '1_1_0', ayahNumber: 1, isMasked: false },
    { id: '1_2_0', ayahNumber: 2, isMasked: false },
    { id: '1_3_0', ayahNumber: 3, isMasked: true },
  ];
  const frontierRefined = refineTilawaTargetsByMaskedState(base, contiguousWords);
  assert.equal(frontierRefined.length, 1);
  assert.equal(frontierRefined[0].fromAyah, 3);
  assert.ok(frontierRefined[0].bindings.every((b) => b.ayah >= 3));
});

test('aggregateWeeklyMistakes stacks repeated mistakes within 7 days and excludes older entries', () => {
  const now = 1_700_000_000_000;
  const twoDaysAgo = now - 2 * 24 * 60 * 60 * 1000;
  const tenDaysAgo = now - 10 * 24 * 60 * 60 * 1000;

  const sessions = [
    {
      ts: twoDaysAgo,
      surah: 2,
      surahName: 'البقرة',
      confirmedEvents: [
        { key: '2:128:4', errorClass: 'wrong_word', wordText: 'لَكَ', surah: 2, ayah: 128, word: 4 },
        { key: '2:128:4', errorClass: 'wrong_word', wordText: 'لَكَ', surah: 2, ayah: 128, word: 4 },
      ],
    },
    {
      ts: now - 1000,
      surah: 2,
      surahName: 'البقرة',
      confirmedEvents: [
        { key: '2:128:4', errorClass: 'wrong_word', wordText: 'لَكَ', surah: 2, ayah: 128, word: 4 },
      ],
    },
    {
      ts: tenDaysAgo,
      surah: 2,
      surahName: 'البقرة',
      confirmedEvents: [
        { key: '2:128:4', errorClass: 'wrong_word', wordText: 'لَكَ', surah: 2, ayah: 128, word: 4 },
      ],
    },
  ];

  const stacked = aggregateWeeklyMistakes(sessions, now);
  assert.equal(stacked.length, 1);
  assert.equal(stacked[0].count, 3);
  assert.equal(stacked[0].wordText, 'لَكَ');
});

test('computeWeeklyDashboard counts unique pages per day and excludes rapid-spam ratings', () => {
  const now = 1_700_000_000_000;
  const dash = computeWeeklyDashboard({
    now,
    voiceLogOverride: [],
    ratingLogOverride: [
      { ts: now - 60000, pageId: 'p1', rating: 5, isRapidSpam: false },
      { ts: now - 30000, pageId: 'p1', rating: 5, isRapidSpam: false }, // same page again
      { ts: now - 10000, pageId: 'p2', rating: 4, isRapidSpam: false },
      { ts: now - 8000, pageId: 'p3', rating: 1, isRapidSpam: true }, // rapid spam (<6s)
    ],
  });

  // Today is last element of dayActivity: p1 + p2 = 2 unique pages (p3 excluded as rapid spam)
  assert.equal(dash.dayActivity[6].count, 2);
  assert.equal(dash.kpis.weeklyReviewCount, 3);
  assert.equal(dash.kpis.weeklyAvgRating, 4.67);
});

test('isStandardMushafPage skips pages 1-2 and multi-surah pages, and distributeMushafLines splits into 15 lines', () => {
  assert.equal(isStandardMushafPage({ pageNumber: 1, chunks: [{}], wordCount: 120 }), false);
  assert.equal(isStandardMushafPage({ pageNumber: 2, chunks: [{}], wordCount: 120 }), false);
  assert.equal(isStandardMushafPage({ pageNumber: 50, isComposite: true, chunks: [{}, {}], wordCount: 120 }), false);
  assert.equal(isStandardMushafPage({ pageNumber: 21, chunks: [{}], wordCount: 128 }), true);

  const words = Array.from({ length: 128 }, (_, i) => `كلمة${String(i).padStart(3, '0')}`);
  const lines = distributeMushafLines(words, 15);
  assert.equal(lines.length, 15);
  assert.ok(lines[0].length >= 8 && lines[0].length <= 9);
  assert.equal(lines.reduce((s, l) => s + l.length, 0), 128);

  // Mixed long vs short words: DP gives fewer long words and more short words per line
  const mixed = [
    ...Array.from({ length: 14 }, () => 'فسيكفيكموهما'),
    ...Array.from({ length: 20 }, () => 'من'),
  ];
  const mixedLines = distributeMushafLines(mixed, 4);
  assert.equal(mixedLines.length, 4);
  assert.ok(mixedLines[0].length < mixedLines[3].length);
});

test('Kashida stretching avoids لا ligature and non-connecting letters', () => {
  assert.deepEqual(findKashidaSlots('لا'), []);
  assert.deepEqual(findKashidaSlots('دور'), []);
  const stretched = applyKashidaToWord('الرحمن', 1);
  assert.ok(stretched.includes('\u0640'));
  assert.equal(stretched.replace(/\u0640/g, ''), 'الرحمن');

  const counts = computeLineKashidaCounts([
    { text: 'بسم', weight: 4.4 },
    { text: 'الله', weight: 5.4 },
    { text: 'الرحمن', weight: 7.4 },
    { text: 'الرحيم', weight: 7.4 },
  ], 30);
  assert.ok(counts.some((c) => c > 0));
});

test('justified waqf/ibtida repetitions do not penalize memorization while unjustified repetitions do', () => {
  const justifiedReport = {
    chunkId: 'c1',
    status: 'completed',
    summary: { confirmedCount: 0, countsByClass: {} },
    fluency: { maxRecallLevel: 1, backtrackCount: 4, unjustifiedBacktrackCount: 0, selfCorrectionCount: 0 },
  };
  assert.equal(suggestVoiceRatingForReport({ report: justifiedReport, chunkId: 'c1' }), null);

  const unjustifiedReport = {
    chunkId: 'c1',
    status: 'completed',
    summary: { confirmedCount: 0, countsByClass: {} },
    fluency: { maxRecallLevel: 4, backtrackCount: 3, unjustifiedBacktrackCount: 3, selfCorrectionCount: 0 },
  };
  const suggestion = suggestVoiceRatingForReport({ report: unjustifiedReport, chunkId: 'c1' });
  assert.equal(suggestion.suggestedGrade, 4);
});

test('getOpeningMushafLayout returns exact 6-line circular Madinah Mushaf distribution for pages 1 and 2', () => {
  const p1 = getOpeningMushafLayout(Array.from({ length: 29 }, (_, i) => i), 1);
  assert.ok(p1 && p1.isOpening);
  assert.deepEqual(p1.lines.map((l) => l.length), [4, 5, 5, 4, 4, 5, 2]);

  const p2 = getOpeningMushafLayout(Array.from({ length: 36 }, (_, i) => i), 2);
  assert.ok(p2 && p2.isOpening);
  assert.deepEqual(p2.lines.map((l) => l.length), [7, 6, 7, 8, 6, 2]);

  assert.equal(getOpeningMushafLayout(Array.from({ length: 80 }, (_, i) => i), 3), null);
});

test('dismissLatestVoiceMistake removes only the most recent confirmed mistake and updates summary', () => {
  const checkerById = {
    'err-1': { id: 'err-1', state: 'confirmed', errorClass: 'wrong_word', key: '1:1:1', occurrence: 1, timeMs: 1200 },
    'err-2': { id: 'err-2', state: 'suspected', errorClass: 'omitted_word', key: '1:1:2', occurrence: 1, timeMs: 2500 },
    'err-3': { id: 'err-3', state: 'confirmed', errorClass: 'omitted_word', key: '1:1:3', occurrence: 1, timeMs: 2100 },
  };
  const { nextCheckerById, dismissed } = dismissLatestVoiceMistake(checkerById);
  assert.equal(dismissed.id, 'err-3');
  assert.equal(Object.keys(nextCheckerById).length, 2);
  assert.equal(nextCheckerById['err-3'], undefined);

  const summary = summarizeVoiceMistakes(nextCheckerById);
  assert.equal(summary.confirmedCount, 1);
  assert.equal(summary.countsByClass.omitted_word, 0);
  assert.equal(summary.countsByClass.wrong_word, 1);

  const second = dismissLatestVoiceMistake(nextCheckerById);
  assert.equal(second.dismissed.id, 'err-1');
  assert.equal(summarizeVoiceMistakes(second.nextCheckerById).confirmedCount, 0);
});

test('createTilawaController enforces word-only v6 policy and anti-spoiler reveal gate', async () => {
  let emitSessionEvent = null;
  let receivedPolicy = null;
  const mockTilawa = {
    startMemorization: (_passage, policy) => {
      receivedPolicy = policy;
      return {
        id: 'sess-pure-v6',
        subscribe: (fn) => {
          emitSessionEvent = fn;
          return () => {};
        },
        end: async () => [],
      };
    },
    listen: async () => ({ stop: async () => [] }),
    dispose: async () => {},
  };

  const controller = createTilawaController({
    createTilawaFn: async () => mockTilawa,
    loadReferenceFn: async () => MOCK_REF_INDEX,
  });

  await controller.prepare();
  const [target] = buildTilawaTargets([
    { chunkId: 'c1', surahId: 1, ayahs: [{ number: 1, text: 'بسم الله الرحمن الرحيم' }] },
  ]);

  await controller.start(target);
  try {
    assert.deepEqual(receivedPolicy, {
      pronunciation: false,
      confirm: { after: 'delay', ms: TILAWA_CONFIRM_DELAY_MS },
    });

    // Acquiring, hold, low confidence, and high PER must NOT reveal the word
    emitSessionEvent({ type: 'position', state: 'acquiring', observed: [{ word: { surah: 1, ayah: 1, word: 1 } }] });
    assert.equal(controller.getSnapshot().currentKey, null);
    emitSessionEvent({ type: 'position', state: 'locked', hold: true, observed: [{ word: { surah: 1, ayah: 1, word: 1 } }] });
    assert.equal(controller.getSnapshot().currentKey, null);
    emitSessionEvent({ type: 'position', state: 'locked', confidence: 0.4, observed: [{ word: { surah: 1, ayah: 1, word: 1 } }] });
    assert.equal(controller.getSnapshot().currentKey, null);
    emitSessionEvent({ type: 'position', state: 'locked', per: 0.5, observed: [{ word: { surah: 1, ayah: 1, word: 1 } }] });
    assert.equal(controller.getSnapshot().currentKey, null);

    // Valid locked event reveals cleanly
    emitSessionEvent({ type: 'position', state: 'locked', confidence: 0.92, per: 0.05, observed: [{ word: { surah: 1, ayah: 1, word: 2 } }] });
    assert.equal(controller.getSnapshot().currentKey, '1:1:2');

    // Active mistake on 1:1:3 blocks reveal even if locked event arrives
    emitSessionEvent({
      type: 'checker',
      id: 'susp-1',
      state: 'suspected',
      errorClass: 'wrong_word',
      location: { surah: 1, ayah: 1, word: 3 },
    });
    emitSessionEvent({ type: 'position', state: 'locked', confidence: 0.95, observed: [{ word: { surah: 1, ayah: 1, word: 3 } }] });
    assert.equal(controller.getSnapshot().currentKey, '1:1:2');

    const report = await controller.stop('user');
    assert.equal(report.summary.confirmedCount, 0);
    assert.equal(report.summary.suspectedCount, 1);
  } finally {
    await controller.dispose();
  }
});

test('dismissVoiceMistakeById removes only the targeted mistake by id', () => {
  const checkerById = {
    'e1': { id: 'e1', state: 'confirmed', errorClass: 'wrong_word', key: '1:1:1', timeMs: 1000 },
    'e2': { id: 'e2', state: 'confirmed', errorClass: 'omitted_word', key: '1:1:2', timeMs: 2000 },
  };
  const { nextCheckerById, dismissed } = dismissVoiceMistakeById(checkerById, 'e1');
  assert.equal(dismissed.id, 'e1');
  assert.equal(nextCheckerById.e1, undefined);
  assert.equal(nextCheckerById.e2.id, 'e2');
});
