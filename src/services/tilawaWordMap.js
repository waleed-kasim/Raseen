/**
 * Canonical Tilawa v2 word-coordinate mapping for Raseen review chunks.
 * Pure T1 module (zero React, zero DOM, zero network).
 */

const DECORATIVE_TOKEN_RE = /^[\u06DD\u06DE\u06E9\uFD3E\uFD3F\u0660-\u0669\u06F0-\u06F9\d()[\]{}.،؛؟!«»\-–—\s]+$/;
const WAQF_SINGLE_CHARS = new Set(['ج', 'ط', 'م', 'ص', 'ق', 'س', 'ز', 'ع', '۞', '۩', '\uFFFD']);
const WAQF_MULTI_CHARS = new Set(['صلى', 'قلى', 'صل', 'قف']);

function isQuranStopSymbol(token) {
  if (!token) return false;
  const trimmed = token.trim();
  if (!trimmed) return true;
  if (DECORATIVE_TOKEN_RE.test(trimmed)) return true;
  if (WAQF_SINGLE_CHARS.has(trimmed) || WAQF_MULTI_CHARS.has(trimmed)) return true;
  if (trimmed.length === 1) {
    const code = trimmed.charCodeAt(0);
    if (code >= 0x06D6 && code <= 0x06DC) return true;
  }
  return false;
}

/**
 * Format a 1-based canonical Quran word reference as "surah:ayah:word".
 * @param {{ surah?: number, ayah?: number, word?: number } | null | undefined} ref
 * @returns {string | null}
 */
export function toTilawaWordKey(ref) {
  if (!ref || typeof ref !== 'object') return null;
  const surah = Number(ref.surah);
  const ayah = Number(ref.ayah);
  const word = Number(ref.word);
  if (
    !Number.isInteger(surah) || surah < 1 || surah > 114 ||
    !Number.isInteger(ayah) || ayah < 1 ||
    !Number.isInteger(word) || word < 1
  ) {
    return null;
  }
  return `${surah}:${ayah}:${word}`;
}

/**
 * Extract ordered, non-decorative tokens from an ayah object.
 * Preserves the original zero-based index used by Raseen's wordId (`surah_ayah_idx`).
 * @param {number} surahId
 * @param {{ number: number, text?: string, words?: string[] }} ayah
 */
export function extractAyahWordTokens(surahId, ayah) {
  if (!ayah || !Number.isInteger(ayah.number) || ayah.number < 1) return [];
  const rawTokens = Array.isArray(ayah.words)
    ? ayah.words
    : String(ayah.text || '').trim().split(/\s+/);

  const tokens = [];
  let canonicalWordIndex = 0;
  for (let idx = 0; idx < rawTokens.length; idx += 1) {
    const tokenText = String(rawTokens[idx] ?? '').trim();
    if (!tokenText || isQuranStopSymbol(tokenText)) continue;
    tokens.push({
      wordId: `${surahId}_${ayah.number}_${canonicalWordIndex}`,
      surah: surahId,
      ayah: ayah.number,
      word: canonicalWordIndex + 1,
      key: `${surahId}:${ayah.number}:${canonicalWordIndex + 1}`,
      text: tokenText,
    });
    canonicalWordIndex += 1;
  }
  return tokens;
}

/**
 * Build contiguous single-surah memorization targets from ordered review chunks.
 * Splits at chunk boundaries, surah changes, or ayah number gaps.
 * @param {Array<{ chunkId: string, surahId: number, surahName?: string, ayahs?: Array<{ number: number, text?: string, words?: string[] }> }>} chunks
 */
export function buildTilawaTargets(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  const targets = [];

  for (const chunk of chunks) {
    const surah = Number(chunk?.surahId);
    const chunkId = String(chunk?.chunkId ?? '');
    const ayahs = Array.isArray(chunk?.ayahs) ? chunk.ayahs : [];
    if (!chunkId || !Number.isInteger(surah) || surah < 1 || ayahs.length === 0) continue;

    const sortedAyahs = [...ayahs]
      .filter((a) => a && Number.isInteger(a.number) && a.number >= 1)
      .sort((a, b) => a.number - b.number);

    let segment = null;
    let segmentIndex = 0;

    const flushSegment = () => {
      if (!segment || segment.bindings.length === 0) return;
      segmentIndex += 1;
      const rangeText = segment.fromAyah === segment.toAyah
        ? `${segment.fromAyah}`
        : `${segment.fromAyah}-${segment.toAyah}`;
      targets.push({
        targetId: `${chunkId}::s${surah}:a${rangeText}#${segmentIndex}`,
        chunkId,
        surah,
        surahName: chunk.surahName || `سورة ${surah}`,
        fromAyah: segment.fromAyah,
        toAyah: segment.toAyah,
        label: `${chunk.surahName || `سورة ${surah}`} (${rangeText})`,
        bindings: segment.bindings,
      });
      segment = null;
    };

    for (const ayah of sortedAyahs) {
      const tokens = extractAyahWordTokens(surah, ayah);
      if (tokens.length === 0) continue;

      if (!segment || ayah.number !== segment.toAyah + 1) {
        flushSegment();
        segment = {
          fromAyah: ayah.number,
          toAyah: ayah.number,
          bindings: [],
        };
      } else {
        segment.toAyah = ayah.number;
      }

      for (const tok of tokens) {
        segment.bindings.push(tok);
      }
    }

    flushSegment();
  }

  return targets;
}

/**
 * Build a compact { [surah]: { [ayah]: wordCount } } index from ref-v6-45.json (packedAyahs) or legacy maps.
 * @param {any} rawReference
 * @returns {Record<number, Record<number, number>>}
 */
export function buildCompactReferenceIndex(rawReference) {
  if (!rawReference || typeof rawReference !== 'object') return {};

  // Tilawa v6 ref-v6-45.json format: { packedAyahs: [[surah, ayah, wordIdxs[], ...], ...] }
  if (Array.isArray(rawReference.packedAyahs)) {
    const index = {};
    for (const entry of rawReference.packedAyahs) {
      if (!Array.isArray(entry) || entry.length < 3) continue;
      const surahNum = Number(entry[0]);
      const ayahNum = Number(entry[1]);
      const count = Array.isArray(entry[2]) ? entry[2].length : 0;
      if (surahNum > 0 && ayahNum > 0 && count > 0) {
        if (!index[surahNum]) index[surahNum] = {};
        index[surahNum][ayahNum] = count;
      }
    }
    return index;
  }

  // Already compact index: { "1": { "1": 4, ... } }
  if (!Array.isArray(rawReference.surahs) && !Array.isArray(rawReference.ayahs) && !Array.isArray(rawReference.words)) {
    return rawReference;
  }

  const index = {};
  const addWord = (s, a) => {
    const surah = Number(s);
    const ayah = Number(a);
    if (!Number.isInteger(surah) || !Number.isInteger(ayah)) return;
    if (!index[surah]) index[surah] = {};
    index[surah][ayah] = (index[surah][ayah] || 0) + 1;
  };

  if (Array.isArray(rawReference.words)) {
    for (const w of rawReference.words) {
      addWord(w.surah ?? w.s, w.ayah ?? w.a);
    }
    return index;
  }

  if (Array.isArray(rawReference.surahs)) {
    for (const s of rawReference.surahs) {
      const surahNum = Number(s.surah ?? s.number ?? s.id);
      const ayahs = Array.isArray(s.ayahs) ? s.ayahs : [];
      for (const a of ayahs) {
        const ayahNum = Number(a.ayah ?? a.number ?? a.id);
        const count = Array.isArray(a.words) ? a.words.length : Number(a.wordCount ?? a.wordsCount ?? 0);
        if (surahNum > 0 && ayahNum > 0 && count > 0) {
          if (!index[surahNum]) index[surahNum] = {};
          index[surahNum][ayahNum] = count;
        }
      }
    }
    return index;
  }

  if (Array.isArray(rawReference.ayahs)) {
    for (const a of rawReference.ayahs) {
      const surahNum = Number(a.surah ?? a.s);
      const ayahNum = Number(a.ayah ?? a.a ?? a.number);
      const count = Array.isArray(a.w)
        ? a.w.length
        : Array.isArray(a.words)
          ? a.words.length
          : Number(a.wordCount ?? 0);
      if (surahNum > 0 && ayahNum > 0 && count > 0) {
        if (!index[surahNum]) index[surahNum] = {};
        index[surahNum][ayahNum] = count;
      }
    }
  }

  return index;
}

/**
 * Validate a target against the canonical v3 reference index.
 * Rejects missing ayahs or token-count mismatches (e.g. partial verses or split/join drift).
 * @param {ReturnType<typeof buildTilawaTargets>[number]} target
 * @param {Record<number, Record<number, number>>} referenceIndex
 */
export function validateTilawaTarget(target, referenceIndex) {
  if (!target || typeof target !== 'object') {
    return { valid: false, reason: 'INVALID_TARGET', target: null };
  }
  if (!referenceIndex || typeof referenceIndex !== 'object') {
    return { valid: false, reason: 'REFERENCE_UNAVAILABLE', target };
  }

  const surahRef = referenceIndex[target.surah];
  if (!surahRef) {
    return { valid: false, reason: 'SURAH_NOT_IN_REFERENCE', target };
  }

  const bindingsByAyah = new Map();
  for (const b of target.bindings || []) {
    if (!bindingsByAyah.has(b.ayah)) bindingsByAyah.set(b.ayah, []);
    bindingsByAyah.get(b.ayah).push(b);
  }

  const keyToWordId = new Map();
  const wordIdToKey = new Map();
  const keys = [];

  for (let ayahNum = target.fromAyah; ayahNum <= target.toAyah; ayahNum += 1) {
    const expectedCount = Number(surahRef[ayahNum]);
    const ayahBindings = bindingsByAyah.get(ayahNum) || [];
    const actualCount = ayahBindings.length;
    if (!Number.isInteger(expectedCount) || expectedCount < 1) {
      return { valid: false, reason: 'AYAH_NOT_IN_REFERENCE', target, ayah: ayahNum };
    }
    const maxTolerance = Math.max(1, Math.floor(expectedCount * 0.25));
    if (actualCount === 0 || (actualCount !== expectedCount && Math.abs(actualCount - expectedCount) > maxTolerance)) {
      return {
        valid: false,
        reason: 'TOKEN_COUNT_MISMATCH',
        target,
        ayah: ayahNum,
        expectedCount,
        actualCount,
      };
    }

    if (actualCount === expectedCount) {
      for (const b of ayahBindings) {
        keyToWordId.set(b.key, b.wordId);
        wordIdToKey.set(b.wordId, b.key);
        keys.push(b.key);
      }
    } else {
      // Map minor Uthmani split/join differences proportionally to keep Raseen's text intact
      for (let refWord = 1; refWord <= expectedCount; refWord += 1) {
        const refKey = `${target.surah}:${ayahNum}:${refWord}`;
        const mappedIdx = Math.min(
          actualCount - 1,
          Math.max(0, Math.round(((refWord - 1) / Math.max(1, expectedCount - 1)) * (actualCount - 1)))
        );
        const targetBinding = ayahBindings[mappedIdx];
        keyToWordId.set(refKey, targetBinding.wordId);
        if (!wordIdToKey.has(targetBinding.wordId)) {
          wordIdToKey.set(targetBinding.wordId, refKey);
        }
        keys.push(refKey);
      }
    }
  }

  return {
    valid: true,
    reason: null,
    target,
    keyToWordId,
    wordIdToKey,
    keys,
  };
}

/**
 * Compute word-level starting frontier and `preRevealedKeys` when a contiguous prefix
 * of words is already revealed before the first masked word (even mid-ayah).
 * @param {Array<object>} baseTargets
 * @param {Array<object>} words
 * @returns {Array<object>}
 */
export function refineTilawaTargetsByMaskedState(baseTargets = [], words = []) {
  if (!Array.isArray(baseTargets) || baseTargets.length === 0) return baseTargets;
  if (!Array.isArray(words) || words.length === 0) return baseTargets;

  const refined = [];
  for (const t of baseTargets) {
    if (!t || !Array.isArray(t.bindings)) {
      refined.push(t);
      continue;
    }

    const targetWords = words.filter((w) => {
      const wSurah = parseInt(String(w?.id || '').split('_')[0], 10);
      return wSurah === t.surah && w.ayahNumber >= t.fromAyah && w.ayahNumber <= t.toAyah;
    });

    if (targetWords.length === 0) {
      refined.push(t);
      continue;
    }

    const firstMaskedIdx = targetWords.findIndex((w) => w.isMasked);
    if (firstMaskedIdx > 0) {
      const firstMasked = targetWords[firstMaskedIdx];
      const frontierAyah = firstMasked.ayahNumber;
      const preRevealedWordIds = new Set(targetWords.slice(0, firstMaskedIdx).map((w) => w.id));
      const preRevealedKeys = t.bindings
        .filter((b) => preRevealedWordIds.has(b.wordId))
        .map((b) => b.key);

      const frontierBindingIdx = t.bindings.findIndex((b) => b.wordId === firstMasked.id);
      const anchor = {
        ayah: frontierAyah,
        wordIdx: frontierBindingIdx >= 0 ? frontierBindingIdx : 0,
      };

      if (frontierAyah > t.fromAyah) {
        refined.push({
          ...t,
          fromAyah: frontierAyah,
          anchor,
          preRevealedKeys: preRevealedKeys.filter((k) => {
            const ayahPart = Number(String(k).split(':')[1]);
            return ayahPart >= frontierAyah;
          }),
          bindings: t.bindings.filter((b) => b.ayah >= frontierAyah),
          allBindings: t.allBindings || t.bindings,
        });
        continue;
      }

      refined.push({
        ...t,
        anchor,
        preRevealedKeys,
      });
      continue;
    }

    refined.push({
      ...t,
      anchor: { ayah: t.fromAyah, wordIdx: 0 },
      preRevealedKeys: [],
    });
  }

  return refined;
}
