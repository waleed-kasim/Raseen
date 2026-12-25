/**
 * Pure T1 helper for standard 15-line Madinah Mushaf page distribution.
 * Uses Knuth-Plass-style dynamic programming on Arabic base-glyph visual width
 * so every line has balanced visual length (6-7 long words or 10-11 short words).
 */

import precomputedMushafLines from '../data/mushaf_lines_15.json' with { type: 'json' }
import precomputedScheherazade from '../data/mushaf_lines_15_scheherazade.json' with { type: 'json' }
import precomputedHafs from '../data/mushaf_lines_15_hafs.json' with { type: 'json' }

export const STANDARD_MUSHAF_LINES = 15;

const OPENING_PAGE_LINE_COUNTS = {
  1: [4, 5, 5, 4, 4, 5, 2],
  2: [7, 6, 7, 8, 6, 2],
};

/**
 * Return exact Madinah Mushaf 7-line centered distribution for opening pages 1 (Al-Fatihah)
 * and 2 (Al-Baqarah 1-5), or null for other pages.
 * @template T
 * @param {T[]} items
 * @param {number} pageNumber
 * @returns {{ lines: T[][], isOpening: true } | null}
 */
export function getOpeningMushafLayout(items, pageNumber) {
  const counts = OPENING_PAGE_LINE_COUNTS[Number(pageNumber)];
  if (!counts || !Array.isArray(items) || items.length === 0) return null;
  const expected = counts.reduce((s, n) => s + n, 0);
  if (items.length !== expected) return null;
  const lines = [];
  let cursor = 0;
  for (const cnt of counts) {
    lines.push(items.slice(cursor, cursor + cnt));
    cursor += cnt;
  }
  return { lines, isOpening: true };
}

const TASHKEEL_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const COMBINING_MARK_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/;
const ARABIC_BASE_LETTER_RE = /[\u0621-\u063F\u0641-\u064A\u0671]/;
const NON_CONNECTING_LEFT = new Set(['ا', 'أ', 'إ', 'آ', 'ٱ', 'ى', 'د', 'ذ', 'ر', 'ز', 'و', 'ؤ', 'ة', 'ء']);
const LAM_ALEF_RIGHT = new Set(['ا', 'أ', 'إ', 'آ', 'ٱ']);
const PREFERRED_KASHIDA_LETTERS = new Set(['س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'م', 'ه', 'ب', 'ت', 'ث', 'ن', 'ي']);

/**
 * Find valid calligraphic Kashida (U+0640) insertion indices in an Arabic word.
 * Never breaks ligatures (لا) or non-connecting letters.
 * @param {string} word
 * @returns {number[]}
 */
export function findKashidaSlots(word) {
  const chars = Array.from(String(word || ''));
  const baseIndices = [];
  for (let i = 0; i < chars.length; i += 1) {
    if (ARABIC_BASE_LETTER_RE.test(chars[i])) {
      baseIndices.push(i);
    }
  }
  if (baseIndices.length < 3) return [];

  const slots = [];
  for (let b = 0; b < baseIndices.length - 1; b += 1) {
    const idx = baseIndices[b];
    const nextIdx = baseIndices[b + 1];
    const ch = chars[idx];
    const nextCh = chars[nextIdx];

    if (NON_CONNECTING_LEFT.has(ch)) continue;
    if (nextCh === 'ء') continue;
    if (ch === 'ل' && LAM_ALEF_RIGHT.has(nextCh)) continue;

    // Never insert Kashida between a letter carrying fathatan (ً) and trailing Alef/Alef Maqsura (e.g., جَمِيعًا, هُدًى)
    let hasExistingTatweel = false;
    let hasFathatan = false;
    for (let k = idx + 1; k < nextIdx; k += 1) {
      if (chars[k] === '\u0640') hasExistingTatweel = true;
      if (chars[k] === '\u064B') hasFathatan = true;
    }
    if (hasExistingTatweel) continue;
    if (hasFathatan && (nextCh === 'ا' || nextCh === 'ى')) continue;

    // Insert right after this base letter and its attached combining marks
    let insertAt = idx + 1;
    while (insertAt < nextIdx && COMBINING_MARK_RE.test(chars[insertAt])) {
      insertAt += 1;
    }
    slots.push({
      insertAt,
      priority: PREFERRED_KASHIDA_LETTERS.has(ch) ? 2 : 1,
      posScore: b / baseIndices.length,
    });
  }

  return slots
    .sort((a, b) => b.priority - a.priority || b.posScore - a.posScore)
    .map((s) => s.insertAt);
}

/**
 * Visually stretch an Arabic word by distributing `count` Kashida characters evenly
 * across its valid connecting slots (max 1 on single-slot words, max 2 per slot otherwise).
 * Pure display helper; never mutates underlying data or wordId.
 * @param {string} word
 * @param {number} [count=1]
 * @returns {string}
 */
export function applyKashidaToWord(word, count = 1) {
  if (!word || count <= 0) return word;
  const slots = findKashidaSlots(word);
  if (slots.length === 0) return word;

  const maxPerSlot = slots.length === 1 ? 1 : 2;
  const maxAllowed = Math.min(count, slots.length * maxPerSlot, 6);
  const perSlot = new Map();
  let remaining = maxAllowed;
  let pass = 0;
  while (remaining > 0 && pass < maxPerSlot) {
    for (const s of slots) {
      if (remaining <= 0) break;
      perSlot.set(s, (perSlot.get(s) || 0) + 1);
      remaining -= 1;
    }
    pass += 1;
  }

  const chars = Array.from(String(word));
  // Splice from highest index to lowest so earlier indices stay valid
  const sortedInserts = Array.from(perSlot.entries()).sort((a, b) => b[0] - a[0]);
  for (const [idx, kLen] of sortedInserts) {
    chars.splice(idx, 0, '\u0640'.repeat(kLen));
  }
  return chars.join('');
}

/**
 * Compute per-word Kashida counts for a line of words to reach `targetWidth` smoothly.
 * @param {Array<{ text: string, weight: number }>} lineItems
 * @param {number} targetWidth
 * @returns {number[]}
 */
export function computeLineKashidaCounts(lineItems, targetWidth) {
  const counts = new Array(lineItems.length).fill(0);
  const lineWidth = lineItems.reduce((sum, item) => sum + (item.weight || 0), 0);
  let deficit = targetWidth - lineWidth;
  if (deficit < 2.0 || lineItems.length < 4) return counts;

  // Distribute up to 2 Kashidas on eligible words (each ~0.85 width units)
  for (let pass = 0; pass < 2 && deficit >= 1.5; pass += 1) {
    for (let i = lineItems.length - 1; i >= 0 && deficit >= 1.5; i -= 1) {
      if (findKashidaSlots(lineItems[i].text).length > 0 && counts[i] < 2) {
        counts[i] += 1;
        deficit -= 0.85;
      }
    }
  }
  return counts;
}

/**
 * Estimate the visual glyph width of an Arabic word (excluding combining tashkeel).
 * @param {string} text
 * @param {boolean} [isEndOfAyah=false]
 * @returns {number}
 */
export function measureArabicVisualWidth(text, isEndOfAyah = false) {
  const base = String(text || '').replace(TASHKEEL_RE, '').trim();
  const glyphLen = Math.max(1.5, base.length);
  return glyphLen + 1.4 + (isEndOfAyah ? 3.2 : 0);
}

/**
 * Apply precomputed offline evolutionary 15-line layout & Kashida counts for a page (O(1), zero runtime DP).
 * Falls back to `distributeMushafLines` only if pageNumber is absent from precomputed map.
 * @template T
 * @param {T[]} items
 * @param {number} pageNumber
 * @param {(item: T) => number} [getWeight]
 * @param {string} [fontFamily='Amiri Quran']
 * @returns {{ lines: T[][], kashidaByItemIndex: number[], fontScale: number }}
 */
export function getPrecomputedMushafLayout(items, pageNumber, getWeight = null, fontFamily = 'Amiri Quran') {
  if (!Array.isArray(items) || items.length === 0) {
    return { lines: [], kashidaByItemIndex: [], fontScale: 1 };
  }
  const fontNorm = typeof fontFamily === 'string' ? fontFamily.toLowerCase() : '';
  const precomputedMap = fontNorm.includes('scheherazade')
    ? precomputedScheherazade
    : (fontNorm.includes('hafs') ? precomputedHafs : precomputedMushafLines);
  const entry = precomputedMap[String(pageNumber)];
  const totalInCounts = entry && Array.isArray(entry.c)
    ? entry.c.reduce((sum, n) => sum + n, 0)
    : -1;

  if (entry && totalInCounts > 0) {
    const rawScale = typeof entry.s === 'number' && entry.s > 0.5 ? entry.s : 1;
    const fontScale = Math.max(0.80, Math.min(1.12, rawScale));
    const kashidaByItemIndex = new Array(items.length).fill(0);

    if (totalInCounts === items.length) {
      const lines = [];
      let cursor = 0;
      for (const count of entry.c) {
        lines.push(items.slice(cursor, cursor + count));
        cursor += count;
      }
      if (entry.k && typeof entry.k === 'object') {
        for (const [idxStr, kc] of Object.entries(entry.k)) {
          const idx = Number(idxStr);
          if (idx >= 0 && idx < items.length) {
            kashidaByItemIndex[idx] = Number(kc) || 0;
          }
        }
      }
      return { lines, kashidaByItemIndex, fontScale, slots: Array.isArray(entry.slots) ? entry.slots : null };
    }

    // When MaskedReview merges waqf symbols, adjust precomputed line counts proportionally (never discard Edge-measured breaks)
    const diff = totalInCounts - items.length;
    const adjustedCounts = [...entry.c];
    const nonZeroLines = adjustedCounts
      .map((cnt, idx) => (cnt > 0 ? idx : -1))
      .filter((idx) => idx !== -1);
    if (diff > 0 && diff < totalInCounts && nonZeroLines.length > 0) {
      for (let d = 0; d < diff; d += 1) {
        const targetLine = nonZeroLines[Math.min(nonZeroLines.length - 1, Math.floor((d + 0.5) * nonZeroLines.length / diff))];
        if (adjustedCounts[targetLine] > 1) adjustedCounts[targetLine] -= 1;
      }
    } else if (diff < 0 && nonZeroLines.length > 0) {
      for (let d = 0; d < -diff; d += 1) {
        const targetLine = nonZeroLines[Math.min(nonZeroLines.length - 1, Math.floor((d + 0.5) * nonZeroLines.length / (-diff)))];
        adjustedCounts[targetLine] += 1;
      }
    }
    const adjSum = adjustedCounts.reduce((s, n) => s + n, 0);
    const lines = adjSum === items.length
      ? (() => {
          const out = [];
          let cur = 0;
          for (const cnt of adjustedCounts) {
            out.push(items.slice(cur, cur + cnt));
            cur += cnt;
          }
          return out;
        })()
      : distributeMushafLines(items, STANDARD_MUSHAF_LINES, getWeight);
    const ratio = items.length / totalInCounts;
    if (entry.k && typeof entry.k === 'object') {
      for (const [idxStr, kc] of Object.entries(entry.k)) {
        const mappedIdx = Math.min(items.length - 1, Math.max(0, Math.round(Number(idxStr) * ratio)));
        kashidaByItemIndex[mappedIdx] = Math.min(8, Math.max(kashidaByItemIndex[mappedIdx], Number(kc) || 0));
      }
    }
    return { lines, kashidaByItemIndex, fontScale, slots: Array.isArray(entry.slots) ? entry.slots : null };
  }

  const lines = distributeMushafLines(items, STANDARD_MUSHAF_LINES, getWeight);
  const kashidaByItemIndex = new Array(items.length).fill(0);
  return { lines, kashidaByItemIndex, fontScale: 1, slots: null };
}

/**
 * Determine whether a page has a precomputed 15-line Madinah Mushaf layout (pages 3..604, including multi-surah pages).
 * @param {number} pageNumber
 * @returns {boolean}
 */
export function hasPrecomputedMushafLayout(pageNumber) {
  const num = Number(pageNumber);
  return Number.isInteger(num) && num >= 3 && Boolean(precomputedMushafLines[String(num)]);
}

/**
 * Determine whether a page qualifies for standard 15-line Mushaf layout.
 * Excludes page 1, page 2, composite/multi-surah pages, and very short chunks.
 * @param {{ pageNumber?: number, isComposite?: boolean, chunks?: Array<object>, wordCount?: number }} params
 * @returns {boolean}
 */
export function isStandardMushafPage({ pageNumber, isComposite = false, chunks = [], wordCount = 0 } = {}) {
  const num = Number(pageNumber);
  if (!Number.isInteger(num) || num <= 2) return false;
  if (isComposite) return false;
  if (Array.isArray(chunks) && chunks.length > 1) return false;
  if (wordCount > 0 && wordCount < 60) return false;
  return true;
}

/**
 * Distribute an ordered list of items into `lineCount` visually balanced lines via DP.
 * @template T
 * @param {T[]} items
 * @param {number} [lineCount=15]
 * @param {(item: T) => number} [getWeight]
 * @returns {T[][]}
 */
export function distributeMushafLines(items, lineCount = STANDARD_MUSHAF_LINES, getWeight = null) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const n = items.length;
  const k = Math.max(1, Math.min(lineCount, n));

  if (!getWeight) {
    // Fallback when no weight function is provided (or items are plain strings)
    const hasStringItems = typeof items[0] === 'string';
    if (!hasStringItems) {
      const baseSize = Math.floor(n / k);
      const remainder = n % k;
      const lines = [];
      let cursor = 0;
      for (let i = 0; i < k; i += 1) {
        const size = baseSize + (i < remainder ? 1 : 0);
        lines.push(items.slice(cursor, cursor + size));
        cursor += size;
      }
      return lines;
    }
    getWeight = (s) => measureArabicVisualWidth(s, false);
  }

  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    const w = Number(getWeight(items[i]));
    prefix[i + 1] = prefix[i] + (Number.isFinite(w) && w > 0 ? w : 4);
  }

  const target = prefix[n] / k;
  const INF = 1e18;
  // dp[line][idx] = min cost to split items[0..idx) into `line` lines
  const dp = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(INF));
  const parent = Array.from({ length: k + 1 }, () => new Int32Array(n + 1).fill(-1));
  dp[0][0] = 0;

  for (let line = 1; line <= k; line += 1) {
    const minEnd = line;
    const maxEnd = n - (k - line);
    for (let end = minEnd; end <= maxEnd; end += 1) {
      const minStart = line - 1;
      const maxStart = end - 1;
      for (let start = minStart; start <= maxStart; start += 1) {
        if (dp[line - 1][start] >= INF) continue;
        const lineWidth = prefix[end] - prefix[start];
        const diff = lineWidth - target;
        // Slightly penalize extreme deviations so lines stay visually uniform
        const cost = dp[line - 1][start] + diff * diff;
        if (cost < dp[line][end]) {
          dp[line][end] = cost;
          parent[line][end] = start;
        }
      }
    }
  }

  const boundaries = new Array(k + 1);
  boundaries[k] = n;
  let cur = n;
  for (let line = k; line >= 1; line -= 1) {
    const prev = parent[line][cur];
    boundaries[line - 1] = prev >= 0 ? prev : line - 1;
    cur = boundaries[line - 1];
  }

  const lines = [];
  for (let line = 0; line < k; line += 1) {
    lines.push(items.slice(boundaries[line], boundaries[line + 1]));
  }
  return lines;
}
