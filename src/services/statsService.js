/**
 * T1 Analytics & Weekly Mistake Aggregation Service for Raseen.
 * Stores compact 30-day rolling logs in localStorage and computes 7-day insights.
 */

export const VOICE_STATS_KEY = 'raseen.stats.voiceHistory';
export const RATING_STATS_KEY = 'raseen.stats.ratingHistory';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const RAPID_SPAM_THRESHOLD_MS = 6000;

function readArrayStorage(key) {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeArrayStorage(key, items) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

/**
 * Record a completed voice recitation report for weekly mistake & fluency aggregation.
 * @param {object} report
 * @param {object | null} target
 * @param {number} [now]
 */
export function recordVoiceSessionStats(report, target = null, now = Date.now()) {
  if (!report || report.status !== 'completed') return false;

  const bindingByKey = new Map();
  if (target?.bindings) {
    for (const b of target.bindings) {
      bindingByKey.set(b.key, b);
    }
  }

  const confirmedEvents = (report.summary?.confirmedEvents || []).map((ev) => {
    const binding = ev.key ? bindingByKey.get(ev.key) : null;
    return {
      key: ev.key || null,
      errorClass: ev.errorClass || 'wrong_word',
      wordText: binding?.text || null,
      surah: binding?.surah || target?.surah || null,
      ayah: binding?.ayah || null,
      word: binding?.word || null,
    };
  });

  const entry = {
    ts: now,
    surah: target?.surah || null,
    surahName: target?.surahName || '',
    fromAyah: target?.fromAyah || null,
    toAyah: target?.toAyah || null,
    confirmedCount: Number(report.summary?.confirmedCount || 0),
    confirmedEvents,
    maxRecallLevel: Number(report.fluency?.maxRecallLevel || 1),
    backtrackCount: Number(report.fluency?.backtrackCount || 0),
  };

  const cutoff = now - THIRTY_DAYS_MS;
  const existing = readArrayStorage(VOICE_STATS_KEY).filter((x) => x && x.ts >= cutoff);
  existing.push(entry);
  if (existing.length > 400) existing.splice(0, existing.length - 400);
  return writeArrayStorage(VOICE_STATS_KEY, existing);
}

/**
 * Record a manual SRS rating event for weekly average calculation.
 * @param {{ pageId?: string, surahName?: string, pageNumber?: number, rating: number, now?: number }} params
 */
export function recordRatingHistory({ pageId, surahName = '', pageNumber = null, rating, now = Date.now() }) {
  const grade = Number(rating);
  if (!Number.isFinite(grade) || grade < 1 || grade > 5) return false;

  const cutoff = now - THIRTY_DAYS_MS;
  const existing = readArrayStorage(RATING_STATS_KEY).filter((x) => x && x.ts >= cutoff);
  const lastEntry = existing.length > 0 ? existing[existing.length - 1] : null;
  const isRapidSpam = Boolean(lastEntry && (now - lastEntry.ts) < RAPID_SPAM_THRESHOLD_MS);

  existing.push({
    ts: now,
    pageId: pageId || null,
    surahName,
    pageNumber,
    rating: grade,
    isRapidSpam,
  });
  if (existing.length > 500) existing.splice(0, existing.length - 500);
  return writeArrayStorage(RATING_STATS_KEY, existing);
}

/**
 * Aggregate repeated voice mistakes within a 7-day window by canonical word key + errorClass.
 * @param {Array<object>} voiceEntries
 * @param {number} [now]
 */
export function aggregateWeeklyMistakes(voiceEntries, now = Date.now()) {
  const weekCutoff = now - SEVEN_DAYS_MS;
  const grouped = new Map();

  for (const session of voiceEntries || []) {
    if (!session || session.ts < weekCutoff) continue;
    for (const ev of session.confirmedEvents || []) {
      const groupKey = `${ev.key || 'unknown'}::${ev.errorClass || 'wrong_word'}`;
      const prev = grouped.get(groupKey);
      if (prev) {
        prev.count += 1;
        if (session.ts > prev.lastSeenAt) prev.lastSeenAt = session.ts;
      } else {
        grouped.set(groupKey, {
          groupKey,
          key: ev.key,
          surah: ev.surah || session.surah,
          surahName: session.surahName || `سورة ${ev.surah || session.surah || ''}`,
          ayah: ev.ayah,
          word: ev.word,
          wordText: ev.wordText || '',
          errorClass: ev.errorClass || 'wrong_word',
          count: 1,
          lastSeenAt: session.ts,
        });
      }
    }
  }

  return Array.from(grouped.values()).sort((a, b) => b.count - a.count || b.lastSeenAt - a.lastSeenAt);
}

/**
 * Compute full weekly dashboard summary: heatmap, stacked mistakes, KPIs, 7-day activity, and focus pages.
 * @param {{ memorizedPages?: Array<object>, normalizedRatings?: Record<string, object>, now?: number }} [params]
 */
export function computeWeeklyDashboard({
  memorizedPages = [],
  normalizedRatings = {},
  now = Date.now(),
  voiceLogOverride = null,
  ratingLogOverride = null,
} = {}) {
  const weekCutoff = now - SEVEN_DAYS_MS;
  const voiceLog = (voiceLogOverride || readArrayStorage(VOICE_STATS_KEY)).filter((x) => x && x.ts >= weekCutoff);
  const ratingLog = (ratingLogOverride || readArrayStorage(RATING_STATS_KEY)).filter((x) => x && x.ts >= weekCutoff);
  const genuineRatings = ratingLog.filter((r) => !r.isRapidSpam);

  const weeklyMistakes = aggregateWeeklyMistakes(voiceLog, now);

  // Average rating this week (excludes rapid-spam manual adjustments)
  const weeklyReviewCount = genuineRatings.length;
  const weeklyAvgRating = weeklyReviewCount > 0
    ? Number((genuineRatings.reduce((sum, r) => sum + Number(r.rating || 0), 0) / weeklyReviewCount).toFixed(2))
    : null;

  // Voice session KPIs
  const weeklyVoiceSessions = voiceLog.length;
  const cleanVoiceSessions = voiceLog.filter((s) => Number(s.confirmedCount || 0) === 0).length;
  const weeklyBacktracks = voiceLog.reduce((sum, s) => sum + Number(s.backtrackCount || 0), 0);
  const weeklyTotalMistakes = voiceLog.reduce((sum, s) => sum + Number(s.confirmedCount || 0), 0);
  const weeklyMistakesByClass = {
    wrong_word: 0,
    omitted_word: 0,
    added_word: 0,
    skipped_passage: 0,
  };
  for (const session of voiceLog) {
    for (const ev of session.confirmedEvents || []) {
      const cls = ev.errorClass || 'wrong_word';
      if (cls in weeklyMistakesByClass) {
        weeklyMistakesByClass[cls] += 1;
      }
    }
  }

  // 7-day activity strip (unique pages reviewed/recited per day, excluding rapid spam)
  const dayActivity = [];
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayStart = startOfToday.getTime() - offset * 24 * 60 * 60 * 1000;
    const dayEnd = dayStart + 24 * 60 * 60 * 1000;
    const uniquePages = new Set();
    for (const r of genuineRatings) {
      if (r.ts >= dayStart && r.ts < dayEnd) {
        uniquePages.add(r.pageId || (r.pageNumber != null ? `p:${r.pageNumber}` : `r:${r.ts}`));
      }
    }
    for (const v of voiceLog) {
      if (v.ts >= dayStart && v.ts < dayEnd) {
        uniquePages.add(`v:${v.surah || 's'}:${v.fromAyah || 0}-${v.toAyah || 0}`);
      }
    }
    dayActivity.push({
      dayStart,
      count: uniquePages.size,
    });
  }

  // Pages Memorization Heatmap (use unrounded SRSService `composite` 0..10 -> 0..100% for smooth percentages)
  const heatmap = (memorizedPages || []).map((p) => {
    const directNorm = normalizedRatings[p.id];
    let raw0to10 = typeof directNorm?.composite === 'number'
      ? directNorm.composite
      : (typeof directNorm?.displayScore === 'number'
          ? directNorm.displayScore
          : (typeof directNorm?.score === 'number' ? directNorm.score : null));

    if (raw0to10 == null && Array.isArray(p.chunks) && p.chunks.length > 0) {
      const chunkScores = p.chunks
        .filter((c) => c && c.isMemorized !== false)
        .map((c) => normalizedRatings[c.id]?.composite ?? normalizedRatings[c.id]?.displayScore ?? normalizedRatings[c.id]?.score)
        .filter((v) => typeof v === 'number');
      if (chunkScores.length > 0) {
        raw0to10 = chunkScores.reduce((a, b) => a + b, 0) / chunkScores.length;
      }
    }

    const score = raw0to10 != null ? Math.max(0, Math.min(100, Math.round(raw0to10 * 10))) : 0;
    let tier = 'weak';
    if (score >= 85) tier = 'mastered';
    else if (score >= 70) tier = 'good';
    else if (score >= 40) tier = 'medium';

    return {
      id: p.id,
      pageNumber: p.pageNumber,
      surahName: p.surahName,
      score,
      tier,
    };
  }).sort((a, b) => a.pageNumber - b.pageNumber);

  const weakestPages = [...heatmap]
    .sort((a, b) => a.score - b.score || a.pageNumber - b.pageNumber)
    .slice(0, 3);

  return {
    heatmap,
    weakestPages,
    weeklyMistakes,
    dayActivity,
    kpis: {
      weeklyAvgRating,
      weeklyReviewCount,
      weeklyVoiceSessions,
      cleanVoiceSessions,
      weeklyBacktracks,
      weeklyTotalMistakes,
      weeklyMistakesByClass,
      totalMemorizedPages: heatmap.length,
    },
  };
}
