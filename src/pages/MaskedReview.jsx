import { Fragment, useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { SRSService } from '../services/srs'
import StorageService from '../services/storage'
import { annotationService } from '../services/annotations'
import mutashabihatPhrases from '../data/mutashabihat_phrases.json'
import mutashabihatVerses from '../data/mutashabihat_verses.json'
import { MutashabihatViewerModal } from '../components/ui/WordRenderer'
import AnnotationContextMenu from '../components/ui/AnnotationContextMenu'
import AnnotationInputModal from '../components/ui/AnnotationInputModal'
import AnnotationTooltip from '../components/ui/AnnotationTooltip'
import AnnotationToast from '../components/ui/AnnotationToast'
import MutashabihahHoverHint from '../components/ui/MutashabihahHoverHint'
import ModeMorphFrame from '../components/ui/ModeMorphFrame'
import MobileAnnotationViewer from '../components/ui/MobileAnnotationViewer'
import SurahDivider from '../components/ui/SurahDivider'
import BlurredChunk from '../components/ui/BlurredChunk'
import Bismillah from '../components/ui/Bismillah'
import { toArabicIndic } from '../core/arabicUtils'
import AyahSeparator from '../components/ui/AyahSeparator'
import BackButton from '../components/ui/BackButton'
import TutorialOverlay from '../components/ui/TutorialOverlay'
import ReviewEngine from '../components/game/engine/ReviewEngine'
import RatingButtons from '../components/ui/RatingButtons'
import VoiceRecitationBar, { VoiceRecitationButton } from '../components/ui/VoiceRecitationBar'
import { useVoiceRecitation } from '../regions/useVoiceRecitation'
import { buildTilawaTargets, refineTilawaTargetsByMaskedState } from '../services/tilawaWordMap'
import { calibrateVoiceWeights } from '../services/tilawaMistakes'
import { syncMushafLineRibbons } from '../core/lineRibbons'
import { recordRatingHistory } from '../services/statsService'
import { applyKashidaToWord, getOpeningMushafLayout, getPrecomputedMushafLayout, hasPrecomputedMushafLayout, isStandardMushafPage, measureArabicVisualWidth } from '../core/mushafLayout'
import MushafScaledFrame from '../components/ui/MushafScaledFrame'
import quranWordWeights from '../data/quran_word_weights.json'
import { THEMES_DATA } from '../data/themes'

const MaskedReview = ({ onBack, showToast }) => {
    const [page, setPage] = useState(null)
    const [words, setWords] = useState([])
    const [status, setStatus] = useState('loading') // loading, playing, rating

    // Smart Review Settings
    const [mode, setMode] = useState(() => {
        const saved = localStorage.getItem('smartReviewMode')
        return saved === 'twopage' ? 'twopage' : 'flip'
    })
    const [selectedFont, setSelectedFont] = useState(() => localStorage.getItem('smartReviewFont') || 'Amiri Quran')
    const [pageThemeMode, setPageThemeMode] = useState(() => localStorage.getItem('raseenPageTheme') || 'night')
    const [showMaskedAnnotationBorders, setShowMaskedAnnotationBorders] = useState(() => localStorage.getItem('raseen.masked.annotation-borders') === 'true')
    const [showSettings, setShowSettings] = useState(false)

    const toggleMaskedAnnotationBorders = () => {
        setShowMaskedAnnotationBorders(prev => {
            const next = !prev
            try { localStorage.setItem('raseen.masked.annotation-borders', String(next)) } catch { /* ignore */ }
            return next
        })
    }

    const [isPortrait, setIsPortrait] = useState(window.innerHeight > window.innerWidth)
    const [isMobile, setIsMobile] = useState(window.innerWidth < 768)

    useEffect(() => {
        const handleResize = () => {
            setIsPortrait(window.innerHeight > window.innerWidth)
            setIsMobile(window.innerWidth < 768)
        }
        window.addEventListener('resize', handleResize)
        return () => window.removeEventListener('resize', handleResize)
    }, [])

    useEffect(() => {
        const lockOrientation = async () => {
            if (mode === 'twopage' && screen.orientation && typeof screen.orientation.lock === 'function') {
                try {
                    await screen.orientation.lock('landscape')
                } catch (e) {
                    console.log('Orientation lock not supported or rejected:', e)
                }
            }
        }
        lockOrientation()
        return () => {
            if (screen.orientation && typeof screen.orientation.unlock === 'function') {
                try {
                    screen.orientation.unlock()
                } catch (e) { }
            }
        }
    }, [mode])

    // Font Options
    const quranFonts = [
        { id: 'Amiri Quran', name: 'الأميري (قرآن)', family: "'Amiri Quran'" },
        { id: 'Scheherazade New', name: 'شهرزاد (عادي)', family: "'Scheherazade New'" },
        { id: 'Hafs', name: 'خط حفص (محلي)', family: "'Hafs'" }
    ]

    const engineAreaRef = useRef(null)
    const [modeMorph, setModeMorph] = useState(null)

    const measureRelativeRect = (el, container) => {
        if (!el || !container) return null
        const er = el.getBoundingClientRect()
        const cr = container.getBoundingClientRect()
        if (er.width < 40 || er.height < 40) return null
        const top = Math.max(0, er.top - cr.top)
        const left = Math.max(0, er.left - cr.left)
        const maxW = Math.max(40, cr.width - left)
        const maxH = Math.max(40, cr.height - top)
        return {
            left,
            top,
            width: Math.min(er.width, maxW),
            height: Math.min(er.height, maxH),
        }
    }

    const findVisibleCard = (container, selector) => {
        if (!container) return null
        const nodes = Array.from(container.querySelectorAll(selector))
        const vw = window.innerWidth
        let best = null
        let bestOverlap = 0
        for (const el of nodes) {
            const r = el.getBoundingClientRect()
            if (r.width < 40 || r.height < 40) continue
            const overlap = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0))
            if (overlap > bestOverlap) {
                bestOverlap = overlap
                best = el
            }
        }
        return best
    }

    const cloneCardSnapshot = (el) => {
        if (!el) return null
        const clone = el.cloneNode(true)
        clone.style.margin = '0'
        clone.style.width = '100%'
        clone.style.height = '100%'
        clone.style.maxWidth = 'none'
        clone.style.pointerEvents = 'none'
        clone.style.boxSizing = 'border-box'
        // Remove duplicate IDs so DOM queries never collide with the real page underneath
        clone.removeAttribute('id')
        clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'))
        return clone
    }

    const changeMode = (newMode) => {
        if (newMode === mode) return

        // Snapshot the REAL ON-SCREEN card(s) BEFORE swapping engines (never off-screen carousel slides)
        const areaEl = engineAreaRef.current
        if (areaEl) {
            const areaRect = areaEl.getBoundingClientRect()
            const isWide = window.innerWidth >= 768
            const spreadW = Math.min(1480, Math.max(280, areaRect.width - 16))
            const spreadLeft = (areaRect.width - spreadW) / 2
            const halfW = spreadW / 2
            const spreadH = Math.max(200, areaRect.height - 14)

            if (mode === 'twopage' && newMode === 'flip') {
                // Closing 2 -> 1: right leaf glides smoothly to center; left leaf tucks behind it
                const rightEl = findVisibleCard(areaEl, '.book-flip-half--right .two-page-card')
                    || findVisibleCard(areaEl, '.book-page-right .two-page-card')
                const leftEl = findVisibleCard(areaEl, '.book-flip-half--left .two-page-card')
                    || findVisibleCard(areaEl, '.book-page-left .two-page-card')

                const fromRightRect = measureRelativeRect(rightEl, areaEl)
                const fromLeftRect = measureRelativeRect(leftEl, areaEl)
                if (fromRightRect) {
                    const targetW = isWide ? Math.min(850, areaRect.width * 0.92) : Math.max(260, areaRect.width - 16)
                    const toRightRect = {
                        left: (areaRect.width - targetW) / 2,
                        top: fromRightRect.top,
                        width: targetW,
                        height: fromRightRect.height,
                    }
                    const toLeftRect = fromLeftRect ? {
                        left: (areaRect.width - targetW) / 2,
                        top: fromLeftRect.top,
                        width: fromLeftRect.width,
                        height: fromLeftRect.height,
                    } : null

                    setModeMorph({
                        active: true,
                        direction: 'to-one',
                        rightClone: cloneCardSnapshot(rightEl),
                        leftClone: cloneCardSnapshot(leftEl),
                        fromRightRect,
                        toRightRect,
                        fromLeftRect,
                        toLeftRect,
                        key: Date.now(),
                    })
                }
            } else if (mode === 'flip' && newMode === 'twopage') {
                // Opening 1 -> 2: visible single card glides smoothly to the right spread slot (zero blank screen)
                const singleEl = findVisibleCard(areaEl, '.smart-review-card-width')
                const fromRightRect = measureRelativeRect(singleEl, areaEl)
                if (fromRightRect) {
                    const toRightRect = {
                        left: spreadLeft + halfW,
                        top: 6,
                        width: halfW,
                        height: spreadH,
                    }
                    setModeMorph({
                        active: true,
                        direction: 'to-two',
                        rightClone: cloneCardSnapshot(singleEl),
                        leftClone: null,
                        fromRightRect,
                        toRightRect,
                        fromLeftRect: null,
                        toLeftRect: null,
                        key: Date.now(),
                    })
                }
            }
        }

        setMode(newMode)
        localStorage.setItem('smartReviewMode', newMode)
        if (page) {
            if (newMode === 'twopage') {
                const pair = pagePairs.find(p => p.right?.id === page.id || p.left?.id === page.id)
                if (pair) {
                    const rightWords = generateWordsForPage(pair.right)
                    const leftWords = pair.left ? generateWordsForPage(pair.left) : []
                    setWords([...rightWords, ...leftWords])
                    return
                }
            }
            setWords(generateWordsForPage(page))
        }
    }

    const handleFontChange = (e) => {
        const font = e.target.value
        setSelectedFont(font)
        localStorage.setItem('smartReviewFont', font)
    }

    const handlePageThemeChange = (theme) => {
        setPageThemeMode(theme)
        localStorage.setItem('raseenPageTheme', theme)
    }

    const cycleFont = () => {
        const idx = quranFonts.findIndex(f => f.id === selectedFont)
        const nextFont = quranFonts[(idx + 1) % quranFonts.length]
        setSelectedFont(nextFont.id)
        localStorage.setItem('smartReviewFont', nextFont.id)
    }

    const SPEED_LEVELS = [
        { level: 5, value: 1, label: 'سريع جداً' },
        { level: 4, value: 20, label: 'سريع' },
        { level: 3, value: 40, label: 'متوسط' },
        { level: 2, value: 60, label: 'هادئ' },
        { level: 1, value: 80, label: 'بطيء' },
        { level: 0, value: 100, label: 'إيقاف' }
    ]

    const [showSpeedPopover, setShowSpeedPopover] = useState(false)
    const [showFontPopover, setShowFontPopover] = useState(false)

    const [timer, setTimer] = useState(0)
    const [revealedCount, setRevealedCount] = useState(0)
    const [startTime, setStartTime] = useState(null)
    const [isPaused, setIsPaused] = useState(true)
    const [sliderValue, setSliderValue] = useState(100)
    const [initialLoadComplete, setInitialLoadComplete] = useState(false)

    // Forced Rating State
    const [pageLoadTime, setPageLoadTime] = useState(Date.now())
    const [showForcedRating, setShowForcedRating] = useState(false)
    const [pendingNavigation, setPendingNavigation] = useState(null)

    const sliderRef = useRef(null)
    // this is rverse way because the slider is reverse
    const autoRevealSpeed = sliderValue === 100 ? 0 : Math.max(600, Math.round(2400 - ((-1 * sliderValue + 100) / 99) * (2400 - 600)))
    const currentSpeedLevel = sliderValue >= 95 ? 0 : sliderValue >= 70 ? 1 : sliderValue >= 50 ? 2 : sliderValue >= 30 ? 3 : sliderValue >= 10 ? 4 : 5
    const activeFontName = quranFonts.find(f => f.id === selectedFont)?.name || selectedFont

    // Annotation State
    const [annotations, setAnnotations] = useState({})
    const [selectedWordIds, setSelectedWordIds] = useState(new Set())
    const [contextMenu, setContextMenu] = useState(null)
    const [tooltip, setTooltip] = useState(null)
    const [mobileToast, setMobileToast] = useState(null)
    const [mobileViewer, setMobileViewer] = useState(null)
    const longPressTimerRef = useRef(null)
    const isLongPressRef = useRef(false)
    const tooltipHideTimerRef = useRef(null)
    const [inputModal, setInputModal] = useState({ show: false, type: null, initialValue: '' })
    const [mobileAnchor, setMobileAnchor] = useState(null)
    const [selectedRating, setSelectedRating] = useState(null)
    const [globalBookmark, setGlobalBookmark] = useState(StorageService.getGlobalBookmark())
    const [activeMutashabihah, setActiveMutashabihah] = useState(null)
    const [mutashabihahHint, setMutashabihahHint] = useState(null)
    const [revealingDelays, setRevealingDelays] = useState({})
    const revealCleanupTimerRef = useRef(null)
    const containerRef = useRef(null)

    const getMutashabihahPhrase = useCallback((sId, ayahNum, wordIdx) => {
        const key = `${sId}:${ayahNum}`
        const phraseIds = mutashabihatVerses[key]
        if (!phraseIds) return null

        const memorizedPageIds = new Set(StorageService.getMemorizedPageIds())
        const sortedPages = StorageService.getSortedPages()

        for (const phraseId of phraseIds) {
            const phraseData = mutashabihatPhrases[phraseId]
            if (!phraseData) continue

            // Count memorized occurrences
            const keys = Object.keys(phraseData.ayah)
            let memorizedCount = 0
            for (const k of keys) {
                const [surah, ayah] = k.split(':').map(Number)
                const pageObj = sortedPages.find(p => p.surahId === surah && p.ayahs.some(a => a.number === ayah))
                if (pageObj && memorizedPageIds.has(pageObj.id)) {
                    memorizedCount++
                }
            }

            if (memorizedCount >= 2) {
                const ranges = phraseData.ayah[key]
                if (ranges) {
                    for (const [start, end] of ranges) {
                        if (wordIdx >= start && wordIdx < end) {
                            return { phraseId, phraseData }
                        }
                    }
                }
            }
        }
        return null
    }, [])

    // Handle Resize
    useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 768)
        window.addEventListener('resize', handleResize)
        return () => window.removeEventListener('resize', handleResize)
    }, [])

    // Load just the smart page and not bookmark(ever)
    useEffect(() => {
        const boomarkPage = StorageService.getGlobalBookmark()
        loadSmartPage()
    }, [])

    const toggleGlobalBookmark = (e) => {
        e.stopPropagation();
        if (!page) return;

        if (globalBookmark === page.id) {
            StorageService.setGlobalBookmark(null)
            setGlobalBookmark(null)
            showToast('تم إزالة العلامة المرجعية', 'info')
        } else {
            StorageService.setGlobalBookmark(page.id)
            setGlobalBookmark(page.id)
            showToast('تم تعيين الصفحة كعلامة مرجعية', 'success')
        }
    }

    // Tutorial Logic
    const [showTutorial, setShowTutorial] = useState(false)
    const [tutorialSteps] = useState([
        {
            title: "كشف الكلمات والآيات",
            description: "اضغط على أي مستطيل لكشف الكلمة، أو اضغط على رقم الآية لكشف الآية كاملة دفعة واحدة، وظلّل أي كلمة مكشوفة لإضافة ملاحظة أو تنبيه صعوبة.",
            icon: "bi-eye-slash"
        },
        {
            title: "الكشف التلقائي والتسميع الصوتي",
            description: "شغّل الكشف التلقائي من الشريط السفلي واضبط سرعته، أو اضغط «تسميع» بالأعلى ليختبرك التطبيق صوتياً دون إنترنت.",
            icon: "bi-mic-fill"
        },
        {
            title: "التخصيص وجدولة الحفظ",
            description: "من زر الإعدادات يمكنك تغيير الخط أو التبديل لعرض صفحتين، وبناءً على تقييمك يحدد النظام موعد المراجعة الأنسب لك.",
            icon: "bi-sliders"
        }
    ])

    useEffect(() => {
        const hasSeen = StorageService.hasSeenTutorial('masked_review_intro')
        if (!hasSeen) {
            setShowTutorial(true)
        }
    }, [])

    // Timer
    useEffect(() => {
        let interval
        if (status === 'playing' && !isPaused) {
            interval = setInterval(() => {
                setTimer(prev => prev + 1)
            }, 1000)
        }
        return () => clearInterval(interval)
    }, [status, isPaused])

    // Auto-reveal setTimeout loop supporting variable Tajweed speeds per word
    useEffect(() => {
        if (autoRevealSpeed === 0 || status !== 'playing' || isPaused) return

        let timeoutId

        const scheduleNextReveal = () => {
            const firstMaskedIdx = words.findIndex(w => w.isMasked)

            if (firstMaskedIdx !== -1) {
                // Determine weight of the word the user is currently reading (the last unmasked word)
                const currentWordIdx = firstMaskedIdx > 0 ? firstMaskedIdx - 1 : 0
                const currentWord = words[currentWordIdx]
                const weight = currentWord?.weight || 1.0
                const delay = autoRevealSpeed * weight

                timeoutId = setTimeout(() => {
                    setWords(prev => {
                        const idx = prev.findIndex(w => w.isMasked)
                        if (idx === -1) return prev
                        const newWords = [...prev]
                        newWords[idx] = { ...newWords[idx], isMasked: false }
                        setRevealedCount(c => c + 1)
                        return newWords
                    })
                }, delay)
            }
        }

        scheduleNextReveal()

        return () => clearTimeout(timeoutId)
    }, [autoRevealSpeed, status, isPaused, words])

    const [showPageSelector, setShowPageSelector] = useState(false)
    const [allPages, setAllPages] = useState([])

    const pagePairs = useMemo(() => {
        const pairs = []
        for (let i = 0; i < allPages.length; i += 2) {
            pairs.push({
                id: `pair_${i}`,
                right: allPages[i],
                left: allPages[i + 1] || null,
                index: i / 2
            })
        }
        return pairs
    }, [allPages])

    // Voice Recitation Controller (Tilawa v2)
    const activeVoiceChunks = useMemo(() => {
        if (!page) return []
        const activePages = mode === 'twopage'
            ? (() => {
                const pair = pagePairs.find(p => p.right?.id === page.id || p.left?.id === page.id)
                return pair ? [pair.right, pair.left].filter(Boolean) : [page]
            })()
            : [page]
        const out = []
        for (const p of activePages) {
            const pageChunks = p.chunks || [{ ...p, isMemorized: true }]
            for (const c of pageChunks) {
                if (c.isMemorized !== false && Array.isArray(c.ayahs) && c.ayahs.length > 0) {
                    out.push({
                        chunkId: c.id,
                        surahId: c.surahId,
                        surahName: c.surahName,
                        ayahs: c.ayahs,
                    })
                }
            }
        }
        return out
    }, [page, mode, pagePairs])

    const baseVoiceTargets = useMemo(() => buildTilawaTargets(activeVoiceChunks), [activeVoiceChunks])
    const annotationsByWordId = useMemo(() => {
        const map = new Map()
        for (const ann of Object.values(annotations || {})) {
            if (!ann) continue
            if (Array.isArray(ann.wordIds) && ann.wordIds.length > 0) {
                for (const wid of ann.wordIds) {
                    const list = map.get(wid)
                    if (list) list.push(ann)
                    else map.set(wid, [ann])
                }
            } else if (ann.id) {
                const list = map.get(ann.id)
                if (list) list.push(ann)
                else map.set(ann.id, [ann])
            }
        }
        return map
    }, [annotations])
    const wordWeightsById = useMemo(() => {
        const map = new Map()
        for (const w of words) {
            if (w?.id) map.set(w.id, measureArabicVisualWidth(w.text, w.isEndOfAyah))
        }
        return map
    }, [words])
    const mutashabihahByWordId = useMemo(() => {
        const map = new Map()
        for (const w of words) {
            if (!w?.id) continue
            const parts = w.id.split('_')
            const info = getMutashabihahPhrase(parseInt(parts[0], 10), parseInt(parts[1], 10), parseInt(parts[2], 10))
            if (info) map.set(w.id, info)
        }
        return map
    }, [words, getMutashabihahPhrase])
    const getCachedKashidaText = useCallback((_wordId, text, kCount) => {
        if (!kCount || kCount <= 0) return text
        return applyKashidaToWord(text, kCount)
    }, [])
    const voiceTargets = useMemo(
        () => refineTilawaTargetsByMaskedState(baseVoiceTargets, words),
        [baseVoiceTargets, words]
    )
    const voiceReviewKey = useMemo(
        () => `masked:${page?.id || ''}:${mode}`,
        [page?.id, mode]
    )

    const voice = useVoiceRecitation({
        reviewKey: voiceReviewKey,
        targets: voiceTargets,
        enabled: status === 'playing' && !!page,
    })

    // Reveal the verified locked word + safely catch up tiny 1..4-word clean gaps behind the reciter
    // (fixes fast/short words like لَمْ / لَا / كَفَرُوا skipped between streaming chunks, without ever revealing mistakes or skipped ayahs)
    useEffect(() => {
        if (voice.phase !== 'listening' || !voice.currentKey) return
        const currentMark = voice.marksByKey?.[voice.currentKey]
        if (currentMark?.state === 'confirmed' || currentMark?.state === 'suspected') return

        const observedWordId = voice.keyToWordId?.get(voice.currentKey) || null
        if (!observedWordId) return
        const obsIdx = words.findIndex(w => w.id === observedWordId)
        if (obsIdx === -1) return

        const indicesToReveal = new Set()
        if (words[obsIdx]?.isMasked) {
            indicesToReveal.add(obsIdx)
        }

        const bindings = voice.selectedTarget?.bindings || []
        const activeWordIds = new Set(bindings.map(b => b.wordId))
        const observedOrder = bindings.findIndex(b => b.key === voice.currentKey)
        if (observedOrder !== -1) {
            const firstMaskedIdx = words.findIndex(
                w => w.isMasked && (activeWordIds.size === 0 || activeWordIds.has(w.id)) && voice.wordIdToKey.has(w.id)
            )
            if (firstMaskedIdx !== -1 && firstMaskedIdx < obsIdx) {
                const expectedKey = voice.wordIdToKey.get(words[firstMaskedIdx].id)
                const expectedOrder = bindings.findIndex(b => b.key === expectedKey)
                const gap = expectedOrder !== -1 ? observedOrder - expectedOrder : -1
                if (gap >= 1 && gap <= 4) {
                    for (let o = expectedOrder; o < observedOrder; o += 1) {
                        const b = bindings[o]
                        if (!b) continue
                        const mark = voice.marksByKey?.[b.key]
                        if (mark) continue // never reveal a word with an active mistake or suspicion
                        const wIdx = words.findIndex(w => w.id === b.wordId && w.isMasked)
                        if (wIdx !== -1) indicesToReveal.add(wIdx)
                    }
                }
            }
        }

        if (indicesToReveal.size === 0) return

        setWords(prev => {
            let changed = false
            const updated = [...prev]
            for (const idx of indicesToReveal) {
                if (updated[idx] && updated[idx].isMasked) {
                    updated[idx] = { ...updated[idx], isVisible: true, isMasked: false }
                    changed = true
                }
            }
            return changed ? updated : prev
        })
        setRevealedCount(c => c + indicesToReveal.size)
        if (isPaused) setIsPaused(false)
    }, [voice.phase, voice.currentKey, voice.marksByKey, voice.keyToWordId, voice.wordIdToKey, voice.selectedTarget, words, isPaused])

    // Next masked word waiting for voice reveal + 20s auto-reveal fallback
    const nextWaitingWordId = useMemo(() => {
        if (voice.phase !== 'listening') return null
        const nextWord = words.find(w => w.isMasked && voice.wordIdToKey.has(w.id))
        return nextWord ? nextWord.id : null
    }, [voice.phase, words, voice.wordIdToKey])

    useEffect(() => {
        if (voice.phase === 'listening' && nextWaitingWordId) {
            voice.resetPauseTimer(nextWaitingWordId)
        }
    }, [voice.phase, nextWaitingWordId, voice.resetPauseTimer])

    // Dynamically measure contiguous selected / skipped word spans per line across all fonts & viewports
    useEffect(() => {
        const raf = requestAnimationFrame(() => syncMushafLineRibbons(document))
        const onResize = () => syncMushafLineRibbons(document)
        window.addEventListener('resize', onResize)
        return () => {
            cancelAnimationFrame(raf)
            window.removeEventListener('resize', onResize)
        }
    }, [words, selectedWordIds, voice.marksByKey, selectedFont, mode, page?.id])

    useEffect(() => {
        if (voice.phase !== 'listening' || voice.pauseElapsedMs < 21000 || !nextWaitingWordId) return
        const idx = words.findIndex(w => w.id === nextWaitingWordId && w.isMasked)
        if (idx === -1) return

        setWords(prev => {
            if (!prev[idx] || !prev[idx].isMasked) return prev
            const updated = [...prev]
            updated[idx] = { ...updated[idx], isVisible: true, isMasked: false }
            return updated
        })
        setRevealedCount(c => c + 1)
        if (isPaused) setIsPaused(false)
    }, [voice.phase, voice.pauseElapsedMs, nextWaitingWordId, words, isPaused])

    const loadSmartPage = async (manualPageId = null, direction = 'next') => {
        // Only show full loading spinner if we don't have a page yet
        if (!page) setStatus('loading')

        setSelectedRating(null)
        try {
            let srsPage;
            let targetOffset = direction === 'next' ? 100 : -100;

            if (manualPageId) {
                const pages = getPagesSafe()
                let srsPage = pages.find(p => p.id === manualPageId || (p.chunks && p.chunks.some(c => c.id === manualPageId)))

                if (srsPage) {
                    if (!srsPage.chunks) {
                        const siblingChunks = StorageService.getPageChunks(srsPage.pageNumber)
                        if (siblingChunks.length > 1) {
                            const enrichedChunks = siblingChunks
                                .sort((a, b) => a.surahId - b.surahId)
                                .map(c => ({ ...c, isMemorized: StorageService.isPageMemorized(c.id) }))
                            srsPage = {
                                ...srsPage,
                                chunks: enrichedChunks,
                                isComposite: true,
                                surahName: enrichedChunks.map(c => c.surahName).filter((v, i, a) => a.indexOf(v) === i).join(' / '),
                                ayahs: enrichedChunks.flatMap(c => c.ayahs),
                                firstAyahId: enrichedChunks[0].firstAyahId,
                                lastAyahId: enrichedChunks[enrichedChunks.length - 1].lastAyahId
                            }
                        }
                    }

                    updatePageState(srsPage)

                    // Fetch SRS in background without blocking UI
                    SRSService.getPageSRS(manualPageId).then(srsData => {
                        if (srsData) {
                            setPage(prev => {
                                if (prev && prev.id === manualPageId) {
                                    return { ...prev, srs: srsData }
                                }
                                return prev
                            })
                        }
                    }).catch(e => console.error('Failed to fetch SRS for page in background', e))
                }
                return
            } else {
                // Smart Selection with Exclusion
                if (mode === 'twopage') {
                    const pagesList = getPagesSafe()
                    const currentIdx = pagesList.findIndex(p => p.id === page?.id)
                    const nextPairIdx = currentIdx !== -1 ? Math.floor(currentIdx / 2) * 2 + 2 : -1
                    if (nextPairIdx !== -1 && nextPairIdx < pagesList.length) {
                        srsPage = pagesList[nextPairIdx]
                    } else {
                        const currentPair = page ? pagePairs.find(p => p.right?.id === page.id || p.left?.id === page.id) : null
                        const excludeIds = []
                        if (currentPair) {
                            if (currentPair.right) excludeIds.push(currentPair.right.id)
                            if (currentPair.left) excludeIds.push(currentPair.left.id)
                        }
                        srsPage = await SRSService.getSmartPage(excludeIds)
                    }
                } else {
                    const excludeIds = page ? [page.id] : []
                    srsPage = await SRSService.getSmartPage(excludeIds)
                }

                // Fallback loop prevention (just in case)
                if (page && srsPage && String(srsPage.id) === String(page.id)) {
                    const pagesList = getPagesSafe()
                    const currentIndex = pagesList.findIndex(p => String(p.id) === String(page.id))
                    if (currentIndex !== -1 && currentIndex < pagesList.length - 1) {
                        srsPage = pagesList[currentIndex + 1]
                    }
                }
            }

            if (!srsPage) {
                showToast('لا توجد صفحات متاحة حالياً', 'error')
                onBack()
                return
            }

            // Build composite page if this page number has sibling chunks
            if (!srsPage.chunks) {
                const siblingChunks = StorageService.getPageChunks(srsPage.pageNumber)
                if (siblingChunks.length > 1) {
                    const enrichedChunks = siblingChunks
                        .sort((a, b) => a.surahId - b.surahId)
                        .map(c => ({ ...c, isMemorized: StorageService.isPageMemorized(c.id) }))
                    srsPage = {
                        ...srsPage,
                        chunks: enrichedChunks,
                        isComposite: true,
                        surahName: enrichedChunks.map(c => c.surahName).filter((v, i, a) => a.indexOf(v) === i).join(' / '),
                        ayahs: enrichedChunks.flatMap(c => c.ayahs),
                        firstAyahId: enrichedChunks[0].firstAyahId,
                        lastAyahId: enrichedChunks[enrichedChunks.length - 1].lastAyahId
                    }
                }
            }

            // Animation Logic for Transition
            if (page) {
                // If it's the SAME page, don't animate? 
                if (srsPage.id === page.id) {
                    // Just reload data? 
                    updatePageState(srsPage)
                    return
                }

                // Strict Review Mode: No fancy transitions for now, just load
                updatePageState(srsPage)
            } else {
                updatePageState(srsPage)
            }

        } catch (error) {
            console.error(error)
            showToast('حدث خطأ أثناء تحميل الصفحة', 'error')
            onBack()
        }
    }

    const updatePageState = (srsPage) => {
        // Double check: don't reload if it's the same page/pair AND we're already playing
        if (page && status === 'playing') {
            if (mode === 'twopage') {
                const oldPair = pagePairs.find(p => p.right?.id === page.id || p.left?.id === page.id)
                const newPair = pagePairs.find(p => p.right?.id === srsPage.id || p.left?.id === srsPage.id)
                if (oldPair && newPair && oldPair.id === newPair.id) {
                    setPage(srsPage)
                    return
                }
            } else if (srsPage.id === page.id) {
                return
            }
        }

        setPage(srsPage)
        setPageLoadTime(Date.now())
        prepareWords(srsPage)
        setShowPageSelector(false)

        setTimer(0)
        setRevealedCount(0)
        setStatus('playing')
        setStartTime(Date.now())
        setIsPaused(true)  // Always start paused on new page

        // Load annotations
        loadAnnotations(srsPage.id)

        // Sync Carousel Page ONLY if it's not already on the correct page
        const pages = getPagesSafe()
        const idx = pages.findIndex(p => String(p.id) === String(srsPage.id))
        if (idx !== -1) {
            const targetCarouselIndex = mode === 'twopage' ? Math.floor(idx / 2) : idx
            if (engineRef.current?.currentIndex !== targetCarouselIndex) {
                engineRef.current?.jumpTo(targetCarouselIndex)
            }
        }

        // Hide the initial loading overlay after a short delay to allow the engine to mount and sync visually
        if (!initialLoadComplete) {
            setTimeout(() => setInitialLoadComplete(true), 500)
        }
    }

    const loadAnnotations = async (pageId) => {
        try {
            const pageAnnos = await annotationService.getAnnotationsForPage(pageId)
            if (pageAnnos) {
                setAnnotations(pageAnnos)
            } else {
                setAnnotations({})
            }
        } catch (err) {
            console.error('Failed to load annotations:', err)
        }
    }

    // Review Engine Ref
    const engineRef = useRef(null)
    const justSelectedRef = useRef(false)

    // Load available pages for selector (composite pages)
    useEffect(() => {
        const pages = StorageService.getCompositeMemorizedPages()
        setAllPages(pages)
    }, [])

    const getPagesSafe = () => {
        if (allPages.length > 0) return allPages
        const pages = StorageService.getCompositeMemorizedPages()
        setAllPages(pages)
        return pages
    }

    // Keyboard Navigation
    useEffect(() => {
        const handleKey = (e) => {
            if (mode !== 'flip' && mode !== 'twopage') return
            if (e.key === 'ArrowRight') engineRef.current?.goToPrev()
            if (e.key === 'ArrowLeft') engineRef.current?.goToNext()
        }
        window.addEventListener('keydown', handleKey)
        return () => window.removeEventListener('keydown', handleKey)
    }, [mode])

    const handleJumpToPage = (pageId) => {
        loadSmartPage(pageId)
    }

    const handleJumpToPageNumber = (pageNumber) => {
        const pages = getPagesSafe()
        const targetPage = pages.find(p => p.pageNumber === pageNumber)
        if (targetPage) {
            handleNavigationAttempt(() => loadSmartPage(targetPage.id))
        } else {
            showToast(`الصفحة ${pageNumber} غير محفوظة في سجل الحفظ الخاص بك.`, 'warning')
        }
    }

    // Quranic waqf/stop marks that should NOT be separate masked words
    // They should merge with the preceding word as one unit
    const isQuranSymbol = (word) => {
        if (!word) return false
        const trimmed = word.trim()
        // Single-char Arabic stop marks and decorative symbols
        const singleCharSymbols = ['ج', 'ط', 'م', 'ص', 'ق', 'س', 'ز', 'ع', '۞', '۩', '\uFFFD']
        // Multi-char marks (never include 'لا'/'لَا' as it is a real Quranic word; waqf laa is U+06D9)
        const multiCharSymbols = ['صلى', 'قلى', 'صل', 'قف']
        if (singleCharSymbols.includes(trimmed) || multiCharSymbols.includes(trimmed)) return true
        // Unicode combining marks (U+06D6 - U+06DC)
        if (trimmed.length === 1) {
            const code = trimmed.charCodeAt(0)
            if (code >= 0x06D6 && code <= 0x06DC) return true
        }
        return false
    }

    const generateWordsForPage = (pageData) => {
        const allWords = []
        // For composite pages, only generate words for memorized chunks
        const chunksToProcess = pageData.chunks
            ? pageData.chunks.filter(c => c.isMemorized)
            : [pageData]

        chunksToProcess.forEach(chunk => {
            const sortedAyahs = [...chunk.ayahs].sort((a, b) => a.number - b.number)
            const surahId = chunk.surahId || pageData.surahId || pageData.surah?.id

            sortedAyahs.forEach((ayah, ayahIdx) => {
                const rawWords = ayah.text.split(/\s+/).filter(w => w.trim() !== '')

                // Merge Quranic symbols with preceding word or first actual word
                const mergedWords = []
                let pendingPrependSymbol = ''
                for (let i = 0; i < rawWords.length; i++) {
                    const token = rawWords[i]
                    if (isQuranSymbol(token)) {
                        if (mergedWords.length > 0) {
                            mergedWords[mergedWords.length - 1] += ' ' + token
                        } else {
                            pendingPrependSymbol = (pendingPrependSymbol ? pendingPrependSymbol + ' ' : '') + token
                        }
                    } else {
                        if (pendingPrependSymbol) {
                            mergedWords.push(pendingPrependSymbol + ' ' + token)
                            pendingPrependSymbol = ''
                        } else {
                            mergedWords.push(token)
                        }
                    }
                }
                if (pendingPrependSymbol) {
                    mergedWords.push(pendingPrependSymbol)
                }

                mergedWords.forEach((text, wordIdx) => {
                    const isVisible = allWords.length === 0 && ayahIdx === 0 && wordIdx < 4
                    const wordId = `${surahId}_${ayah.number}_${wordIdx}`
                    const weight = quranWordWeights[wordId] || 1.0

                    allWords.push({
                        id: wordId,
                        text,
                        isVisible,
                        isMasked: !isVisible,
                        ayahNumber: ayah.number,
                        pageNumber: pageData.pageNumber,
                        isEndOfAyah: wordIdx === mergedWords.length - 1,
                        weight
                    })
                })
            })
        })
        return allWords
    }

    const prepareWords = (pageData) => {
        if (mode === 'twopage') {
            const currentPair = pagePairs.find(p => p.right?.id === pageData.id || p.left?.id === pageData.id)
            if (currentPair) {
                const rightWords = generateWordsForPage(currentPair.right)
                const leftWords = currentPair.left ? generateWordsForPage(currentPair.left) : []
                setWords([...rightWords, ...leftWords])
                return
            }
        }
        setWords(generateWordsForPage(pageData))
    }

    const handleTextSelection = useCallback(() => {
        const selection = window.getSelection()
        if (!selection || selection.isCollapsed) return

        let range
        try { range = selection.getRangeAt(0) } catch (e) { return }

        const container = containerRef.current
        if (!container || !container.contains(range.commonAncestorContainer)) return

        const allWordSpans = container.querySelectorAll('.visible-word')
        const newSelectedIds = new Set()

        allWordSpans.forEach(wordSpan => {
            if (selection.containsNode(wordSpan, true)) {
                newSelectedIds.add(wordSpan.getAttribute('data-word-id'))
            }
        })

        if (newSelectedIds.size > 0) {
            setSelectedWordIds(newSelectedIds)
            justSelectedRef.current = true

            // Calculate position for menu
            const rect = range.getBoundingClientRect()
            setContextMenu({
                x: rect.left + (rect.width / 2),
                y: rect.bottom + 10
            })

            selection.removeAllRanges()
        }
    }, [])

    const handleWordClick = (wordIdOrIndex, e) => {
        if (e) e.stopPropagation()

        const index = typeof wordIdOrIndex === 'string'
            ? words.findIndex(w => w.id === wordIdOrIndex)
            : wordIdOrIndex
        const currentWord = index >= 0 ? words[index] : null
        if (!currentWord) return

        // 1. If masked -> Unmask and STOP (Do not open Mutashabihah modal or select)
        if (currentWord.isMasked) {
            setWords(prev => {
                if (!prev[index]?.isMasked) return prev
                const newWords = [...prev]
                newWords[index] = { ...newWords[index], isMasked: false }
                return newWords
            })
            setRevealedCount(curr => curr + 1)
            if (selectedWordIds.size > 0) setSelectedWordIds(new Set())
            setMobileAnchor(null)
            return
        }

        // 2. If revealed -> Interaction Logic (left-click selects/annotates even on Mutashabihah words;
        //    on PC use right-click to open Mutashabihah viewer; on mobile use "عرض المتشابهة" in the menu)
        const wordId = currentWord.id

        // Find all annotations for this word
        const wordAnns = Object.values(annotations).filter(ann =>
            (ann.wordIds && ann.wordIds.includes(wordId)) || ann.id === wordId
        )

        // 1st click: mark anchor word only and wait for user to finish selecting the range
        if (!mobileAnchor && !selectedWordIds.has(wordId)) {
            setMobileAnchor(wordId)
            setSelectedWordIds(new Set([wordId]))
            setContextMenu(null)
            justSelectedRef.current = true
            return
        }

        if (mobileAnchor === wordId) {
            // 2nd click on the same single word: show existing notes or open menu for this 1 word
            if (wordAnns.length > 0 && selectedWordIds.has(wordId) && selectedWordIds.size === 1) {
                if (isMobile) setMobileViewer(wordAnns)
                else setTooltip({ x: e.clientX, y: e.clientY, wordId, allAnnotations: wordAnns })

                setMobileAnchor(null)
                setSelectedWordIds(new Set())
                return
            }
            setMobileAnchor(null)
            const rect = e?.target?.getBoundingClientRect() || { left: 0, bottom: 0, width: 0 }
            setContextMenu({ x: rect.left + rect.width / 2, y: rect.bottom + 10 })
            justSelectedRef.current = true
            return
        }

        // Range Selection
        const anchorIdx = words.findIndex(w => w.id === mobileAnchor)
        const currentIdx = index

        if (anchorIdx === -1) {
            setMobileAnchor(null)
            setSelectedWordIds(new Set())
            setTooltip(null)
            return
        }

        const start = Math.min(anchorIdx, currentIdx)
        const end = Math.max(anchorIdx, currentIdx)

        const rangeIds = new Set()
        for (let i = start; i <= end; i++) {
            if (words[i]) rangeIds.add(words[i].id)
        }
        setSelectedWordIds(rangeIds)
        setMobileAnchor(null)
        justSelectedRef.current = true

        // Context Menu Position (use current element)
        const rect = e?.target?.getBoundingClientRect() || { left: 0, bottom: 0, width: 0 }
        setContextMenu({ x: rect.left + rect.width / 2, y: rect.bottom + 10 })
    }

    const handleWordHover = (wordId, e, wordAnns) => {
        if (isMobile || selectedWordIds.size > 0 || !wordAnns) return
        const textAnns = wordAnns.filter(a => a.reflection || a.notes)
        if (textAnns.length === 0) return

        if (tooltipHideTimerRef.current) {
            clearTimeout(tooltipHideTimerRef.current)
            tooltipHideTimerRef.current = null
        }

        const signature = textAnns.map(a => a.id).sort().join('|')
        setTooltip(prev => {
            if (prev && prev.signature === signature) return prev
            const rect = e.currentTarget?.getBoundingClientRect?.()
            return {
                x: rect ? rect.left + rect.width / 2 : e.clientX,
                y: rect ? rect.top + rect.height / 2 : e.clientY,
                anchorY: rect ? rect.top + rect.height / 2 : e.clientY,
                wordId,
                signature,
                allAnnotations: textAnns
            }
        })
    }

    const handleMouseLeave = () => {
        if (isMobile) return
        setMutashabihahHint(null)
        if (tooltipHideTimerRef.current) clearTimeout(tooltipHideTimerRef.current)
        tooltipHideTimerRef.current = setTimeout(() => {
            setTooltip(null)
            tooltipHideTimerRef.current = null
        }, 180)
    }

    const handleWordContextMenu = (e, mutashabihahInfo, ayahKey) => {
        if (!mutashabihahInfo) return
        e.preventDefault()
        e.stopPropagation()
        setMutashabihahHint(null)
        setTooltip(null)
        setContextMenu(null)
        setActiveMutashabihah({
            phraseId: mutashabihahInfo.phraseId,
            currentAyahKey: ayahKey
        })
    }

    const getSelectedMutashabihah = () => {
        for (const id of selectedWordIds) {
            const parts = String(id).split('_')
            if (parts.length < 3) continue
            const sId = parseInt(parts[0], 10)
            const aNum = parseInt(parts[1], 10)
            const wIdx = parseInt(parts[2], 10)
            const info = getMutashabihahPhrase(sId, aNum, wIdx)
            if (info) {
                return { phraseId: info.phraseId, currentAyahKey: `${sId}:${aNum}` }
            }
        }
        return null
    }

    const handleWordTouchStart = (wordAnns) => {
        if (!isMobile || !wordAnns || wordAnns.length === 0) return
        const hasText = wordAnns.some(a => a.reflection || a.notes)
        if (!hasText) return
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
        longPressTimerRef.current = setTimeout(() => {
            isLongPressRef.current = true
            setMobileToast({ annotations: wordAnns })
            if (navigator.vibrate) navigator.vibrate(40)
        }, 420)
    }

    const clearWordTouchTimer = () => {
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current)
            longPressTimerRef.current = null
        }
    }

    // Helper to get text for an ID or range
    const getAnnotationText = (ann) => {
        const ids = ann.wordIds || [ann.id]
        if (!ids || ids.length === 0) return ''
        return ids.map(id => {
            const w = words.find(word => word.id === id)
            return w ? w.text : ''
        }).join(' ')
    }

    // Helper for range annotations (Deduplicated)
    const getRangeAnnotations = () => {
        const selectedIds = Array.from(selectedWordIds)
        const rangeAnns = new Set()
        Object.values(annotations).forEach(ann => {
            if (ann.wordIds) {
                if (ann.wordIds.some(id => selectedIds.includes(id))) rangeAnns.add(ann)
            } else if (selectedIds.includes(ann.id)) {
                rangeAnns.add(ann)
            }
        })
        return Array.from(rangeAnns).map(ann => ({ ...ann, wordText: getAnnotationText(ann) }))
    }

    // Determine active annotation for context menu (Strict Match)
    const activeAnnotation = (() => {
        if (selectedWordIds.size === 0) return null
        const ids = Array.from(selectedWordIds).sort()
        const foundAnn = Object.values(annotations).find(ann => {
            if (!ann.wordIds) return ids.length === 1 && ann.id === ids[0]
            const annWordIdsSorted = [...ann.wordIds].sort()
            return annWordIdsSorted.length === ids.length &&
                annWordIdsSorted.every((val, index) => val === ids[index])
        })
        return foundAnn || null
    })()

    const handleMenuAction = async (action) => {
        const selectedIds = Array.from(selectedWordIds)
        if (selectedIds.length === 0) return

        if (action === 'view-mutashabihah') {
            const m = getSelectedMutashabihah()
            if (m) {
                setActiveMutashabihah(m)
                setContextMenu(null)
                setSelectedWordIds(new Set())
            }
            return
        }

        if (action === 'view-reflections') {
            const list = getRangeAnnotations().filter(ann => ann.reflection)
            if (list.length > 0) {
                setMobileViewer(list)
                setContextMenu(null)
            }
            return
        }

        if (action === 'view-notes') {
            const list = getRangeAnnotations().filter(ann => ann.notes)
            if (list.length > 0) {
                setMobileViewer(list)
                setContextMenu(null)
            }
            return
        }

        if (action.startsWith('difficulty-')) {
            const level = action.replace('difficulty-', '')

            if (level === 'none') {
                const matchingAnns = Object.values(annotations).filter(ann =>
                    ann.difficulty && selectedIds.some(wordId =>
                        (ann.wordIds && ann.wordIds.includes(wordId)) || ann.id === wordId
                    )
                )
                const updates = { ...annotations }
                for (const ann of matchingAnns) {
                    const hasOtherContent = Boolean(ann.reflection || ann.notes)
                    if (hasOtherContent) {
                        const updatedAnn = { ...ann, updatedAt: Date.now() }
                        delete updatedAnn.difficulty
                        delete updatedAnn.difficultyColor
                        updates[ann.id] = updatedAnn
                        await annotationService.saveAnnotation(updatedAnn)
                    } else {
                        try {
                            await annotationService.deleteAnnotation(ann.id)
                            delete updates[ann.id]
                        } catch (e) {
                            console.error('Delete difficulty annotation failed', e)
                        }
                    }
                }
                setAnnotations(updates)
                setSelectedWordIds(new Set())
                setContextMenu(null)
                return
            }

            const difficultyColor = level === 'high' ? 'red' : 'orange'

            if (activeAnnotation) {
                const updatedAnn = { ...activeAnnotation, difficulty: level, difficultyColor }
                setAnnotations(prev => ({ ...prev, [updatedAnn.id]: updatedAnn }))
                await annotationService.saveAnnotation(updatedAnn)
            } else {
                const newAnnId = `ann_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
                const newAnn = {
                    id: newAnnId,
                    pageId: page.id,
                    surah: page.surahId || page.surahNumber,
                    wordIds: selectedIds,
                    difficulty: level,
                    difficultyColor,
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                }
                setAnnotations(prev => ({ ...prev, [newAnn.id]: newAnn }))
                await annotationService.saveAnnotation(newAnn)
            }
            setSelectedWordIds(new Set())
            setContextMenu(null)
        } else if (action === 'clear') {
            const annotationsToDelete = new Set()
            selectedIds.forEach(wordId => {
                Object.values(annotations).forEach(ann => {
                    if ((ann.wordIds && ann.wordIds.includes(wordId)) || ann.id === wordId) {
                        annotationsToDelete.add(ann)
                    }
                })
            })

            const updates = { ...annotations }
            for (const ann of annotationsToDelete) {
                try {
                    await annotationService.deleteAnnotation(ann.id)
                    delete updates[ann.id]
                } catch (e) {
                    console.error('Delete failed', e)
                }
            }
            setAnnotations(updates)
            setSelectedWordIds(new Set())
            setContextMenu(null)
        } else if (action.startsWith('add-') || action.startsWith('edit-')) {
            const type = action.includes('reflection') ? 'reflection' : 'notes'
            const isEdit = action.startsWith('edit-')

            let targetId = null
            let initialValue = ''
            if (isEdit && activeAnnotation) {
                targetId = activeAnnotation.id
                initialValue = activeAnnotation[type] || ''
            }

            setInputModal({
                show: true,
                type,
                initialValue,
                targetId,
                isEdit,
                capturedWordIds: selectedIds
            })
            setContextMenu(null)
        } else if (action === 'reflection' || action === 'notes') {
            let targetId = null
            if (activeAnnotation) {
                targetId = activeAnnotation.id
            } else if (selectedIds.length === 1) {
                const existingSingleAnn = Object.values(annotations).find(ann => ann.id === selectedIds[0] && !ann.wordIds)
                if (existingSingleAnn) targetId = existingSingleAnn.id
            }
            setInputModal({
                show: true,
                type: action,
                initialValue: '',
                targetId,
                isEdit: false,
                capturedWordIds: selectedIds
            })
            setContextMenu(null)
        }
    }

    const handleInputSave = async (text) => {
        const { type, targetId, isEdit, capturedWordIds } = inputModal
        const wordIdsToUse = (capturedWordIds && capturedWordIds.length > 0)
            ? capturedWordIds
            : Array.from(selectedWordIds)

        if (!type || (wordIdsToUse.length === 0 && !targetId)) {
            setInputModal({ show: false, type: null, initialValue: '' })
            return
        }

        let targetAnn = null
        if (targetId) targetAnn = annotations[targetId]

        const annId = targetId || `ann_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
        const newAnn = {
            ...(targetAnn || {}),
            id: annId,
            pageId: page.id,
            surah: page.surahId || page.surahNumber,
            wordIds: targetAnn ? targetAnn.wordIds : wordIdsToUse,
            [type]: isEdit
                ? text
                : ((targetAnn && targetAnn[type]) ? targetAnn[type] + '\n\n' + text : text),
            updatedAt: Date.now()
        }
        if (!targetAnn) newAnn.createdAt = Date.now()

        setAnnotations(prev => ({ ...prev, [annId]: newAnn }))
        setSelectedWordIds(new Set())
        setInputModal({ show: false, type: null, initialValue: '' })
        await annotationService.saveAnnotation(newAnn)
    }



    const handleAyahReveal = (ayahNumber, targetPageNumber = null, targetSurahId = null) => {
        if (status !== 'playing') return
        const matchWord = (w) => {
            if (!w.isMasked || w.ayahNumber !== ayahNumber) return false
            const samePage = !targetPageNumber || !w.pageNumber || w.pageNumber === targetPageNumber
            if (!samePage) return false
            if (!targetSurahId) return true
            const wSurah = parseInt(String(w.id).split('_')[0], 10)
            return wSurah === targetSurahId
        }
        const matchedWords = words.filter(matchWord)
        if (matchedWords.length === 0) return

        // Staggered RTL calligraphic ink-sweep reveal cadence (adaptive for long ayahs)
        const stepMs = Math.min(88, Math.max(38, Math.round(960 / matchedWords.length)))
        const sweepMs = 340
        const newDelays = {}
        matchedWords.forEach((w, idx) => {
            newDelays[w.id] = idx * stepMs
        })

        setRevealingDelays(prev => ({ ...prev, ...newDelays }))
        setWords(prev => prev.map(w => (matchWord(w) ? { ...w, isMasked: false } : w)))
        setRevealedCount(curr => curr + matchedWords.length)

        // Clean up temporary reveal classes after the final word finishes its ink sweep
        const totalMs = (matchedWords.length - 1) * stepMs + sweepMs + 120
        const idsToClear = new Set(matchedWords.map(w => w.id))
        if (revealCleanupTimerRef.current) clearTimeout(revealCleanupTimerRef.current)
        revealCleanupTimerRef.current = setTimeout(() => {
            setRevealingDelays(prev => {
                const next = { ...prev }
                idsToClear.forEach(id => { delete next[id] })
                return next
            })
        }, totalMs)
    }

    const handleFinish = () => {
        setStatus('rating')
    }

    const handleNavigationAttempt = (action) => {
        // If 90 seconds have passed, force rating
        if (selectedRating === null && status !== 'rating' && (Date.now() - pageLoadTime) > 90 * 1000) {
            setPendingNavigation(() => action)
            setShowForcedRating(true)
            return false // block
        }

        if (typeof action === 'function') {
            action()
        }
        return true // allow
    }

    const resolveForcedRating = (rating) => {
        if (rating !== 'skip') {
            handleRating(rating)
        }
        setShowForcedRating(false)

        // Execute pending action
        if (typeof pendingNavigation === 'function') {
            pendingNavigation()
        } else if (pendingNavigation === 'next') {
            engineRef.current?.goToNext()
        } else if (pendingNavigation === 'prev') {
            engineRef.current?.goToPrev()
        } else if (typeof pendingNavigation === 'string' && pendingNavigation.startsWith('jump_')) {
            const pageId = pendingNavigation.replace('jump_', '')
            const pages = getPagesSafe()
            const idx = pages.findIndex(p => p.id === pageId)
            if (idx !== -1) engineRef.current?.jumpTo(idx)
        }

        setPendingNavigation(null)
    }

    const hasMemorizedContent = (pageObj) => {
        if (!pageObj) return false
        if (pageObj.chunks) {
            return pageObj.chunks.some(c => c.isMemorized)
        }
        return StorageService.isPageMemorized(pageObj.id)
    }

    const handleRating = (rating) => {
        setSelectedRating(rating)
        if (voice.lastReport || voice.suggestion) {
            calibrateVoiceWeights({ suggestion: voice.suggestion, report: voice.lastReport, userGrade: rating })
        }
        if (page) {
            recordRatingHistory({
                pageId: page.id,
                surahName: page.surahName,
                pageNumber: page.pageNumber,
                rating,
            })
            let msg = ''
            if (rating >= 4) msg = 'ممتاز! استمر هكذا'
            else if (rating === 3) msg = 'جيد، تحتاج للمزيد من التركيز'
            else msg = 'لا بأس، ستتحسن مع التكرار'

            showToast(msg, rating >= 3 ? 'success' : 'warning')

            const pagesToRate = [page]
            if (mode === 'twopage') {
                const currentPair = pagePairs.find(p => p.right?.id === page.id || p.left?.id === page.id)
                if (currentPair) {
                    const sibling = currentPair.right?.id === page.id ? currentPair.left : currentPair.right
                    if (sibling && hasMemorizedContent(sibling)) {
                        pagesToRate.push(sibling)
                    }
                }
            }

            setTimeout(() => {
                pagesToRate.forEach(p => {
                    const chunksToRate = p.chunks
                        ? p.chunks.filter(c => c.isMemorized)
                        : [p]
                    chunksToRate.forEach(chunk => {
                        SRSService.saveSRS(chunk.id, rating).catch(e => console.error('SRS Save failed', e))
                    })
                })
            }, 0)
        }
    }

    const handleNextPage = () => {
        loadSmartPage()
    }

    const formatTime = (seconds) => {
        const m = Math.floor(seconds / 60)
        const s = seconds % 60
        return `${m}:${s < 10 ? '0' : ''}${s}`
    }

    const handleEmptyClick = (e) => {
        if (justSelectedRef.current) {
            justSelectedRef.current = false
            return
        }
        if (!e.target.closest('.visible-word') && !e.target.closest('.masked-word')) {
            setSelectedWordIds(new Set());
            setContextMenu(null);
            setMobileAnchor(null);
            setTooltip(null);
        }
    }




    const getRatingButtonClass = (rating, baseClass) => {
        if (selectedRating === rating) return `${baseClass} btn-selected-glow`
        if (selectedRating !== null) return `${baseClass} opacity-50` // Dim others
        return baseClass
    }

    const getTransition = () => {
        if (skipTransition.current) return 'none'
        return 'transform 0.15s cubic-bezier(0.25, 0.46, 0.45, 0.94)'
    }

    const renderMaskedCard = (pageData, isInteractive) => {
        // Determine chunks for composite pages
        const chunks = pageData.chunks || [{ ...pageData, isMemorized: true }]
        const hasMultipleChunks = chunks.length > 1
        const isTwoPage = mode === 'twopage'

        const currentPair = isTwoPage && page ? pagePairs.find(p => p.right?.id === page.id || p.left?.id === page.id) : null
        const isPartOfActivePair = currentPair && (pageData.id === currentPair.right?.id || pageData.id === currentPair.left?.id)

        // If interactive (current page), use state words for memorized chunks (with safe fallback if mode just switched).
        // If preview (next/prev), generate fresh words.
        const matchesPage = (w) => {
            if (w.pageNumber && pageData.pageNumber && w.pageNumber !== pageData.pageNumber) return false
            const wSurah = parseInt(w.id.split('_')[0])
            return chunks.some(c => c.isMemorized && c.surahId === wSurah && c.ayahs.some(a => a.number === w.ayahNumber))
        }
        const useInteractiveWords = isInteractive && (isTwoPage ? isPartOfActivePair : String(pageData.id) === String(page?.id))
        const displayWords = useInteractiveWords && words.some(matchesPage) ? words : generateWordsForPage(pageData)

        const pageTheme = isTwoPage ? (THEMES_DATA.find(t =>
            t.verses.some(v => v.surah === pageData.surahId && v.ayah === pageData.firstAyahId)
        )?.title || pageData.topic) : null

        const dayClass = pageThemeMode === 'day' ? 'mushaf-day-mode' : ''
        const pSeed = Number(pageData.pageNumber) || 1
        const paperStyle = pageThemeMode === 'day' ? {
            '--paper-x': `${(pSeed * 73 + (pSeed * pSeed * 11)) % 256}px`,
            '--paper-y': `${(pSeed * 137 + (pSeed * pSeed * 19)) % 256}px`,
            '--paper-radial-x': `${32 + ((pSeed * 29) % 36)}%`,
            '--paper-radial-y': `${28 + ((pSeed * 41) % 38)}%`
        } : undefined
        return (
            <div
                className={isTwoPage ? `two-page-card text-center ${dayClass}` : `card bg-dark border-secondary shadow-lg mb-4 smart-review-card-width text-center ${dayClass}`}
                data-font={selectedFont}
                style={paperStyle}
            >
                {/* Header for Book spread mode or preview card mode */}
                {isTwoPage ? (
                    <div className="card-header bg-transparent border-gold d-flex justify-content-center align-items-center py-2">
                        <div className="two-page-spread-meta">
                            <span>{pageData.isComposite ? pageData.surahName : `سورة ${pageData.surahName}`}</span>
                            <span className="two-page-spread-meta__sep">•</span>
                            <span className="two-page-spread-meta__page">صفحة {toArabicIndic(pageData.pageNumber)}</span>
                        </div>
                    </div>
                ) : !isInteractive ? (
                    <div className="card-header bg-transparent border-0 text-muted small p-1">
                        {toArabicIndic(pageData.pageNumber)}
                    </div>
                ) : null}

                {/* Wrap layout content in a scrollable card-body for twopage mode */}
                <div className={isTwoPage ? "card-body p-2 p-md-3 flex-grow-1" : ""}>
                    {hasMultipleChunks && hasPrecomputedMushafLayout(pageData.pageNumber) ? (() => {
                        const pageWords = isInteractive
                            ? words
                            : (pageData.words || words.filter(w => !w.pageNumber || w.pageNumber === pageData.pageNumber))
                        const allEntries = []
                        for (const chunk of chunks) {
                            if (chunk.isMemorized) {
                                pageWords.forEach((word, idx) => {
                                    const wSurahId = parseInt(word.id.split('_')[0])
                                    const belongs = wSurahId === chunk.surahId && chunk.ayahs.some(a => a.number === word.ayahNumber)
                                    if (!belongs) return
                                    const isSelected = selectedWordIds.has(word.id)
                                    const wordAnns = isInteractive ? (annotationsByWordId.get(word.id) || []) : []
                                    const isAnchor = isInteractive && mobileAnchor === word.id
                                    const hasDifficultyHigh = wordAnns.some(a => a.difficulty === 'high')
                                    const hasDifficultyMedium = wordAnns.some(a => a.difficulty === 'medium')
                                    const hasReflection = wordAnns.some(a => a.reflection)
                                    const hasNote = wordAnns.some(a => a.notes)
                                    const mutashabihahInfo = mutashabihahByWordId.get(word.id) || null
                                    const hasMutashabihah = !word.isMasked && !!mutashabihahInfo
                                    const voiceKey = voice.wordIdToKey.get(word.id) || null
                                    const voiceMark = voiceKey ? voice.marksByKey?.[voiceKey] : null
                                    const voiceClasses = [
                                        voiceKey && voice.currentKey === voiceKey ? 'interactive-word--voice-current' : '',
                                        voiceMark?.state === 'confirmed' ? 'interactive-word--voice-confirmed' : '',
                                        voiceMark?.state === 'suspected' ? 'interactive-word--voice-suspected' : '',
                                        voiceMark?.errorClass ? `interactive-word--voice-class-${voiceMark.errorClass}` : '',
                                        word.isMasked && nextWaitingWordId === word.id ? 'masked-word--voice-waiting' : '',
                                        word.isMasked && showMaskedAnnotationBorders && hasNote ? 'masked-word--hint-note' : '',
                                        word.isMasked && showMaskedAnnotationBorders && hasReflection ? 'masked-word--hint-reflection' : '',
                                        word.isMasked && showMaskedAnnotationBorders && hasDifficultyMedium ? 'masked-word--hint-medium' : '',
                                        word.isMasked && showMaskedAnnotationBorders && hasDifficultyHigh ? 'masked-word--hint-high' : '',
                                    ].filter(Boolean).join(' ')

                                    allEntries.push({
                                        text: word.isMasked ? '' : word.text,
                                        isMasked: word.isMasked,
                                        weight: wordWeightsById.get(word.id) ?? measureArabicVisualWidth(word.text, word.isEndOfAyah),
                                        renderNode: (kCount = 0) => {
                                            const displayWordText = getCachedKashidaText(word.id, word.text, kCount)
                                            return (
                                                <Fragment key={word.id}>
                                                    <span
                                                        style={revealingDelays[word.id] !== undefined ? { position: 'relative', '--ink-delay': `${revealingDelays[word.id]}ms` } : { position: 'relative' }}
                                                        className={`masked-word-item ${revealingDelays[word.id] !== undefined ? 'masked-word-item--ink-revealing' : ''}`}
                                                        data-word-index={idx}
                                                    >
                                                        {word.isMasked ? (
                                                            <span
                                                                id={`masked-review-word-${word.id}`}
                                                                className={`masked-word ${voiceClasses}`}
                                                                onClick={(e) => isInteractive ? handleWordClick(word.id, e) : null}
                                                            >
                                                                {displayWordText}
                                                            </span>
                                                        ) : (
                                                            <span
                                                                id={`masked-review-word-${word.id}`}
                                                                className={`visible-word ${isSelected ? 'word-selected' : ''} ${isAnchor ? 'word-anchor' : ''} ${hasDifficultyHigh ? 'word-difficulty-high' : ''} ${hasDifficultyMedium ? 'word-difficulty-medium' : ''} ${hasReflection ? 'word-has-reflection' : ''} ${hasNote ? 'word-has-note' : ''} ${hasMutashabihah ? 'word-has-mutashabihah' : ''} ${revealingDelays[word.id] !== undefined ? 'word-ink-reveal' : ''} ${voiceClasses}`}
                                                                style={revealingDelays[word.id] !== undefined ? { '--ink-delay': `${revealingDelays[word.id]}ms` } : undefined}
                                                                data-word-id={word.id}
                                                                data-word-index={idx}
                                                                onClick={(e) => {
                                                                    if (isLongPressRef.current) {
                                                                        isLongPressRef.current = false
                                                                        return
                                                                    }
                                                                    if (isInteractive) handleWordClick(word.id, e)
                                                                }}
                                                                onMouseEnter={(e) => {
                                                                    if (wordAnns.length > 0) handleWordHover(word.id, e, wordAnns)
                                                                    if (!isMobile && hasMutashabihah) {
                                                                        const r = e.currentTarget.getBoundingClientRect()
                                                                        setMutashabihahHint({ top: r.top, centerX: r.left + r.width / 2 })
                                                                    }
                                                                }}
                                                                onContextMenu={(e) => {
                                                                    if (hasMutashabihah) {
                                                                        e.preventDefault()
                                                                        e.stopPropagation()
                                                                        handleWordContextMenu(e, mutashabihahInfo, `${wSurahId}:${word.ayahNumber}`)
                                                                    }
                                                                }}
                                                                onMouseLeave={handleMouseLeave}
                                                                onTouchStart={() => handleWordTouchStart(wordAnns)}
                                                                onTouchEnd={clearWordTouchTimer}
                                                                onTouchMove={clearWordTouchTimer}
                                                                onTouchCancel={clearWordTouchTimer}
                                                            >
                                                                {displayWordText}
                                                            </span>
                                                        )}
                                                    </span>
                                                    {word.isEndOfAyah && (
                                                        <AyahSeparator
                                                            key={`ayah-${word.ayahNumber}`}
                                                            number={word.ayahNumber}
                                                            style={{ cursor: isInteractive ? 'pointer' : 'default' }}
                                                            onClick={() => isInteractive ? handleAyahReveal(word.ayahNumber, pageData.pageNumber, chunk.surahId) : null}
                                                        />
                                                    )}
                                                </Fragment>
                                            )
                                        },
                                    })
                                })
                            } else {
                                const sortedAyahs = [...(chunk.ayahs || [])].sort((a, b) => a.number - b.number)
                                for (const ayah of sortedAyahs) {
                                    const rawWords = String(ayah.text || '').trim().split(/\s+/).filter(Boolean)
                                    rawWords.forEach((wText, wIdx) => {
                                        const isEnd = wIdx === rawWords.length - 1
                                        const uId = `blur_${chunk.surahId}_${ayah.number}_${wIdx}`
                                        allEntries.push({
                                            text: wText,
                                            isMasked: false,
                                            weight: measureArabicVisualWidth(wText, isEnd),
                                            renderNode: (kCount = 0) => {
                                                const displayWordText = getCachedKashidaText(uId, wText, kCount)
                                                return (
                                                    <span key={uId} style={{ display: 'inline', filter: 'blur(4px)', opacity: 0.45, pointerEvents: 'none', userSelect: 'none' }}>
                                                        <span>{displayWordText}</span>
                                                        {isEnd && <AyahSeparator number={ayah.number} className="mx-2" />}
                                                        {' '}
                                                    </span>
                                                )
                                            },
                                        })
                                    })
                                }
                            }
                        }

                        const indexedEntries = allEntries.map((u, gIdx) => ({ ...u, globalIdx: gIdx }))
                        const { lines: mushafLines, kashidaByItemIndex, fontScale, slots } = getPrecomputedMushafLayout(
                            indexedEntries,
                            pageData.pageNumber,
                            (u) => u.weight,
                            selectedFont
                        )
                        return (
                            <div className={isTwoPage ? '' : 'card-body p-3 p-md-4'}>
                                <div className="quran-text" style={{ fontSize: mode === 'twopage' ? undefined : '1.4rem', lineHeight: '2.5', fontFamily: selectedFont }}>
                                    <MushafScaledFrame fontScale={fontScale}>
                                        {Array.isArray(slots) ? slots.map((slot, lIdx) => {
                                            if (slot.kind === 'surah') {
                                                return (
                                                    <div key={lIdx} className="mushaf-line mushaf-line--special">
                                                        <SurahDivider surahName={slot.surahName} />
                                                        {slot.withBismillah && <Bismillah />}
                                                    </div>
                                                )
                                            }
                                            if (slot.kind === 'bismillah') {
                                                return (
                                                    <div key={lIdx} className="mushaf-line mushaf-line--special">
                                                        <Bismillah />
                                                    </div>
                                                )
                                            }
                                            if (slot.kind === 'empty') {
                                                return <div key={lIdx} className="mushaf-line" aria-hidden="true" />
                                            }
                                            const lineItems = mushafLines[lIdx] || []
                                            const nextTextSlot = slots.slice(lIdx + 1).find((sl) => sl.kind === 'text')
                                            const isShortChunkEnd = (!nextTextSlot || nextTextSlot.chunkIdx !== slot.chunkIdx) && lineItems.length > 0 && lineItems.length < 6
                                            return (
                                                <div key={lIdx} className={`mushaf-line ${isShortChunkEnd ? 'mushaf-line--last' : ''}`}>
                                                    {lineItems.map((u) => u.renderNode(kashidaByItemIndex[u.globalIdx] || 0))}
                                                </div>
                                            )
                                        }) : mushafLines.map((lineItems, lIdx) => (
                                            <div key={lIdx} className="mushaf-line">
                                                {lineItems.map((u) => u.renderNode(kashidaByItemIndex[u.globalIdx] || 0))}
                                            </div>
                                        ))}
                                    </MushafScaledFrame>
                                </div>
                            </div>
                        )
                    })() : chunks.map((chunk, chunkIdx) => {
                        const isSurahStart = chunk.ayahs && chunk.ayahs.some(a => a.number === 1)
                        const showBismillah = isSurahStart && chunk.surahId !== 9 && chunk.surahId !== 1
                        const showDivider = isSurahStart || (chunkIdx > 0 && hasMultipleChunks)

                        if (chunk.isMemorized) {
                            // Memorized chunk — render masked words
                            return (
                                <div key={chunk.id}>
                                    {showDivider && (
                                        <SurahDivider surahName={chunk.surahName} className="mx-3" />
                                    )}
                                    <div
                                        className={isTwoPage ? "p-2 text-center" : "card-body p-4 text-center"}
                                        style={{ direction: 'rtl' }}
                                        onMouseUp={isInteractive ? handleTextSelection : null}
                                        onKeyUp={isInteractive ? handleTextSelection : null}
                                    >
                                        {showBismillah && pageData.pageNumber !== 2 && <Bismillah />}
                                        {(() => {
                                            const chunkWordEntries = []
                                            displayWords.forEach((word, idx) => {
                                                const parts = word.id.split('_')
                                                const wSurahId = parseInt(parts[0])
                                                const belongsToChunk = wSurahId === chunk.surahId && chunk.ayahs.some(a => a.number === word.ayahNumber)
                                                if (!belongsToChunk) return

                                                const isSelected = selectedWordIds.has(word.id)
                                                const wordAnns = isInteractive ? (annotationsByWordId.get(word.id) || []) : []

                                                const isAnchor = isInteractive && mobileAnchor === word.id
                                                const hasDifficultyHigh = wordAnns.some(a => a.difficulty === 'high')
                                                const hasDifficultyMedium = wordAnns.some(a => a.difficulty === 'medium')
                                                const hasReflection = wordAnns.some(a => a.reflection)
                                                const hasNote = wordAnns.some(a => a.notes)

                                                const mutashabihahInfo = mutashabihahByWordId.get(word.id) || null
                                                const hasMutashabihah = !word.isMasked && !!mutashabihahInfo

                                                const voiceKey = voice.wordIdToKey.get(word.id) || null
                                                const voiceMark = voiceKey ? voice.marksByKey?.[voiceKey] : null
                                                const voiceClasses = [
                                                    voiceKey && voice.currentKey === voiceKey ? 'interactive-word--voice-current' : '',
                                                    voiceMark?.state === 'confirmed' ? 'interactive-word--voice-confirmed' : '',
                                                    voiceMark?.state === 'suspected' ? 'interactive-word--voice-suspected' : '',
                                                    voiceMark?.errorClass ? `interactive-word--voice-class-${voiceMark.errorClass}` : '',
                                                    word.isMasked && nextWaitingWordId === word.id ? 'masked-word--voice-waiting' : '',
                                                    word.isMasked && showMaskedAnnotationBorders && hasNote ? 'masked-word--hint-note' : '',
                                                    word.isMasked && showMaskedAnnotationBorders && hasReflection ? 'masked-word--hint-reflection' : '',
                                                    word.isMasked && showMaskedAnnotationBorders && hasDifficultyMedium ? 'masked-word--hint-medium' : '',
                                                    word.isMasked && showMaskedAnnotationBorders && hasDifficultyHigh ? 'masked-word--hint-high' : '',
                                                ].filter(Boolean).join(' ')

                                                chunkWordEntries.push({
                                                    text: word.isMasked ? '' : word.text,
                                                    isMasked: word.isMasked,
                                                    weight: wordWeightsById.get(word.id) ?? measureArabicVisualWidth(word.text, word.isEndOfAyah),
                                                    renderNode: (kCount = 0) => {
                                                        const displayWordText = getCachedKashidaText(word.id, word.text, kCount)
                                                        return (
                                                            <Fragment key={word.id}>
                                                                <span
                                                                    style={revealingDelays[word.id] !== undefined ? { position: 'relative', '--ink-delay': `${revealingDelays[word.id]}ms` } : { position: 'relative' }}
                                                                    className={`masked-word-item ${revealingDelays[word.id] !== undefined ? 'masked-word-item--ink-revealing' : ''}`}
                                                                    data-word-index={idx}
                                                                >
                                                                    {word.isMasked ? (
                                                                        <span
                                                                            key={word.id}
                                                                            id={`masked-review-word-${word.id}`}
                                                                            className={`masked-word ${voiceClasses}`}
                                                                            onClick={(e) => isInteractive ? handleWordClick(word.id, e) : null}
                                                                        >
                                                                            {displayWordText}
                                                                        </span>
                                                                    ) : (
                                                                        <span
                                                                            key={word.id}
                                                                            id={`masked-review-word-${word.id}`}
                                                                            className={`visible-word ${isSelected ? 'word-selected' : ''} ${isAnchor ? 'word-anchor' : ''} ${hasDifficultyHigh ? 'word-difficulty-high' : ''} ${hasDifficultyMedium ? 'word-difficulty-medium' : ''} ${hasReflection ? 'word-has-reflection' : ''} ${hasNote ? 'word-has-note' : ''} ${hasMutashabihah ? 'word-has-mutashabihah' : ''} ${revealingDelays[word.id] !== undefined ? 'word-ink-reveal' : ''} ${voiceClasses}`}
                                                                            style={revealingDelays[word.id] !== undefined ? { '--ink-delay': `${revealingDelays[word.id]}ms` } : undefined}
                                                                            data-word-id={word.id}
                                                                            data-word-index={idx}
                                                                            onClick={(e) => {
                                                                                if (isLongPressRef.current) {
                                                                                    isLongPressRef.current = false
                                                                                    return
                                                                                }
                                                                                if (isInteractive) handleWordClick(word.id, e)
                                                                            }}
                                                                            onMouseEnter={(e) => {
                                                                                if (wordAnns.length > 0) handleWordHover(word.id, e, wordAnns)
                                                                                if (!isMobile && hasMutashabihah) {
                                                                                    const r = e.currentTarget.getBoundingClientRect()
                                                                                    setMutashabihahHint({ top: r.top, centerX: r.left + r.width / 2 })
                                                                                }
                                                                            }}
                                                                            onContextMenu={(e) => {
                                                                                if (hasMutashabihah) {
                                                                                    e.preventDefault()
                                                                                    e.stopPropagation()
                                                                                    handleWordContextMenu(e, mutashabihahInfo, `${wSurahId}:${word.ayahNumber}`)
                                                                                }
                                                                            }}
                                                                            onMouseLeave={handleMouseLeave}
                                                                            onTouchStart={() => handleWordTouchStart(wordAnns)}
                                                                            onTouchEnd={clearWordTouchTimer}
                                                                            onTouchMove={clearWordTouchTimer}
                                                                            onTouchCancel={clearWordTouchTimer}
                                                                        >
                                                                            {displayWordText}
                                                                        </span>
                                                                    )}
                                                                </span>
                                                                {word.isEndOfAyah && (
                                                                    <AyahSeparator
                                                                        key={`ayah-${word.ayahNumber}`}
                                                                        number={word.ayahNumber}
                                                                        style={{ cursor: isInteractive ? 'pointer' : 'default' }}
                                                                        onClick={() => isInteractive ? handleAyahReveal(word.ayahNumber, pageData.pageNumber, chunk.surahId) : null}
                                                                    />
                                                                )}
                                                            </Fragment>
                                                        )
                                                    },
                                                })
                                            })

                                            const openingLayout = !pageData.isComposite && chunks.length <= 1
                                                ? getOpeningMushafLayout(chunkWordEntries, pageData.pageNumber)
                                                : null
                                            const useStandardLines = isStandardMushafPage({
                                                pageNumber: pageData.pageNumber,
                                                isComposite: pageData.isComposite,
                                                chunks,
                                                wordCount: chunkWordEntries.length,
                                            })
                                            const indexedEntries = chunkWordEntries.map((u, gIdx) => ({ ...u, globalIdx: gIdx }))
                                            const { lines: mushafLines, kashidaByItemIndex, fontScale } = useStandardLines
                                                ? getPrecomputedMushafLayout(indexedEntries, pageData.pageNumber, (u) => u.weight, selectedFont)
                                                : { lines: null, kashidaByItemIndex: [], fontScale: 1 }

                                            return (
                                                <div className="quran-text" style={{ fontSize: mode === 'twopage' ? undefined : '1.4rem', lineHeight: '2.5', fontFamily: selectedFont }}>
                                                    {openingLayout ? (
                                                        <div className="mushaf-opening-frame">
                                                            {showBismillah && pageData.pageNumber === 2 && <Bismillah className="mb-1" />}
                                                            <MushafScaledFrame fontScale={1.0} virtualWidth={590}>
                                                                {openingLayout.lines.map((lineItems, lIdx) => (
                                                                    <div key={lIdx} className="mushaf-line mushaf-line--opening">
                                                                        {lineItems.map((u) => u.renderNode(0))}
                                                                    </div>
                                                                ))}
                                                            </MushafScaledFrame>
                                                        </div>
                                                    ) : useStandardLines ? (
                                                        <MushafScaledFrame fontScale={fontScale}>
                                                            {mushafLines.map((lineItems, lIdx) => {
                                                                const isShortEnd = lIdx === mushafLines.length - 1 && lineItems.length > 0 && lineItems.length < 6
                                                                return (
                                                                    <div key={lIdx} className={`mushaf-line ${isShortEnd ? 'mushaf-line--last' : ''}`}>
                                                                        {lineItems.map((u) => u.renderNode(kashidaByItemIndex[u.globalIdx] || 0))}
                                                                    </div>
                                                                )
                                                            })}
                                                        </MushafScaledFrame>
                                                    ) : chunkWordEntries.map((u) => u.renderNode(0))}
                                                </div>
                                            )
                                        })()}
                                    </div>
                                </div>
                            )
                        } else {
                            // Unmemorized chunk — render with blur
                            return (
                                <div key={chunk.id}>
                                    {showDivider && (
                                        <SurahDivider surahName={chunk.surahName} className="mx-3" />
                                    )}
                                    {showBismillah && <Bismillah className="mx-3 mt-2" />}
                                    <BlurredChunk ayahs={chunk.ayahs} className="mx-3 mb-3" />
                                </div>
                            )
                        }
                    })}
                </div>

                {isTwoPage && (
                    <div className="card-footer bg-transparent border-gold text-center py-1">
                        <small className="text-muted" style={{ fontSize: '0.7rem' }}>
                            صفحة {toArabicIndic(pageData.pageNumber)}
                        </small>
                    </div>
                )}

                {/* Rating Section - Only for Interactive Page, if not in twopage mode */}
                {
                    isInteractive && !isTwoPage && (
                        <RatingButtons
                            pageId={page.id}
                            currentRating={selectedRating}
                            onRate={(id, r) => handleRating(r)}
                        />
                    )
                }
            </div>
        )
    }

    // Calculate directional helper for bookmark
    let bookmarkDirection = null
    if (globalBookmark && allPages.length > 0 && page) {
        const bookmarkIndex = allPages.findIndex(p => p.id === globalBookmark)
        const currentIndex = allPages.findIndex(p => p.id === page.id)
        if (bookmarkIndex !== -1 && currentIndex !== -1 && bookmarkIndex !== currentIndex) {
            if (mode === 'twopage') {
                const currentPairIndex = Math.floor(currentIndex / 2)
                const bookmarkPairIndex = Math.floor(bookmarkIndex / 2)
                if (bookmarkPairIndex !== currentPairIndex) {
                    bookmarkDirection = bookmarkPairIndex > currentPairIndex ? 'left' : 'right'
                }
            } else {
                // MaskedReview uses horizontal by default. RTL: right=prev, left=next
                bookmarkDirection = bookmarkIndex > currentIndex ? 'left' : 'right'
            }
        }
    }

    const isAtStart = page && allPages.length > 0 && (
        mode === 'twopage'
            ? pagePairs.findIndex(p => p.right?.id === page.id || p.left?.id === page.id) === 0
            : allPages.findIndex(p => p.id === page.id) === 0
    )

    const isAtEnd = page && allPages.length > 0 && (
        mode === 'twopage'
            ? pagePairs.findIndex(p => p.right?.id === page.id || p.left?.id === page.id) === pagePairs.length - 1
            : allPages.findIndex(p => p.id === page.id) === allPages.length - 1
    )

    const showRotateOverlay = mode === 'twopage' && isMobile && isPortrait

    return (
        <>
            {showRotateOverlay && (
                <div className="rotate-overlay fade-in">
                    <i className="bi bi-phone-landscape rotate-overlay-icon"></i>
                    <h4 className="text-gold mb-2">يرجى تدوير الجهاز</h4>
                    <p className="text-muted small">هذا الوضع يتطلب عرضاً أفقياً لعرض الصفحتين بجانب بعضهما البعض.</p>
                </div>
            )}

            <div className={`masked-review-container container-fluid p-0 d-flex flex-column h-100 ${showRotateOverlay ? 'd-none' : ''}`}>
                {/* Header */}
                {/* Initial Loading Overlay to hide jumping */}
                {!initialLoadComplete && (
                    <div className="position-absolute top-0 start-0 w-100 h-100 bg-dark z-3 d-flex flex-column justify-content-center align-items-center" style={{ zIndex: 1050 }}>
                        <div className="spinner-border text-gold mb-3" role="status" style={{ width: '3rem', height: '3rem' }}></div>
                        <h5 className="text-gold fade-in">جاري تجهيز الصفحة...</h5>
                    </div>
                )}

                {/* Forced Rating Overlay */}
                {showForcedRating && (
                    <div className="position-absolute top-0 start-0 w-100 h-100 bg-dark bg-opacity-75 z-3 d-flex flex-column justify-content-center align-items-center fade-in" style={{ zIndex: 1060, backdropFilter: 'blur(5px)' }}>
                        <div className="card bg-dark border-warning shadow-lg text-center p-4" style={{ maxWidth: '90%', width: '400px' }}>
                            <h4 className="text-warning mb-3">لقد قرأت الصفحة!</h4>
                            <p className="text-light mb-4">لقد أمضيت وقتاً كافياً، نرجو تقييم مستوى حفظك قبل الانتقال لمساعدتنا في جدولة المراجعة.</p>
                            <RatingButtons
                                pageId={page?.id}
                                currentRating={null}
                                onRate={(id, r) => resolveForcedRating(r)}
                            />
                            <button className="btn btn-outline-secondary mt-4 w-100" onClick={() => resolveForcedRating('skip')}>
                                لا أريد أن أقيم الآن
                            </button>
                        </div>
                    </div>
                )}

                {/* Desktop Header (MD+) - Unified Single Compact Bar */}
                <div className="d-none d-md-flex justify-content-between align-items-center py-1 px-3 bg-dark sticky-top border-bottom border-secondary border-opacity-25" style={{ zIndex: 100, direction: 'rtl', minHeight: '46px' }}>
                    <div className="d-flex align-items-center gap-2">
                        <BackButton onClick={() => handleNavigationAttempt(onBack)} />
                    </div>

                    <div className="d-flex align-items-center gap-2 position-absolute start-50 translate-middle-x">
                        <div className="d-flex align-items-center justify-content-center gap-2">
                            {bookmarkDirection === 'right' && (
                                <i className="bi bi-arrow-right text-gold blink-animation" style={{ fontSize: '1.1rem' }} title="العلامة المرجعية في هذا الاتجاه"></i>
                            )}
                            <button
                                className="btn btn-sm btn-outline-warning border-0 d-flex align-items-center gap-1 py-0"
                                onClick={() => setShowPageSelector(prev => !prev)}
                                title="غير الصفحة"
                            >
                                <h5 className="text-gold mb-0 fs-6">
                                    {mode === 'twopage'
                                        ? (() => {
                                            const currentPair = pagePairs.find(p => p.right?.id === page?.id || p.left?.id === page?.id)
                                            if (!currentPair) return 'صفحات المراجعة'
                                            const rightNum = toArabicIndic(currentPair.right?.pageNumber)
                                            const leftNum = currentPair.left ? toArabicIndic(currentPair.left.pageNumber) : null
                                            return leftNum ? `صفحة ${rightNum} - ${leftNum}` : `صفحة ${rightNum}`
                                        })()
                                        : `${page?.surahName} - صفحة ${toArabicIndic(page?.pageNumber)}`
                                    }
                                </h5>
                                <i className="bi bi-chevron-down small text-gold"></i>
                            </button>
                            {bookmarkDirection === 'left' && (
                                <i className="bi bi-arrow-left text-gold blink-animation" style={{ fontSize: '1.1rem' }} title="العلامة المرجعية في هذا الاتجاه"></i>
                            )}
                        </div>
                        <small className="text-muted d-none d-lg-inline" style={{ fontSize: '0.75rem' }}>• المراجعة الذكية</small>
                    </div>

                    <div className="d-flex align-items-center gap-2">
                        <VoiceRecitationButton
                            idPrefix="masked-review"
                            phase={voice.phase}
                            onStart={voice.start}
                            onStop={voice.stop}
                        />
                        <button
                            className="btn btn-sm p-1 d-flex align-items-center justify-content-center"
                            style={{ color: globalBookmark === page?.id ? 'var(--accent-gold)' : '#6c757d' }}
                            onClick={toggleGlobalBookmark}
                            title={globalBookmark === page?.id ? "حذف العلامة المرجعية" : "حفظ كعلامة مرجعية"}
                        >
                            <i className={`bi ${globalBookmark === page?.id ? 'bi-bookmark-star-fill' : 'bi-bookmark-star'} fs-4`}></i>
                        </button>

                        <button
                            className="btn btn-sm p-1 d-flex align-items-center justify-content-center"
                            style={{ color: 'var(--accent-gold)' }}
                            onClick={(e) => { e.stopPropagation(); handleNavigationAttempt(loadSmartPage) }}
                            title="مراجعة ذكية (صفحة تالية)"
                        >
                            <i className="bi bi-dice-5-fill fs-4"></i>
                        </button>

                        <div className="timer badge bg-dark text-warning fs-5 border border-warning">
                            <i className="bi bi-stopwatch me-2"></i>
                            {formatTime(timer)}
                        </div>
                    </div>
                </div>

                {/* Mobile Header (<MD) */}
                <div className="d-flex d-md-none justify-content-between align-items-center py-2 px-2 bg-dark sticky-top border-bottom border-secondary border-opacity-25" style={{ zIndex: 100, direction: 'rtl' }}>
                    {/* Right Side: Back Button & Title */}
                    <div className="d-flex align-items-center gap-3">
                        <BackButton onClick={() => handleNavigationAttempt(onBack)} />

                        <div className="d-flex align-items-center gap-1">
                            {bookmarkDirection === 'right' && (
                                <i className="bi bi-arrow-right text-gold blink-animation mb-1" style={{ fontSize: '1rem' }}></i>
                            )}
                            <button
                                className="btn btn-sm btn-outline-warning border-0 d-flex align-items-center gap-2 mb-0 p-0"
                                onClick={() => setShowPageSelector(prev => !prev)}
                                title="غير الصفحة"
                            >
                                <h5 className="text-gold mb-0" style={{ fontSize: '1.1rem' }}>
                                    {mode === 'twopage'
                                        ? (() => {
                                            const currentPair = pagePairs.find(p => p.right?.id === page?.id || p.left?.id === page?.id)
                                            if (!currentPair) return 'صفحات المراجعة'
                                            const rightNum = toArabicIndic(currentPair.right?.pageNumber)
                                            const leftNum = currentPair.left ? toArabicIndic(currentPair.left.pageNumber) : null
                                            return leftNum ? `صفحة ${rightNum} - ${leftNum}` : `صفحة ${rightNum}`
                                        })()
                                        : `${page?.surahName} - صفحة ${toArabicIndic(page?.pageNumber)}`
                                    }
                                </h5>
                                <i className="bi bi-chevron-down small text-gold"></i>
                            </button>
                            {bookmarkDirection === 'left' && (
                                <i className="bi bi-arrow-left text-gold blink-animation mb-1" style={{ fontSize: '1rem' }}></i>
                            )}
                        </div>
                    </div>

                    {/* Left Side: Mic, Bookmark, Settings, Timer, Dice */}
                    <div className="d-flex flex-column align-items-end gap-1">
                        <div className="d-flex align-items-center gap-2 mb-1">
                            <VoiceRecitationButton
                                idPrefix="masked-review-mobile"
                                compact={true}
                                phase={voice.phase}
                                onStart={voice.start}
                                onStop={voice.stop}
                            />
                            <button
                                className="btn btn-sm p-0 d-flex align-items-center justify-content-center"
                                style={{ color: globalBookmark === page?.id ? 'var(--accent-gold)' : '#6c757d' }}
                                onClick={toggleGlobalBookmark}
                                title={globalBookmark === page?.id ? "حذف العلامة المرجعية" : "حفظ كعلامة مرجعية"}
                            >
                                <i className={`bi ${globalBookmark === page?.id ? 'bi-bookmark-star-fill' : 'bi-bookmark-star'} fs-5`}></i>
                            </button>

                            <div className="timer badge bg-transparent text-warning border border-warning d-flex align-items-center justify-content-center"
                                style={{ fontSize: '0.85rem', padding: '4px 8px', width: 'fit-content' }}>
                                <i className="bi bi-stopwatch me-1" style={{ fontSize: '0.8rem' }}></i>
                                {formatTime(timer)}
                            </div>
                        </div>

                        <button
                            className="btn btn-sm p-0 d-flex align-items-center justify-content-center text-gold"
                            onClick={(e) => { e.stopPropagation(); handleNavigationAttempt(loadSmartPage) }}
                            title="مراجعة ذكية (صفحة تالية)"
                        >
                            <i className="bi bi-dice-5-fill fs-4"></i>
                        </button>
                    </div>
                </div>
                {/* End Header */}

                {/* Page Selector Modal */}
                {
                    showPageSelector && (
                        <div
                            className="fade-in position-absolute start-0 end-0 mx-auto"
                            style={{
                                width: 'min(92vw, 580px)',
                                top: '66px',
                                maxHeight: '64vh',
                                zIndex: 140,
                                background: 'rgba(20, 23, 31, 0.98)',
                                border: '1px solid rgba(184, 155, 94, 0.32)',
                                borderRadius: '14px',
                                overflow: 'hidden',
                                display: 'flex',
                                flexDirection: 'column',
                                boxShadow: '0 20px 54px rgba(0, 0, 0, 0.65)',
                                backdropFilter: 'blur(12px)',
                                direction: 'rtl'
                            }}
                        >
                            <div
                                className="d-flex justify-content-between align-items-center px-3 py-2"
                                style={{
                                    background: '#181b24',
                                    borderBottom: '1px solid rgba(255, 255, 255, 0.06)'
                                }}
                            >
                                <span className="fw-semibold" style={{ color: '#e2c97f', fontSize: '0.9rem' }}>
                                    <i className={`bi ${mode === 'twopage' ? 'bi-book' : 'bi-file-earmark-text'} me-2`}></i>
                                    {mode === 'twopage' ? 'اختر صفحتين للمراجعة' : 'اختر صفحة للمراجعة'}
                                </span>
                                <button
                                    type="button"
                                    className="btn-close btn-close-white btn-sm opacity-50"
                                    aria-label="إغلاق"
                                    onClick={() => setShowPageSelector(false)}
                                ></button>
                            </div>
                            <div className="p-3 overflow-auto custom-scrollbar" style={{ maxHeight: '54vh' }}>
                                {mode === 'twopage' ? (
                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))',
                                        gap: '8px'
                                    }}>
                                        {pagePairs.map((pair, idx) => {
                                            const rightP = pair.right
                                            const leftP = pair.left
                                            const isActive = rightP?.id === page?.id || leftP?.id === page?.id
                                            const hasBookmark = globalBookmark === rightP?.id || (leftP && globalBookmark === leftP.id)
                                            const label = leftP
                                                ? `${toArabicIndic(rightP.pageNumber)} - ${toArabicIndic(leftP.pageNumber)}`
                                                : `${toArabicIndic(rightP.pageNumber)}`
                                            return (
                                                <button
                                                    key={rightP?.id || idx}
                                                    type="button"
                                                    className="btn btn-sm position-relative d-flex flex-column align-items-center justify-content-center py-2"
                                                    title={rightP?.surahName || ''}
                                                    onClick={() => {
                                                        setShowPageSelector(false)
                                                        handleNavigationAttempt(() => handleJumpToPage(rightP.id))
                                                    }}
                                                    style={{
                                                        borderRadius: '10px',
                                                        background: isActive ? 'rgba(184, 155, 94, 0.2)' : '#1b1f2b',
                                                        border: isActive
                                                            ? '1px solid rgba(226, 201, 127, 0.6)'
                                                            : '1px solid rgba(255, 255, 255, 0.07)',
                                                        color: isActive ? '#f0da9a' : '#d1d5db',
                                                        fontWeight: isActive ? 700 : 500,
                                                        fontSize: '0.9rem'
                                                    }}
                                                >
                                                    <span>{label}</span>
                                                    {hasBookmark && (
                                                        <i className="bi bi-star-fill position-absolute" style={{ top: '4px', left: '6px', fontSize: '0.58rem', color: '#e2c97f' }}></i>
                                                    )}
                                                </button>
                                            )
                                        })}
                                    </div>
                                ) : (
                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fill, minmax(64px, 1fr))',
                                        gap: '8px'
                                    }}>
                                        {allPages.map((p) => {
                                            const isActive = page?.id === p.id
                                            const hasBookmark = globalBookmark === p.id
                                            return (
                                                <button
                                                    key={p.id}
                                                    type="button"
                                                    className="btn btn-sm position-relative d-flex align-items-center justify-content-center py-2"
                                                    title={p.surahName || ''}
                                                    onClick={() => {
                                                        setShowPageSelector(false)
                                                        handleNavigationAttempt(() => handleJumpToPage(p.id))
                                                    }}
                                                    style={{
                                                        borderRadius: '10px',
                                                        background: isActive ? 'rgba(184, 155, 94, 0.2)' : '#1b1f2b',
                                                        border: isActive
                                                            ? '1px solid rgba(226, 201, 127, 0.6)'
                                                            : '1px solid rgba(255, 255, 255, 0.07)',
                                                        color: isActive ? '#f0da9a' : '#d1d5db',
                                                        fontWeight: isActive ? 700 : 500,
                                                        fontSize: '0.92rem'
                                                    }}
                                                >
                                                    {toArabicIndic(p.pageNumber)}
                                                    {hasBookmark && (
                                                        <i className="bi bi-star-fill position-absolute" style={{ top: '4px', left: '5px', fontSize: '0.55rem', color: '#e2c97f' }}></i>
                                                    )}
                                                </button>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    )
                }

                {/* Settings live in the bottom bar as icon toggles + font picker */}

                {/* VOICE RECITATION BAR */}
                <div className="px-3">
                    <VoiceRecitationBar
                        idPrefix="masked-review"
                        phase={voice.phase}
                        progress={voice.progress}
                        loadingStage={voice.loadingStage}
                        micLevel={voice.micLevel}
                        isSpeaking={voice.isSpeaking}
                        pauseElapsedMs={voice.pauseElapsedMs}
                        showFirstLetterHint={voice.showFirstLetterHint}
                        error={voice.error}
                        confirmedCount={voice.confirmedCount}
                        confirmedEvents={voice.confirmedEvents}
                        keyToWordText={voice.keyToWordText}
                        countsByClass={voice.countsByClass}
                        lastReport={voice.lastReport}
                        suggestion={voice.suggestion}
                        onCancelPrepare={voice.cancelPrepare}
                        onDismissLatestMistake={voice.dismissLatestMistake}
                        onDismissMistakeById={voice.dismissMistakeById}
                        subscribeMicLevel={voice.subscribeMicLevel}
                    />
                </div>

                {/* MAIN CONTENT: REVIEW ENGINE */}
                <div
                    ref={engineAreaRef}
                    className={`flex-grow-1 position-relative w-100 ${mode === 'twopage' ? 'twopage-engine-area' : ''}`}
                    style={{
                        minHeight: 0,
                        height: '100%',
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column'
                    }}
                >
                    <ModeMorphFrame
                        key={modeMorph?.key || 'idle'}
                        active={Boolean(modeMorph?.active)}
                        direction={modeMorph?.direction}
                        rightClone={modeMorph?.rightClone}
                        leftClone={modeMorph?.leftClone}
                        fromRightRect={modeMorph?.fromRightRect}
                        toRightRect={modeMorph?.toRightRect}
                        fromLeftRect={modeMorph?.fromLeftRect}
                        toLeftRect={modeMorph?.toLeftRect}
                        onDone={() => setModeMorph(null)}
                    />
                    <ReviewEngine
                        ref={engineRef}
                        pages={mode === 'twopage' ? pagePairs : allPages}
                        initialIndex={mode === 'twopage' ? Math.floor(allPages.findIndex(p => p.id === page?.id) / 2) : allPages.findIndex(p => p.id === page?.id)}
                        viewMode={mode === 'twopage' ? 'bookflip' : 'horizontal'}
                        onBeforeIndexChange={(dir) => handleNavigationAttempt(dir)}
                        renderPage={(pOrPair, isActive) => {
                            if (mode === 'twopage') {
                                const pair = pOrPair;
                                return (
                                    <div className="book-spread">
                                        {/* Right Page */}
                                        <div className="book-page book-page-right">
                                            {renderMaskedCard(pair.right, isActive)}
                                        </div>

                                        {/* Book Spine */}
                                        <div className="book-spine"></div>

                                        {/* Left Page */}
                                        <div className="book-page book-page-left">
                                            {pair.left ? renderMaskedCard(pair.left, isActive) : (
                                                <div className="two-page-card d-flex align-items-center justify-content-center text-muted" style={{ border: 'none', boxShadow: 'none' }}>
                                                    <span>نهاية الحفظ</span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )
                            } else {
                                const p = pOrPair;
                                return renderMaskedCard(p, isActive)
                            }
                        }}
                        onIndexChange={(idx) => {
                            // Prevent initial mount from triggering a page load
                            if (!page || status === 'loading') return

                            const targetPage = mode === 'twopage' ? pagePairs[idx]?.right : allPages[idx]
                            // Only trigger loadSmartPage if we actually changed page manually via swipe
                            if (targetPage && targetPage.id !== page.id) {
                                loadSmartPage(targetPage.id)
                            }
                        }}
                    />
                </div>


                {/* Desktop (Single-page only): Floating Vertical Numbered Auto-Reveal Rail in empty left margin */}
                {status !== 'loading' && page && !isMobile && mode !== 'twopage' && (
                    <div
                        className="d-flex flex-column align-items-center gap-1 py-2 px-1"
                        style={{
                            position: 'fixed',
                            left: '16px',
                            bottom: '56px',
                            zIndex: 105,
                            background: 'rgba(20, 23, 31, 0.92)',
                            border: '1px solid rgba(184, 155, 94, 0.3)',
                            borderRadius: '999px',
                            backdropFilter: 'blur(8px)',
                            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
                            width: '38px'
                        }}
                        title="الكشف التلقائي"
                        onMouseDown={(e) => e.stopPropagation()}
                        onTouchStart={(e) => e.stopPropagation()}
                        onPointerDown={(e) => e.stopPropagation()}
                    >
                        <button
                            type="button"
                            className="btn p-0 d-flex align-items-center justify-content-center border-0"
                            onClick={() => setIsPaused(p => !p)}
                            title={isPaused ? 'تشغيل الكشف التلقائي' : 'إيقاف مؤقت'}
                            style={{
                                width: '28px',
                                height: '28px',
                                borderRadius: '50%',
                                background: isPaused ? 'rgba(228, 184, 74, 0.16)' : 'rgba(228, 184, 74, 0.28)',
                                color: '#e6c87a'
                            }}
                        >
                            <i className={`bi ${isPaused ? 'bi-play-fill' : 'bi-pause-fill'}`} style={{ fontSize: '0.95rem', marginLeft: isPaused ? '1px' : '0' }}></i>
                        </button>

                        <div style={{ width: '16px', height: '1px', background: 'rgba(255,255,255,0.1)', margin: '2px 0' }} />

                        {SPEED_LEVELS.map(({ level, value, label }) => {
                            const isActive = currentSpeedLevel === level
                            return (
                                <button
                                    key={level}
                                    type="button"
                                    onClick={() => setSliderValue(value)}
                                    title={`السرعة ${level}: ${label}`}
                                    className="btn p-0 border-0 d-flex align-items-center justify-content-center"
                                    style={{
                                        width: '26px',
                                        height: '24px',
                                        borderRadius: '50%',
                                        fontSize: '0.72rem',
                                        fontWeight: isActive ? 700 : 500,
                                        background: isActive ? '#b89b5e' : 'transparent',
                                        color: isActive ? '#14171f' : '#9aa4b6',
                                        transition: 'all 0.15s ease'
                                    }}
                                >
                                    {level}
                                </button>
                            )
                        })}
                    </div>
                )}

                {/* BOTTOM BARS */}
                {
                    status !== 'loading' && page && (
                        <div
                            style={{
                                zIndex: 100,
                                backgroundColor: '#1b1f27',
                                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                                paddingBottom: 'max(4px, env(safe-area-inset-bottom))',
                                paddingTop: '4px',
                                width: '100%',
                                flexShrink: 0,
                                position: 'relative'
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                        >
                            {/* Compact Popover (Mobile OR Desktop Two-Page): Vertical Numbered Speed Picker */}
                            {(isMobile || mode === 'twopage') && showSpeedPopover && (
                                <div
                                    className="d-flex flex-column align-items-center gap-1 p-2"
                                    style={{
                                        position: 'absolute',
                                        left: '10px',
                                        bottom: 'calc(100% + 8px)',
                                        zIndex: 120,
                                        background: 'rgba(20, 23, 31, 0.96)',
                                        border: '1px solid rgba(184, 155, 94, 0.4)',
                                        borderRadius: '14px',
                                        backdropFilter: 'blur(10px)',
                                        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55)',
                                        minWidth: '46px'
                                    }}
                                >
                                    {SPEED_LEVELS.map(({ level, value, label }) => {
                                        const isActive = currentSpeedLevel === level
                                        return (
                                            <button
                                                key={level}
                                                type="button"
                                                onClick={() => {
                                                    setSliderValue(value)
                                                    setShowSpeedPopover(false)
                                                }}
                                                title={label}
                                                className="btn p-0 border-0 d-flex align-items-center justify-content-center"
                                                style={{
                                                    width: '32px',
                                                    height: '30px',
                                                    borderRadius: '8px',
                                                    fontSize: '0.82rem',
                                                    fontWeight: isActive ? 700 : 500,
                                                    background: isActive ? '#b89b5e' : 'rgba(255,255,255,0.04)',
                                                    color: isActive ? '#14171f' : '#cbd5e1'
                                                }}
                                            >
                                                {level}
                                            </button>
                                        )
                                    })}
                                </div>
                            )}

                            <div className="container-fluid px-2 px-md-3">
                                <div className="d-flex flex-row align-items-center justify-content-between gap-2 w-100" style={{ minHeight: '34px' }}>
                                    {/* Settings Icon-Only Toggles */}
                                    <div className="d-flex align-items-center gap-1 gap-md-2" style={{ direction: 'rtl' }}>
                                        {/* Mode Toggle */}
                                        <button
                                            type="button"
                                            className="btn btn-sm p-0 d-flex align-items-center justify-content-center border-0"
                                            onClick={() => changeMode(mode === 'twopage' ? 'flip' : 'twopage')}
                                            title={mode === 'twopage' ? 'نمط العرض: صفحتين (اضغط للتبديل لصفحة واحدة)' : 'نمط العرض: صفحة واحدة (اضغط للتبديل لصفحتين)'}
                                            aria-label="تبديل نمط العرض"
                                            style={{
                                                width: isMobile ? '36px' : '32px',
                                                height: isMobile ? '36px' : '32px',
                                                borderRadius: '8px',
                                                background: mode === 'twopage' ? 'rgba(184, 155, 94, 0.16)' : 'transparent',
                                                color: mode === 'twopage' ? '#e6c87a' : '#9aa4b6'
                                            }}
                                        >
                                            <i className={`bi ${mode === 'twopage' ? 'bi-book' : 'bi-file-earmark-text'}`} style={{ fontSize: '1.05rem' }}></i>
                                        </button>

                                        {/* Font Picker Toggle */}
                                        <div style={{ position: 'relative' }}>
                                            {showFontPopover && (
                                                <div
                                                    className="d-flex flex-column gap-1 p-2"
                                                    style={{
                                                        position: 'absolute',
                                                        right: 0,
                                                        bottom: 'calc(100% + 10px)',
                                                        zIndex: 130,
                                                        background: 'rgba(20, 23, 31, 0.97)',
                                                        border: '1px solid rgba(184, 155, 94, 0.38)',
                                                        borderRadius: '12px',
                                                        backdropFilter: 'blur(10px)',
                                                        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55)',
                                                        minWidth: '175px',
                                                        direction: 'rtl'
                                                    }}
                                                >
                                                    {quranFonts.map(font => {
                                                        const isActive = selectedFont === font.id
                                                        return (
                                                            <button
                                                                key={font.id}
                                                                type="button"
                                                                className="btn btn-sm border-0 d-flex align-items-center justify-content-between px-2 py-1 text-end"
                                                                onClick={() => {
                                                                    setSelectedFont(font.id)
                                                                    localStorage.setItem('smartReviewFont', font.id)
                                                                    setShowFontPopover(false)
                                                                }}
                                                                style={{
                                                                    borderRadius: '8px',
                                                                    background: isActive ? 'rgba(184, 155, 94, 0.18)' : 'transparent',
                                                                    color: isActive ? '#e6c87a' : '#d1d5db',
                                                                    fontSize: '0.88rem'
                                                                }}
                                                            >
                                                                <span style={{ fontFamily: font.family }}>{font.name}</span>
                                                                {isActive && <i className="bi bi-check2 ms-2" />}
                                                            </button>
                                                        )
                                                    })}
                                                </div>
                                            )}
                                            <button
                                                type="button"
                                                className="btn btn-sm p-0 d-flex align-items-center justify-content-center border-0"
                                                onClick={() => setShowFontPopover(v => !v)}
                                                title={`الخط الحالي: ${activeFontName} (اضغط لاختيار الخط)`}
                                                aria-label="اختيار نوع الخط"
                                                style={{
                                                    width: isMobile ? '36px' : '32px',
                                                    height: isMobile ? '36px' : '32px',
                                                    borderRadius: '8px',
                                                    background: showFontPopover ? 'rgba(184, 155, 94, 0.18)' : 'transparent',
                                                    color: showFontPopover ? '#e6c87a' : '#cbd5e1'
                                                }}
                                            >
                                                <i className="bi bi-fonts" style={{ fontSize: '1.2rem' }}></i>
                                            </button>
                                        </div>

                                        {/* Day/Night Theme Toggle */}
                                        <button
                                            type="button"
                                            className="btn btn-sm p-0 d-flex align-items-center justify-content-center border-0"
                                            onClick={() => handlePageThemeChange(pageThemeMode === 'day' ? 'night' : 'day')}
                                            title={pageThemeMode === 'day' ? 'الوضع النهاري (اضغط للوضع الليلي)' : 'الوضع الليلي (اضغط للوضع النهاري)'}
                                            aria-label="تبديل لون الصفحة"
                                            style={{
                                                width: isMobile ? '36px' : '32px',
                                                height: isMobile ? '36px' : '32px',
                                                borderRadius: '8px',
                                                background: pageThemeMode === 'day' ? 'rgba(184, 155, 94, 0.16)' : 'transparent',
                                                color: pageThemeMode === 'day' ? '#e6c87a' : '#9aa4b6'
                                            }}
                                        >
                                            <i className={`bi ${pageThemeMode === 'day' ? 'bi-brightness-high' : 'bi-moon-stars'}`} style={{ fontSize: '1.05rem' }}></i>
                                        </button>

                                        {/* Masked Annotation Borders Toggle */}
                                        <button
                                            id="masked-review-annotation-borders-toggle"
                                            type="button"
                                            className="btn btn-sm p-0 d-flex align-items-center justify-content-center border-0"
                                            onClick={toggleMaskedAnnotationBorders}
                                            title={showMaskedAnnotationBorders ? 'حواف الملاحظات المخفية: مفعّلة (اضغط للإخفاء)' : 'حواف الملاحظات المخفية: مخفية (اضغط للإظهار)'}
                                            aria-label="تبديل حواف المربعات المخفية"
                                            style={{
                                                width: isMobile ? '36px' : '32px',
                                                height: isMobile ? '36px' : '32px',
                                                borderRadius: '8px',
                                                background: showMaskedAnnotationBorders ? 'rgba(184, 155, 94, 0.16)' : 'transparent',
                                                color: showMaskedAnnotationBorders ? '#e6c87a' : '#9aa4b6'
                                            }}
                                        >
                                            <i className={`bi ${showMaskedAnnotationBorders ? 'bi-border-style' : 'bi-eye-slash'}`} style={{ fontSize: '1.05rem' }}></i>
                                        </button>
                                    </div>

                                    {/* Center: Rating Section (twopage) */}
                                    {mode === 'twopage' && page && !isMobile && (
                                        <div className="d-flex align-items-center gap-2" style={{ direction: 'rtl' }}>
                                            <span className="text-muted small fw-bold text-nowrap" style={{ fontSize: '0.65rem' }}>التقييم:</span>
                                            <RatingButtons
                                                pageId={page.id}
                                                currentRating={selectedRating}
                                                onRate={(id, r) => handleRating(r)}
                                                compact={true}
                                                inline={true}
                                                className="py-0 mb-0"
                                            />
                                        </div>
                                    )}

                                    {/* Compact Play/Pause + Numbered Speed Button (Mobile OR Desktop Two-Page) */}
                                    {(isMobile || mode === 'twopage') ? (
                                        <div className="d-flex align-items-center gap-2" style={{ direction: 'ltr' }}>
                                            <button
                                                type="button"
                                                onClick={() => setShowSpeedPopover(v => !v)}
                                                title="سرعة الكشف التلقائي"
                                                className="btn btn-sm p-0 d-flex align-items-center justify-content-center"
                                                style={{
                                                    minWidth: '36px',
                                                    height: '32px',
                                                    borderRadius: '8px',
                                                    fontSize: '0.82rem',
                                                    fontWeight: 700,
                                                    background: showSpeedPopover || currentSpeedLevel > 0 ? 'rgba(184, 155, 94, 0.18)' : 'rgba(255,255,255,0.06)',
                                                    border: `1px solid ${showSpeedPopover || currentSpeedLevel > 0 ? 'rgba(184, 155, 94, 0.45)' : 'rgba(255,255,255,0.12)'}`,
                                                    color: currentSpeedLevel > 0 ? '#e6c87a' : '#cbd5e1'
                                                }}
                                            >
                                                <i className="bi bi-speedometer2 me-1" style={{ fontSize: '0.75rem' }}></i>
                                                {currentSpeedLevel}
                                            </button>

                                            <button
                                                type="button"
                                                className={`btn p-0 d-flex align-items-center justify-content-center`}
                                                onClick={() => setIsPaused(p => !p)}
                                                title={isPaused ? 'استمرار' : 'إيقاف مؤقت'}
                                                style={{
                                                    width: '34px',
                                                    height: '34px',
                                                    borderRadius: '50%',
                                                    background: isPaused ? 'rgba(184, 155, 94, 0.18)' : 'rgba(184, 155, 94, 0.3)',
                                                    border: '1px solid rgba(184, 155, 94, 0.45)',
                                                    color: '#e6c87a'
                                                }}
                                            >
                                                <i className={`bi ${isPaused ? 'bi-play-fill' : 'bi-pause-fill'} fs-6`} style={{ marginLeft: isPaused ? '1px' : '0' }}></i>
                                            </button>
                                        </div>
                                    ) : (
                                        <div style={{ width: '40px' }} />
                                    )}
                                </div>
                            </div>
                        </div>
                    )
                }

                {/* Overlays */}

                {contextMenu && (
                    <AnnotationContextMenu
                        position={contextMenu}
                        onOptionClick={handleMenuAction}
                        onClose={() => setContextMenu(null)}
                        isMobile={isMobile}
                        annotation={activeAnnotation}
                        rangeAnnotations={getRangeAnnotations()}
                        hasMutashabihah={Boolean(getSelectedMutashabihah())}
                    />
                )}

                {!isMobile && mutashabihahHint && (
                    <MutashabihahHoverHint target={mutashabihahHint} />
                )}

                {tooltip && !isMobile && (
                    <AnnotationTooltip
                        allAnnotations={tooltip.allAnnotations}
                        position={tooltip}
                        visible={true}
                    />
                )}

                {mobileToast && (
                    <AnnotationToast
                        annotations={mobileToast.annotations}
                        onClose={() => setMobileToast(null)}
                    />
                )}

                {mobileViewer && (
                    <MobileAnnotationViewer
                        annotations={Array.isArray(mobileViewer) ? mobileViewer : null}
                        annotation={!Array.isArray(mobileViewer) ? mobileViewer : null}
                        onClose={() => setMobileViewer(null)}
                    />
                )}

                <AnnotationInputModal
                    show={inputModal.show}
                    type={inputModal.type}
                    initialValue={inputModal.initialValue}
                    onHide={() => setInputModal({ ...inputModal, show: false })}
                    onSave={handleInputSave}
                />

                {activeMutashabihah && (
                    <MutashabihatViewerModal
                        phraseId={activeMutashabihah.phraseId}
                        currentAyahKey={activeMutashabihah.currentAyahKey}
                        onClose={() => setActiveMutashabihah(null)}
                        onJumpToPage={handleJumpToPageNumber}
                    />
                )}

                <TutorialOverlay
                    steps={tutorialSteps}
                    isOpen={showTutorial}
                    onClose={() => {
                        setShowTutorial(false)
                        StorageService.markTutorialAsSeen('masked_review_intro')
                    }}
                />

                <style>{`
                .btn-gold {
                    background: linear-gradient(45deg, #d4af37, #f9d976);
                    color: #000;
                    border: none;
                    font-weight: bold;
                }
                @keyframes fadeIn {
                    from { opacity: 0; transform: translateY(10px); }
                    to { opacity: 1; transform: translateY(0); }
                }

                .masked-word-item {
                    display: inline-block;
                    user-select: text;
                }
                .visible-word {
                    cursor: text;
                    transition: color 0.14s ease;
                    border-radius: 0;
                    padding: 0 2px;
                    background: transparent;
                }
                .word-has-mutashabihah {
                    border-bottom: 2px dashed rgba(212, 175, 55, 0.75) !important;
                    cursor: help !important;
                }
                .word-has-mutashabihah:hover {
                    background: transparent !important;
                    color: #e4c678;
                }
                .visible-word:hover {
                    cursor: pointer;
                    background: transparent;
                    color: #e4c678;
                }
                @keyframes slideUpBar {
                    from { transform: translateY(100%); }
                    to { transform: translateY(0); }
                }
                .controls-inner {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 6px;
                    flex-wrap: nowrap;
                }
                .speed-slider-group {
                    flex-grow: 1;
                    padding: 0 8px;
                    min-width: 120px;
                    /* Reduced height area */
                    display: flex;
                    flex-direction: column;
                    justify-content: center;
                }
                .gold-range {
                    height: 4px;
                    border-radius: 2px;
                    accent-color: #d4af37;
                    background: rgba(255,255,255,0.1);
                    appearance: none;
                    width: 100%;
                }
                .gold-range::-webkit-slider-thumb {
                    -webkit-appearance: none;
                    width: 18px; /* Slightly smaller thumb */
                    height: 18px;
                    background: #d4af37;
                    border: 2px solid #fff;
                    border-radius: 50%;
                    cursor: pointer;
                    box-shadow: 0 0 6px rgba(212, 175, 55, 0.5);
                    margin-top: -7px; /* Centering fix */
                }
                .gold-range::-webkit-slider-runnable-track {
                    width: 100%;
                    height: 4px;
                    background: linear-gradient(to right, #444, #d4af37);
                    border-radius: 2px;
                }
                .gold-range:focus { outline: none; box-shadow: none; }

                .controls-divider {
                    width: 1px;
                    height: 32px;
                    background: rgba(255,255,255,0.1);
                    margin: 0 4px;
                }
                
                /* Custom Header Styles */
                /* Mobile-specific adjustments if needed */
                @media (max-width: 768px) {
                    .controls-inner {
                        gap: 2px;
                    }
                }

                @keyframes softBlink {
                    0% { opacity: 0.3; }
                    50% { opacity: 1; text-shadow: 0 0 5px rgba(212, 175, 55, 0.5); }
                    100% { opacity: 0.3; }
                }
                .blink-animation {
                    animation: softBlink 2s infinite ease-in-out;
                }
            `}</style>
            </div>
        </>
    )
}

export default MaskedReview
