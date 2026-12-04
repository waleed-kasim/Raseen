import { applyVoiceCheckerEvent, classifyRecallPauseLevel, dismissLatestVoiceMistake, summarizeVoiceMistakes } from './tilawaMistakes.js';
import { buildCompactReferenceIndex, toTilawaWordKey, validateTilawaTarget } from './tilawaWordMap.js';

/**
 * Headless T1 Tilawa v2 voice service.
 * Owns tier persistence, local asset resolution, and serialized session lifecycle.
 */

export const TILAWA_TIER_STORAGE_KEY = 'raseen.voice.tilawa-tier';
export const TILAWA_ORT_VERSION = '1.30.0';

let cachedReferenceIndex = null;
let cachedReferencePromise = null;

// Shared singleton engine across review pages so navigating never reloads the ONNX model
const sharedEngine = {
  tilawaInstance: null,
  preparedTier: null,
  referenceIndex: null,
  preparePromise: null,
  progress: 0,
  loadingStage: null,
  progressListeners: new Set(),
};
let backgroundPrewarmScheduled = false;

/**
 * Lazily download and warm up the Tilawa voice engine in the background after app boot
 * without blocking initial render or user interaction.
 */
export function prewarmTilawaInBackground() {
  if (typeof window === 'undefined') return;
  if (backgroundPrewarmScheduled || sharedEngine.tilawaInstance || sharedEngine.preparePromise) return;
  backgroundPrewarmScheduled = true;

  const run = async () => {
    if (sharedEngine.tilawaInstance || sharedEngine.preparePromise) return;
    await evictFullModelCacheOnMobile();
    const ctrl = createTilawaController();
    ctrl.prepare({ tier: getTilawaTier() }).catch(() => { });
  };

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    window.setTimeout(run, 1200);
  }
}

/**
 * Detect whether the current device is a phone, tablet, or low-memory browser.
 * @returns {boolean}
 */
export function isMobileOrLowMemDevice() {
  try {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isAppleTouch = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
    const isMobileUa = navigator.userAgentData?.mobile ?? /Android|Mobile|Tablet/i.test(ua);
    const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory < 4;
    return Boolean(isAppleTouch || isMobileUa || lowMem);
  } catch {
    return false;
  }
}

/**
 * On mobile/low-memory devices, delete any previously cached 68 MB `full` model from Cache API
 * and clear legacy `'full'` localStorage overrides so the 25 MB `lite` model is used instead.
 */
export async function evictFullModelCacheOnMobile() {
  if (!isMobileOrLowMemDevice()) return 0;
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(TILAWA_TIER_STORAGE_KEY) === 'full') {
      localStorage.setItem(TILAWA_TIER_STORAGE_KEY, 'lite');
    }
  } catch {
    // Ignore storage cleanup error
  }
  let deleted = 0;
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open('tilawa-models');
      const keys = await cache.keys();
      for (const req of keys) {
        if (req?.url && (req.url.includes('tilawa-v2-full') || req.url.includes('full-c16'))) {
          const ok = await cache.delete(req);
          if (ok) deleted += 1;
        }
      }
    }
  } catch {
    // Ignore Cache API cleanup error
  }
  return deleted;
}

/**
 * Detect whether the current browser is a mobile/tablet or low-memory device
 * where the 25 MB `lite` model runs reliably in WASM instead of the 68 MB `full` model.
 * @returns {'lite'|'full'}
 */
export function getTilawaTier() {
  if (isMobileOrLowMemDevice()) {
    return 'lite';
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(TILAWA_TIER_STORAGE_KEY);
      if (saved === 'lite' || saved === 'full') return saved;
    }
  } catch {
    // Ignore storage read error
  }
  return 'full';
}

/**
 * Synchronously capture AudioContext + microphone stream inside a user tap/click handler
 * so mobile browsers (iOS Safari / Android Chrome) keep the audio session alive across async model loading.
 */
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

/**
 * Persist model tier (`full` or `lite`). Returns true if persisted.
 * @param {'full'|'lite'} tier
 * @returns {boolean}
 */
export function setTilawaTier(tier) {
  if (tier !== 'full' && tier !== 'lite') return false;
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(TILAWA_TIER_STORAGE_KEY, tier);
    return localStorage.getItem(TILAWA_TIER_STORAGE_KEY) === tier;
  } catch {
    return false;
  }
}

/**
 * Resolve offline assetBase for Vite/Capacitor (`./tilawa/v2/`) or Electron file:// (`raseen-tilawa://bundle/tilawa/v2/`).
 * @returns {string}
 */
export function resolveTilawaAssetBase() {
  if (typeof window !== 'undefined' && window.location) {
    if (window.location.protocol === 'file:') {
      return 'raseen-tilawa://bundle/tilawa/v2/';
    }
    return new URL('./tilawa/v2/', window.location.href).href;
  }
  return './tilawa/v2/';
}

/**
 * Fetch and cache the compact { [surah]: { [ayah]: wordCount } } reference index once.
 * @param {string} [assetBase]
 */
export async function loadCompactReferenceIndex(assetBase = resolveTilawaAssetBase()) {
  if (cachedReferenceIndex) return cachedReferenceIndex;
  if (cachedReferencePromise) return cachedReferencePromise;

  cachedReferencePromise = (async () => {
    const res = await fetch(`${assetBase}reference/ref-v3.json`);
    if (!res.ok) {
      throw new Error(`Reference load failed: HTTP ${res.status}`);
    }
    const json = await res.json();
    cachedReferenceIndex = buildCompactReferenceIndex(json);
    return cachedReferenceIndex;
  })();

  try {
    return await cachedReferencePromise;
  } catch (err) {
    cachedReferencePromise = null;
    throw err;
  }
}

function normalizeTilawaError(err, tier) {
  const name = err?.name || '';
  const reason = err?.reason || '';
  const msg = String(err?.message || '').toLowerCase();

  if (name === 'MicrophoneError' || reason === 'denied' || msg.includes('permission') || msg.includes('notallowederror')) {
    if (reason === 'insecure-context') return 'INSECURE_CONTEXT';
    if (reason === 'unavailable' || msg.includes('notfounderror')) return 'MIC_UNAVAILABLE';
    return 'MIC_DENIED';
  }
  if (msg.includes('out of memory') || msg.includes('oom') || (tier === 'full' && msg.includes('memory'))) {
    return 'MODEL_OOM_HINT';
  }
  if (name === 'AbortError') return 'ABORTED';
  return 'MODEL_OR_SESSION_ERROR';
}

/**
 * Create a serialized, generation-fenced Tilawa voice controller.
 * @param {{ onUpdate?: (snapshot: object) => void, createTilawaFn?: Function, loadReferenceFn?: Function }} [options]
 */
export function createTilawaController(options = {}) {
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : () => { };
  const createTilawaFn = options.createTilawaFn || null;
  const loadReferenceFn = options.loadReferenceFn || loadCompactReferenceIndex;
  const useShared = !options.createTilawaFn && !options.isolated;

  let generation = 0;
  let opQueue = Promise.resolve();
  let localTilawaInstance = null;
  let localPreparedTier = null;
  let localReferenceIndex = null;

  const getEngine = () => (useShared ? sharedEngine : {
    tilawaInstance: localTilawaInstance,
    preparedTier: localPreparedTier,
    referenceIndex: localReferenceIndex,
  });

  const setEngine = (inst, tierVal, refIdx) => {
    if (useShared) {
      sharedEngine.tilawaInstance = inst;
      sharedEngine.preparedTier = tierVal;
      sharedEngine.referenceIndex = refIdx;
    } else {
      localTilawaInstance = inst;
      localPreparedTier = tierVal;
      localReferenceIndex = refIdx;
    }
  };

  let activeSession = null;
  let activeMic = null;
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
  let activeUnsubscribe = null;
  let activeTarget = null;
  let activeAllowedKeys = null;
  let activeOrderedKeys = [];
  let activeKeyOrder = new Map();
  let checkerById = {};
  let capabilities = null;
  let currentKey = null;

  // 5-level recall / hesitation / backtrack state (silence-only so 6-harakah Madd never counts as a pause)
  let highWaterMarkIdx = -1;
  let highWaterMarkKey = null;
  let recitedIndices = new Set();
  let waitingKeyOverride = null;
  let activeBacktrackKey = null;
  let pendingJumpIdx = -1;
  let pendingJumpCount = 0;
  let lastAdvanceAt = 0;
  let lastTickAt = 0;
  let silentPauseMs = 0;
  let currentIsSpeaking = false;
  let recallMarksByKey = {};
  let backtrackCount = 0;
  let unjustifiedBacktrackCount = 0;
  let lastBacktrackSpotIdx = -1;
  let sameSpotRepeatCount = 0;
  let selfCorrectionCount = 0;
  let pauseTimer = null;

  const buildFluencySnapshot = () => {
    let maxRecallLevel = 1;
    for (const m of Object.values(recallMarksByKey)) {
      if (m && m.level > maxRecallLevel) maxRecallLevel = m.level;
    }
    return {
      recallMarksByKey,
      maxRecallLevel,
      backtrackCount,
      unjustifiedBacktrackCount,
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
    const now = Date.now();
    lastAdvanceAt = now;
    lastTickAt = now;
    silentPauseMs = 0;
    pauseTimer = setInterval(() => {
      if (!activeMic || !lastAdvanceAt) return;
      const tickNow = Date.now();
      const dt = Math.max(0, tickNow - lastTickAt);
      lastTickAt = tickNow;

      // Only count silence toward recall pauses; active voicing (e.g. 6-harakah Madd) resets silence
      if (currentIsSpeaking) {
        silentPauseMs = 0;
      } else {
        silentPauseMs += dt;
      }

      const level = classifyRecallPauseLevel(silentPauseMs);
      const nextExpectedKey = highWaterMarkIdx >= 0
        ? (activeOrderedKeys[highWaterMarkIdx + 1] || highWaterMarkKey)
        : activeOrderedKeys[0];
      const targetKey = waitingKeyOverride || nextExpectedKey || currentKey || null;
      if (level >= 2 && targetKey) {
        upsertRecallMark(targetKey, level, 'pause');
      }
      emit({
        pauseElapsedMs: silentPauseMs,
        ...(level >= 2 ? { fluency: buildFluencySnapshot() } : {}),
      });
    }, 800);
  };

  const initialEngine = getEngine();
  const initialTier = getTilawaTier();
  const alreadyReady = Boolean(initialEngine.tilawaInstance && initialEngine.preparedTier === initialTier && initialEngine.referenceIndex);

  let snapshot = {
    phase: alreadyReady ? 'ready' : 'idle', // idle | preparing | ready | starting | listening | stopping | error
    tier: initialTier,
    progress: alreadyReady ? 1 : 0,
    loadingStage: null,
    micLevel: 0,
    isSpeaking: false,
    pauseElapsedMs: 0,
    currentKey: null,
    discoveryPrefixKeys: [],
    activeTargetId: null,
    checkerById: {},
    summary: summarizeVoiceMistakes({}),
    capabilities: null,
    fluency: { recallMarksByKey: {}, maxRecallLevel: 1, backtrackCount: 0, selfCorrectionCount: 0 },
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
        tier: ev.tier || getEngine().preparedTier,
        backend: ev.backend || 'wasm',
      };
      emit({ capabilities });
      return;
    }

    if (ev.type === 'position') {
      const isLocked = ev.state === 'locked';
      const isAcquiring = ev.state === 'acquiring';
      const isAmbiguous = ev.state === 'ambiguous';
      if (!isLocked && !isAcquiring && !isAmbiguous) return;

      const anchor = highWaterMarkIdx >= 0 ? highWaterMarkIdx : 0;
      let obsKey = null;

      if (isAmbiguous) {
        // Pick the hypothesis (or expected) closest to our current sequential anchor (fixes Al-Fatiha Basmalah vs Ayah 3)
        const candidates = [];
        if (ev.expected) candidates.push(ev.expected);
        if (Array.isArray(ev.hypotheses)) {
          for (const h of ev.hypotheses) {
            if (h?.word) candidates.push(h.word);
          }
        }
        if (Array.isArray(ev.observed)) {
          for (const o of ev.observed) {
            if (o?.word) candidates.push(o.word);
          }
        }
        let bestDist = Infinity;
        for (const c of candidates) {
          const k = toTilawaWordKey(c);
          const idx = k ? activeKeyOrder.get(k) : undefined;
          if (typeof idx === 'number') {
            const dist = Math.abs(idx - anchor);
            if (dist <= 4 && dist < bestDist) {
              bestDist = dist;
              obsKey = k;
            }
          }
        }
      } else {
        const firstObserved = Array.isArray(ev.observed) ? ev.observed[0] : null;
        obsKey = firstObserved ? toTilawaWordKey(firstObserved.word) : null;
      }

      if (obsKey && (!activeAllowedKeys || activeAllowedKeys.has(obsKey))) {
        const obsIdx = activeKeyOrder.get(obsKey);
        let fluencyChanged = false;

        if (typeof obsIdx === 'number') {
          // Guard against acquiring-phase false jumps (e.g. Basmalah confused with Ayah 3)
          if (isAcquiring && Math.abs(obsIdx - anchor) > 4) {
            return;
          }

          if (isLocked || ((isAmbiguous || isAcquiring) && obsIdx > highWaterMarkIdx && obsIdx - anchor <= 4)) {
            // Guard against sudden jumps (forward OR backward) to similar words elsewhere on the page
            if (highWaterMarkIdx >= 0 && Math.abs(obsIdx - highWaterMarkIdx) > 6) {
              if (pendingJumpIdx !== -1 && Math.abs(obsIdx - pendingJumpIdx) <= 3) {
                pendingJumpCount += 1;
              } else {
                pendingJumpIdx = obsIdx;
                pendingJumpCount = 1;
              }
              if (pendingJumpCount < 2) {
                return;
              }
            }
            pendingJumpIdx = -1;
            pendingJumpCount = 0;

            if (obsIdx > highWaterMarkIdx) {
              const prevHigh = highWaterMarkIdx;
              if (silentPauseMs > 0) {
                const pauseLvl = classifyRecallPauseLevel(silentPauseMs);
                const pausedKey = waitingKeyOverride || activeOrderedKeys[highWaterMarkIdx + 1] || highWaterMarkKey;
                if (pauseLvl >= 2 && pausedKey) {
                  upsertRecallMark(pausedKey, pauseLvl, 'pause');
                  fluencyChanged = true;
                }
              }
              if (prevHigh < 0) {
                if (obsIdx <= 4) {
                  for (let i = 0; i <= obsIdx; i += 1) recitedIndices.add(i);
                } else {
                  recitedIndices.add(obsIdx);
                }
              } else if (obsIdx - prevHigh <= 4) {
                for (let i = prevHigh; i <= obsIdx; i += 1) recitedIndices.add(i);
              } else {
                // Forward jump: only mark landing word as recited so skipped words can still be flagged
                recitedIndices.add(obsIdx);
              }
              highWaterMarkIdx = obsIdx;
              highWaterMarkKey = obsKey;
              waitingKeyOverride = null;
              if (activeBacktrackKey && obsKey !== activeBacktrackKey) {
                const btIdx = activeKeyOrder.get(activeBacktrackKey);
                if (typeof btIdx === 'number' && obsIdx > btIdx) {
                  activeBacktrackKey = null;
                }
              }
              lastAdvanceAt = Date.now();
              silentPauseMs = 0;
            } else if (obsIdx < highWaterMarkIdx) {
              // Backtrack detected: always protect next unrecited expected word from false errors.
              // Classify as unjustified ONLY if preceded by long hesitation (>= 2.5s) or looping at the same spot.
              backtrackCount += 1;
              activeBacktrackKey = activeOrderedKeys[highWaterMarkIdx + 1] || null;

              const isSameSpotLoop = lastBacktrackSpotIdx >= 0 && Math.abs(highWaterMarkIdx - lastBacktrackSpotIdx) <= 2;
              sameSpotRepeatCount = isSameSpotLoop ? sameSpotRepeatCount + 1 : 1;
              lastBacktrackSpotIdx = highWaterMarkIdx;

              const isUnjustified = silentPauseMs >= 2500 || sameSpotRepeatCount >= 2;
              if (isUnjustified) {
                unjustifiedBacktrackCount += 1;
                if (highWaterMarkKey) {
                  const lvl = silentPauseMs >= 4500 || sameSpotRepeatCount >= 3 ? 4 : 3;
                  upsertRecallMark(highWaterMarkKey, lvl, 'hesitation');
                }
                fluencyChanged = true;
              }
              lastAdvanceAt = Date.now();
              silentPauseMs = 0;
            }
          }
        }

        currentKey = obsKey;
        emit(
          fluencyChanged
            ? {
              currentKey,
              pauseElapsedMs: 0,
              fluency: buildFluencySnapshot(),
            }
            : { currentKey, pauseElapsedMs: 0 }
        );
      }
      return;
    }

    if (ev.type === 'checker') {
      // Suppress false error on unrecited expected word while backtracking or far ahead/behind confirmed progress
      const errKey = toTilawaWordKey(ev.location);
      if (activeBacktrackKey && errKey === activeBacktrackKey) {
        return;
      }
      const errIdx = errKey ? activeKeyOrder.get(errKey) : undefined;
      const isPassageSkip = ev.errorClass === 'skipped_passage';
      if (
        !isPassageSkip &&
        (ev.state === 'suspected' || ev.state === 'confirmed') &&
        typeof errIdx === 'number' &&
        highWaterMarkIdx >= 0 &&
        errIdx <= highWaterMarkIdx - 6 &&
        recitedIndices.has(errIdx)
      ) {
        // Region already passed by 6+ words: never record or late-confirm a mistake behind the reciter
        const existingId = ev.id ? String(ev.id) : null;
        if (existingId && checkerById[existingId]?.state === 'suspected') {
          const next = { ...checkerById };
          delete next[existingId];
          checkerById = next;
          emit({ checkerById, summary: summarizeVoiceMistakes(checkerById) });
        }
        return;
      }
      if (
        (ev.state === 'suspected' || ev.state === 'confirmed') &&
        !(ev.id && String(ev.id) in checkerById) &&
        typeof errIdx === 'number' &&
        errIdx > Math.max(highWaterMarkIdx, 0) + 12
      ) {
        return;
      }

      const prevEntry = ev.id ? checkerById[String(ev.id)] : null;
      const nextMap = applyVoiceCheckerEvent(checkerById, ev, activeAllowedKeys);
      if (nextMap !== checkerById) {
        checkerById = nextMap;
        let fluencyChanged = false;
        if (ev.state === 'resolved' && prevEntry) {
          selfCorrectionCount += 1;
          if (prevEntry.key) {
            upsertRecallMark(prevEntry.key, 2, 'self_correction');
          }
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

  async function prepare({ tier } = {}) {
    const requestedTier = tier === 'lite' || tier === 'full' ? tier : getTilawaTier();
    return serialize(async () => {
      const eng = getEngine();
      if (eng.tilawaInstance && eng.preparedTier === requestedTier && eng.referenceIndex) {
        emit({ phase: 'ready', tier: requestedTier, progress: 1, errorCode: null });
        return;
      }

      const myGen = ++generation;
      await cleanupCapture();

      if (useShared && sharedEngine.preparePromise) {
        emit({
          phase: 'preparing',
          tier: requestedTier,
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
        if (refreshed.tilawaInstance && refreshed.preparedTier === requestedTier && refreshed.referenceIndex) {
          emit({ phase: 'ready', tier: requestedTier, progress: 1, loadingStage: null, errorCode: null });
          return;
        }
      }

      if (eng.tilawaInstance && eng.preparedTier !== requestedTier) {
        try {
          await eng.tilawaInstance.dispose();
        } catch {
          // Ignore dispose error
        }
        setEngine(null, null, eng.referenceIndex);
      }

      emit({ phase: 'preparing', tier: requestedTier, progress: 0, loadingStage: 'model', errorCode: null });
      await evictFullModelCacheOnMobile();
      // Yield one tick so the browser paints the loading indicator before heavy WASM/ONNX work starts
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
            tier: requestedTier,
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
            setEngine(instance, requestedTier, refIdx);
          }
          return;
        }

        setEngine(instance, requestedTier, refIdx);
        emit({ phase: 'ready', tier: requestedTier, progress: 1, errorCode: null });
      } catch (err) {
        if (useShared) sharedEngine.preparePromise = null;
        if (generation !== myGen) return;
        emit({
          phase: 'error',
          tier: requestedTier,
          errorCode: normalizeTilawaError(err, requestedTier),
        });
        throw err;
      }
    });
  }

  async function start(target, candidateTargets = [], startOptions = {}) {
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
        const currentTier = getTilawaTier();
        emit({ phase: 'error', errorCode: 'NOT_PREPARED', tier: currentTier });
        throw new Error('NOT_PREPARED');
      }

      const validated = validateTilawaTarget(target, eng.referenceIndex);
      if (!validated.valid) {
        pendingPreparedMic?.release?.();
        emit({ phase: 'error', errorCode: validated.reason || 'INVALID_RANGE' });
        throw new Error(validated.reason || 'INVALID_RANGE');
      }

      const validatedPool = Array.isArray(candidateTargets) && candidateTargets.length > 1
        ? candidateTargets
          .map((c) => validateTilawaTarget(c, eng.referenceIndex))
          .filter((v) => v.valid)
          .map((v) => ({ ...v, keyOrder: new Map(v.keys.map((k, idx) => [k, idx])) }))
        : [];
      const useSmartDiscovery =
        validatedPool.length > 1 && typeof eng.tilawaInstance.startFreeRecitation === 'function';

      const activateMemorizationTarget = (chosen) => {
        activeTarget = chosen.target;
        activeAllowedKeys = new Set(chosen.keys);
        activeOrderedKeys = chosen.keys;
        activeKeyOrder = new Map(chosen.keys.map((k, idx) => [k, idx]));
        checkerById = {};
        capabilities = null;
        currentKey = null;
        highWaterMarkIdx = -1;
        highWaterMarkKey = null;
        recitedIndices = new Set();
        waitingKeyOverride = null;
        activeBacktrackKey = null;
        pendingJumpIdx = -1;
        pendingJumpCount = 0;
        lastAdvanceAt = 0;
        recallMarksByKey = {};
        backtrackCount = 0;
        unjustifiedBacktrackCount = 0;
        lastBacktrackSpotIdx = -1;
        sameSpotRepeatCount = 0;
        selfCorrectionCount = 0;
      };

      activateMemorizationTarget(validated);

      emit({
        phase: 'starting',
        currentKey: null,
        discoveryPrefixKeys: [],
        activeTargetId: validated.target.targetId,
        checkerById: {},
        summary: summarizeVoiceMistakes({}),
        fluency: buildFluencySnapshot(),
        errorCode: null,
      });

      const makeOnLevel = () => (db) => {
        if (generation !== myGen) return;
        const now = Date.now();
        if (now - lastLevelEmitAt < 90) return;
        lastLevelEmitAt = now;
        const level = Number.isFinite(db) ? Math.max(0, Math.min(1, (db + 55) / 50)) : 0;
        currentIsSpeaking = level > 0.12;
        if (currentIsSpeaking) {
          silentPauseMs = 0;
        }
        notifyMicLevel({ micLevel: level, isSpeaking: currentIsSpeaking });
      };

      const startMemorizationCapture = async (chosen, initialKey = null, prefixKeys = []) => {
        activateMemorizationTarget(chosen);
        const session = eng.tilawaInstance.startMemorization(
          {
            surah: chosen.target.surah,
            fromAyah: chosen.target.fromAyah,
            toAyah: chosen.target.toAyah,
          },
          { confirm: { after: 'next-word' } }
        );
        const unsub = session.subscribe(handleEvent);
        activeSession = session;
        activeUnsubscribe = unsub;

        const listenOpts = { onLevel: makeOnLevel() };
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
          activeTargetId: chosen.target.targetId,
          discoveryPrefixKeys: prefixKeys,
          ...(initialKey ? { currentKey: initialKey } : {}),
          micLevel: 0,
          isSpeaking: false,
          errorCode: null,
        });
      };

      try {
        if (!useSmartDiscovery) {
          await startMemorizationCapture(validated);
          return;
        }

        // Smart discovery: listen freely until the reciter locks onto any candidate page/anchor
        let locked = false;
        const discoverySession = eng.tilawaInstance.startFreeRecitation({ confirm: { after: 'next-word' } });
        const discoveryUnsub = discoverySession.subscribe((ev) => {
          if (locked || generation !== myGen) return;
          if (ev?.type !== 'position') return;
          if (ev.state !== 'locked' && ev.state !== 'acquiring' && ev.state !== 'ambiguous') return;

          const rawWords = [];
          if (Array.isArray(ev.observed)) {
            for (const o of ev.observed) {
              if (o?.word) rawWords.push(o.word);
            }
          }
          if (Array.isArray(ev.hypotheses)) {
            for (const h of ev.hypotheses) {
              if (h?.word) rawWords.push(h.word);
            }
          }
          const observedKeys = rawWords.map((w) => toTilawaWordKey(w)).filter(Boolean);
          if (observedKeys.length === 0) return;

          let bestMatch = null;
          for (const k of observedKeys) {
            for (const c of validatedPool) {
              const idx = c.keyOrder.get(k);
              if (typeof idx === 'number') {
                // Require either locked state or proximity to candidate start so single-word noise doesn't misfire
                if (ev.state === 'locked' || idx <= 6) {
                  const score = idx - (Number(c.target.priorityBias) || 0);
                  if (!bestMatch || score < bestMatch.score) {
                    bestMatch = { chosen: c, key: k, idx, score };
                  }
                }
              }
            }
          }
          if (bestMatch) {
            locked = true;
            const prefixKeys = bestMatch.idx <= 6
              ? bestMatch.chosen.keys.slice(0, bestMatch.idx + 1)
              : [bestMatch.key];
            void (async () => {
              try {
                await cleanupCapture();
                if (generation !== myGen) return;
                await startMemorizationCapture(bestMatch.chosen, bestMatch.key, prefixKeys);
              } catch (handoffErr) {
                await cleanupCapture();
                if (generation !== myGen) return;
                emit({
                  phase: 'error',
                  errorCode: normalizeTilawaError(handoffErr, eng.preparedTier),
                });
              }
            })();
          }
        });
        activeSession = discoverySession;
        activeUnsubscribe = discoveryUnsub;

        const discListenOpts = { onLevel: makeOnLevel() };
        if (pendingPreparedMic) {
          discListenOpts.prepared = pendingPreparedMic;
          pendingPreparedMic = null;
        }
        const mic = await eng.tilawaInstance.listen(discoverySession, discListenOpts);
        if (generation !== myGen) {
          try {
            await mic.stop();
          } catch {
            // Stop late microphone handle immediately
          }
          if (typeof discoveryUnsub === 'function') discoveryUnsub();
          return;
        }
        activeMic = mic;
        emit({ phase: 'listening', micLevel: 0, isSpeaking: false, errorCode: null });
      } catch (err) {
        pendingPreparedMic?.release?.();
        await cleanupCapture();
        if (generation !== myGen) return;
        emit({
          phase: 'error',
          errorCode: normalizeTilawaError(err, eng.preparedTier),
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
        currentKey: null,
        discoveryPrefixKeys: [],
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
        localPreparedTier = null;
      }
      activeTarget = null;
      activeAllowedKeys = null;
      checkerById = {};
      currentKey = null;
      emit({
        phase: getEngine().tilawaInstance ? 'ready' : 'idle',
        progress: getEngine().tilawaInstance ? 1 : 0,
        micLevel: 0,
        isSpeaking: false,
        currentKey: null,
        discoveryPrefixKeys: [],
        checkerById: {},
        summary: summarizeVoiceMistakes({}),
        capabilities: null,
        errorCode: null,
      });
    });
  }

  function resetPauseTimer(nextWaitingKey = null) {
    const now = Date.now();
    lastAdvanceAt = now;
    lastTickAt = now;
    silentPauseMs = 0;
    if (nextWaitingKey) {
      waitingKeyOverride = nextWaitingKey;
    }
    emit({ pauseElapsedMs: 0 });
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

  return {
    prepare,
    start,
    stop,
    dispose,
    resetPauseTimer,
    dismissLatestMistake,
    subscribeMicLevel,
    getSnapshot: () => snapshot,
  };
}
