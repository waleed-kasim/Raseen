import React, { useRef, useState, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { PageFlip } from 'page-flip'

/**
 * Physical Book Page-Flip Engine powered by StPageFlip (`page-flip`)
 *
 * - Side-edge realistic paper turn (not a weird diagonal corner fold, not a stiff flat plate).
 * - Works immediately on normal swipe anywhere, arrow keys, Next/Prev buttons, or outer-edge click
 *   (no press-and-hold required).
 * - RTL Mushaf mapping: reverses spread order inside StPageFlip so flipping Forward ('next')
 *   turns the LEFT page Left -> Right, and flipping Backward ('prev') turns the RIGHT page Right -> Left.
 * - True Lazy Loading: mounts React portals ONLY for [currentIndex - 1, currentIndex, currentIndex + 1].
 */
const BookPageFlip = ({
    currentIndex,
    visiblePages,
    onPageChange,
    onBeforePageChange,
    renderPage,
    className,
    style: customStyle,
}) => {
    const hostRef = useRef(null)
    const pageFlipRef = useRef(null)
    const slotElementsRef = useRef([])
    const currentIndexRef = useRef(currentIndex)
    const totalSpreadsRef = useRef(visiblePages.length)
    const onPageChangeRef = useRef(onPageChange)
    const onBeforePageChangeRef = useRef(onBeforePageChange)
    const suppressingFlipEventRef = useRef(false)

    // Swipe tracking so quick swipes anywhere turn immediately without press-and-hold
    const swipeStartRef = useRef(null)
    const isSyncingScrollRef = useRef(false)

    const [slotsReady, setSlotsReady] = useState(false)
    const [activeWindowCenter, setActiveWindowCenter] = useState(currentIndex)

    onPageChangeRef.current = onPageChange
    onBeforePageChangeRef.current = onBeforePageChange

    const totalSpreads = visiblePages.length
    totalSpreadsRef.current = totalSpreads

    const toStfPageIndex = (pairIdx, total) => {
        if (total <= 0) return 0
        const clamped = Math.max(0, Math.min(total - 1, pairIdx))
        return (total - 1 - clamped) * 2
    }

    const toPairIndex = (stfPageIdx, total) => {
        if (total <= 0) return 0
        const stfSpread = Math.floor(stfPageIdx / 2)
        return Math.max(0, Math.min(total - 1, total - 1 - stfSpread))
    }

    // Trigger a clean side-edge turn in StPageFlip (almost-vertical side fold, not a weird corner triangle)
    const triggerSideEdgeFlip = (pf, dir) => {
        if (!pf) return false
        try {
            const fc = pf.getFlipController()
            const rect = pf.getRender().getRect()
            const bounds = pf.getBoundsRect()
            if (!fc || !rect || !bounds) return false

            // In reversed RTL StPageFlip: 'next' flips LEFT page (x near left edge), 'prev' flips RIGHT page (x near right edge)
            const startBookPoint =
                dir === 'next'
                    ? { x: rect.left + 8, y: rect.top + rect.height - 6 }
                    : { x: rect.left + 2 * rect.pageWidth - 8, y: rect.top + rect.height - 6 }

            if (fc.calc) pf.getRender().finishAnimation()
            if (!fc.start(startBookPoint)) return false

            fc.setState('flipping')
            const edgeOffset = 5
            const sY = bounds.height - edgeOffset
            fc.calc.calc({ x: bounds.pageWidth - edgeOffset, y: sY })
            fc.animateFlippingTo(
                { x: bounds.pageWidth - edgeOffset, y: sY },
                { x: -bounds.pageWidth, y: bounds.height },
                true
            )
            return true
        } catch {
            if (dir === 'next') pf.flipPrev('bottom')
            else pf.flipNext('bottom')
            return true
        }
    }

    useEffect(() => {
        const host = hostRef.current
        if (!host || totalSpreads === 0) return

        const slots = []
        const bookContainer = document.createElement('div')
        bookContainer.className = 'stf-book-container'

        for (let stfSpread = 0; stfSpread < totalSpreads; stfSpread++) {
            const pairIdx = totalSpreads - 1 - stfSpread

            const leftSlot = document.createElement('div')
            leftSlot.className = 'stf-page-slot book-flip-half book-flip-half--left'
            leftSlot.dataset.pairIdx = String(pairIdx)
            leftSlot.dataset.side = 'left'

            const rightSlot = document.createElement('div')
            rightSlot.className = 'stf-page-slot book-flip-half book-flip-half--right'
            rightSlot.dataset.pairIdx = String(pairIdx)
            rightSlot.dataset.side = 'right'

            bookContainer.appendChild(leftSlot)
            bookContainer.appendChild(rightSlot)
            slots.push(leftSlot, rightSlot)
        }

        host.innerHTML = ''
        host.appendChild(bookContainer)
        slotElementsRef.current = slots

        const rect = host.getBoundingClientRect()
        const availW = Math.max(320, rect.width - 16)
        const availH = Math.max(240, rect.height - 12)
        const pageW = Math.min(740, Math.floor(availW / 2))
        const pageH = Math.floor(availH)

        const startStfPage = toStfPageIndex(currentIndexRef.current, totalSpreads)

        const pf = new PageFlip(bookContainer, {
            width: pageW,
            height: pageH,
            size: 'stretch',
            minWidth: 160,
            maxWidth: 740,
            minHeight: 200,
            maxHeight: 1400,
            showCover: false,
            usePortrait: false,
            startPage: startStfPage,
            drawShadow: true,
            maxShadowOpacity: 0.5,
            flippingTime: 780,
            useMouseEvents: false, // We handle clean swipe/click-edge -> side-edge flip without corner-hold friction
            showPageCorners: false,
            disableFlipByClick: false,
            mobileScrollSupport: false,
            autoSize: true,
        })

        pf.loadFromHTML(slots)

        pf.on('flip', (e) => {
            if (suppressingFlipEventRef.current) {
                suppressingFlipEventRef.current = false
                return
            }
            const newPairIdx = toPairIndex(e.data, totalSpreadsRef.current)
            const prevPairIdx = currentIndexRef.current
            if (newPairIdx === prevPairIdx) return

            const dir = newPairIdx > prevPairIdx ? 'next' : 'prev'
            if (onBeforePageChangeRef.current && !onBeforePageChangeRef.current(dir)) {
                suppressingFlipEventRef.current = true
                pf.turnToPage(toStfPageIndex(prevPairIdx, totalSpreadsRef.current))
                return
            }

            currentIndexRef.current = newPairIdx
            setActiveWindowCenter(newPairIdx)
            onPageChangeRef.current?.(dir)
        })

        pf.on('changeState', (e) => {
            if (e.data === 'flipping' || e.data === 'read') {
                const idx = toPairIndex(pf.getCurrentPageIndex(), totalSpreadsRef.current)
                setActiveWindowCenter(idx)
            }
        })

        pageFlipRef.current = pf
        setSlotsReady(true)

        let resizeTimer = null
        const resizeObserver = new ResizeObserver(() => {
            if (resizeTimer) clearTimeout(resizeTimer)
            resizeTimer = setTimeout(() => {
                try {
                    pf.update()
                } catch {
                    // ignore during teardown
                }
            }, 80)
        })
        resizeObserver.observe(host)

        // Zero-lag synchronized vertical scroll across both halves (right & left) of the active spread
        const getActiveScrollBodies = () => {
            const pairIdx = currentIndexRef.current
            return Array.from(
                host.querySelectorAll(`.book-flip-half[data-pair-idx="${pairIdx}"] .two-page-card .card-body`)
            )
        }

        const handleWheel = (e) => {
            if (!e.deltaY) return
            const bodies = getActiveScrollBodies()
            if (bodies.length === 0) return
            const maxScrolls = bodies.map(b => Math.max(0, b.scrollHeight - b.clientHeight))
            const overallMax = Math.max(...maxScrolls)
            if (overallMax <= 1) return
            e.preventDefault()

            // Read & apply synchronously inside the exact same event tick (zero frame lag between halves)
            const delta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY
            const currentMax = Math.max(...bodies.map(b => b.scrollTop || 0))
            const nextTop = Math.max(0, Math.min(overallMax, currentMax + delta))
            isSyncingScrollRef.current = true
            try {
                for (let i = 0; i < bodies.length; i += 1) {
                    const target = Math.min(maxScrolls[i], nextTop)
                    if (bodies[i].scrollTop !== target) {
                        bodies[i].scrollTop = target
                    }
                }
            } finally {
                isSyncingScrollRef.current = false
            }
        }

        const handleScroll = (e) => {
            if (isSyncingScrollRef.current) return
            const src = e.target
            if (!(src instanceof HTMLElement) || !src.classList.contains('card-body')) return
            const bodies = getActiveScrollBodies()
            if (bodies.length < 2 || !bodies.includes(src)) return
            const srcTop = src.scrollTop
            const srcMax = Math.max(1, src.scrollHeight - src.clientHeight)
            const ratio = Math.max(0, Math.min(1, srcTop / srcMax))
            isSyncingScrollRef.current = true
            try {
                for (let i = 0; i < bodies.length; i += 1) {
                    const b = bodies[i]
                    if (b === src) continue
                    const maxTop = Math.max(0, b.scrollHeight - b.clientHeight)
                    const target = Math.min(maxTop, srcTop <= srcMax - 2 ? srcTop : ratio * maxTop)
                    if (Math.abs(b.scrollTop - target) > 0.5) {
                        b.scrollTop = target
                    }
                }
            } finally {
                isSyncingScrollRef.current = false
            }
        }

        // Mobile touch vertical sync: update BOTH halves inside the exact same touchmove tick (zero compositor lag)
        let touchLastY = null
        let touchStartX = null
        let touchStartY = null
        let touchAxis = null

        const handleSyncTouchStart = (e) => {
            if (!e.touches || e.touches.length !== 1) return
            touchStartX = e.touches[0].clientX
            touchStartY = e.touches[0].clientY
            touchLastY = touchStartY
            touchAxis = null
        }

        const handleSyncTouchMove = (e) => {
            if (touchLastY === null || !e.touches || e.touches.length !== 1) return
            const x = e.touches[0].clientX
            const y = e.touches[0].clientY
            if (!touchAxis) {
                const dx = Math.abs(x - touchStartX)
                const dy = Math.abs(y - touchStartY)
                if (dx < 6 && dy < 6) return
                touchAxis = dy >= dx ? 'y' : 'x'
            }
            if (touchAxis !== 'y') return

            const bodies = getActiveScrollBodies()
            if (bodies.length === 0) return
            const maxScrolls = bodies.map(b => Math.max(0, b.scrollHeight - b.clientHeight))
            const overallMax = Math.max(...maxScrolls)
            if (overallMax <= 1) return

            const dy = touchLastY - y
            touchLastY = y
            if (dy === 0) return

            e.preventDefault()
            const currentMax = Math.max(...bodies.map(b => b.scrollTop || 0))
            const nextTop = Math.max(0, Math.min(overallMax, currentMax + dy))
            isSyncingScrollRef.current = true
            try {
                for (let i = 0; i < bodies.length; i += 1) {
                    const target = Math.min(maxScrolls[i], nextTop)
                    if (bodies[i].scrollTop !== target) {
                        bodies[i].scrollTop = target
                    }
                }
            } finally {
                isSyncingScrollRef.current = false
            }
        }

        const handleSyncTouchEnd = () => {
            touchLastY = null
            touchStartX = null
            touchStartY = null
            touchAxis = null
        }

        host.addEventListener('wheel', handleWheel, { passive: false })
        host.addEventListener('scroll', handleScroll, true)
        host.addEventListener('touchstart', handleSyncTouchStart, { passive: true })
        host.addEventListener('touchmove', handleSyncTouchMove, { passive: false })
        host.addEventListener('touchend', handleSyncTouchEnd, { passive: true })
        host.addEventListener('touchcancel', handleSyncTouchEnd, { passive: true })

        return () => {
            host.removeEventListener('wheel', handleWheel)
            host.removeEventListener('scroll', handleScroll, true)
            host.removeEventListener('touchstart', handleSyncTouchStart)
            host.removeEventListener('touchmove', handleSyncTouchMove)
            host.removeEventListener('touchend', handleSyncTouchEnd)
            host.removeEventListener('touchcancel', handleSyncTouchEnd)
            if (resizeTimer) clearTimeout(resizeTimer)
            resizeObserver.disconnect()
            setSlotsReady(false)
            try {
                pf.destroy()
            } catch {
                // ignore during teardown
            }
            pageFlipRef.current = null
            slotElementsRef.current = []
        }
    }, [totalSpreads])

    // Sync external currentIndex changes (arrow keys, Next/Prev buttons, jumpTo)
    useEffect(() => {
        const pf = pageFlipRef.current
        if (!pf || !slotsReady) return

        const prev = currentIndexRef.current
        if (prev === currentIndex) return

        currentIndexRef.current = currentIndex
        setActiveWindowCenter(currentIndex)

        const targetStfPage = toStfPageIndex(currentIndex, totalSpreads)
        const curStfPage = pf.getCurrentPageIndex()
        if (toPairIndex(curStfPage, totalSpreads) === currentIndex) return

        suppressingFlipEventRef.current = true
        if (currentIndex === prev + 1) {
            triggerSideEdgeFlip(pf, 'next')
        } else if (currentIndex === prev - 1) {
            triggerSideEdgeFlip(pf, 'prev')
        } else {
            pf.turnToPage(targetStfPage)
        }
    }, [currentIndex, totalSpreads, slotsReady])

    // Handle quick horizontal swipes anywhere + outer-edge clicks without press-and-hold
    const handlePointerDown = (e) => {
        if (
            e.target.closest(
                '.quran-text, .visible-word, .masked-word, .masked-word-item, button, .btn, a, input, select, textarea'
            )
        ) {
            return
        }
        const x = e.touches ? e.touches[0].clientX : e.clientX
        const y = e.touches ? e.touches[0].clientY : e.clientY
        swipeStartRef.current = { x, y, time: performance.now() }
    }

    const handlePointerUp = (e) => {
        const start = swipeStartRef.current
        swipeStartRef.current = null
        if (!start || !pageFlipRef.current) return

        const x = e.changedTouches ? e.changedTouches[0].clientX : e.clientX
        const y = e.changedTouches ? e.changedTouches[0].clientY : e.clientY
        const dx = x - start.x
        const dy = y - start.y
        const pf = pageFlipRef.current
        const idx = currentIndexRef.current

        // Horizontal swipe anywhere on the page
        if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.3) {
            if (dx > 0 && idx < totalSpreads - 1) {
                if (!onBeforePageChangeRef.current || onBeforePageChangeRef.current('next')) {
                    triggerSideEdgeFlip(pf, 'next')
                }
            } else if (dx < 0 && idx > 0) {
                if (!onBeforePageChangeRef.current || onBeforePageChangeRef.current('prev')) {
                    triggerSideEdgeFlip(pf, 'prev')
                }
            }
            return
        }

        // Quick tap/click near the outer left or right side edge (within 48px of spread edge)
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && hostRef.current) {
            const rect = hostRef.current.getBoundingClientRect()
            const relX = x - rect.left
            if (relX >= 0 && relX <= 48 && idx < totalSpreads - 1) {
                if (!onBeforePageChangeRef.current || onBeforePageChangeRef.current('next')) {
                    triggerSideEdgeFlip(pf, 'next')
                }
            } else if (relX >= rect.width - 48 && relX <= rect.width && idx > 0) {
                if (!onBeforePageChangeRef.current || onBeforePageChangeRef.current('prev')) {
                    triggerSideEdgeFlip(pf, 'prev')
                }
            }
        }
    }

    // Lazy 3-spread portal window
    const portalSpreads = useMemo(() => {
        if (!slotsReady || slotElementsRef.current.length === 0) return []

        const indices = [activeWindowCenter - 1, activeWindowCenter, activeWindowCenter + 1].filter(
            (idx) => idx >= 0 && idx < totalSpreads
        )

        const portals = []
        for (const pairIdx of indices) {
            const item = visiblePages.find((p) => p.index === pairIdx)
            if (!item) continue

            const stfBase = toStfPageIndex(pairIdx, totalSpreads)
            const leftSlot = slotElementsRef.current[stfBase]
            const rightSlot = slotElementsRef.current[stfBase + 1]
            const isActive = pairIdx === activeWindowCenter
            const spreadJsx = renderPage(item.page, isActive)

            if (leftSlot) {
                portals.push(createPortal(spreadJsx, leftSlot, `stf-left-${pairIdx}`))
            }
            if (rightSlot) {
                portals.push(createPortal(spreadJsx, rightSlot, `stf-right-${pairIdx}`))
            }
        }
        return portals
    }, [slotsReady, activeWindowCenter, totalSpreads, visiblePages, renderPage])

    return (
        <div
            className={`stf-book-stage ${className || ''}`}
            style={{
                position: 'relative',
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                padding: '0.4rem 0.5rem',
                boxSizing: 'border-box',
                direction: 'ltr',
                ...customStyle,
            }}
            onMouseDown={handlePointerDown}
            onMouseUp={handlePointerUp}
            onTouchStart={handlePointerDown}
            onTouchEnd={handlePointerUp}
        >
            <div
                ref={hostRef}
                style={{
                    width: '100%',
                    height: '100%',
                    maxWidth: '1480px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
            />
            {portalSpreads}
        </div>
    )
}

export default BookPageFlip
