import ReactDOM from 'react-dom'
import { useRef, useLayoutEffect } from 'react'

function findMushafCardRect(wordId, fallbackX, fallbackY) {
    let el = wordId
        ? document.querySelector(`[data-word-id="${wordId}"]`)
        : null

    if (!el && typeof document.elementFromPoint === 'function') {
        el = document.elementFromPoint(fallbackX, fallbackY)
    }

    const line = el?.closest?.('.mushaf-line') || document.querySelector('.mushaf-line')
    if (!line) return null

    const vw = window.innerWidth
    let bestRect = line.getBoundingClientRect()
    let cur = line.parentElement
    while (cur && cur !== document.body) {
        const rect = cur.getBoundingClientRect()
        if (rect.width >= 360 && rect.width <= vw - 320 && rect.height >= bestRect.height) {
            bestRect = rect
        } else if (rect.width > vw - 120) {
            break
        }
        cur = cur.parentElement
    }
    return bestRect
}

function SideCard({ kind, items, position, side }) {
    const cardRef = useRef(null)

    useLayoutEffect(() => {
        const node = cardRef.current
        if (!node || !position) return

        const vw = window.innerWidth
        const vh = window.innerHeight
        const topSafe = 76
        const bottomSafe = 64
        const sideGap = 18
        const maxHeight = vh - topSafe - bottomSafe
        const minSideMargin = 190

        const cardRect = findMushafCardRect(position.wordId, position.x, position.y)
        const rightMargin = cardRect ? vw - cardRect.right : 0
        const leftMargin = cardRect ? cardRect.left : 0
        const hasMargins = vw >= 1024 && rightMargin >= minSideMargin && leftMargin >= minSideMargin

        if (hasMargins) {
            const marginWidth = side === 'right' ? rightMargin : leftMargin
            const width = Math.min(310, Math.max(190, marginWidth - sideGap * 2))

            node.style.width = `${width}px`
            node.style.maxHeight = `${maxHeight}px`

            const measuredHeight = Math.min(node.offsetHeight || 140, maxHeight)
            const centerX = side === 'right'
                ? cardRect.right + marginWidth / 2
                : leftMargin / 2

            const anchorY = Number.isFinite(position.anchorY) ? position.anchorY : position.y
            const idealTop = anchorY - measuredHeight / 2
            const clampedTop = Math.max(topSafe, Math.min(vh - bottomSafe - measuredHeight, idealTop))

            node.style.left = `${Math.round(centerX - width / 2)}px`
            node.style.top = `${Math.round(clampedTop)}px`
            node.style.visibility = 'visible'
            node.dataset.ready = 'true'
            return
        }

        // Narrow desktop fallback: anchor cleanly without clipping
        const width = Math.min(300, vw - 24)
        node.style.width = `${width}px`
        node.style.maxHeight = `${maxHeight}px`

        const measuredHeight = Math.min(node.offsetHeight || 140, maxHeight)
        const pad = 12
        const baseX = side === 'right' ? Math.min(vw - pad - width / 2, position.x + 140) : Math.max(pad + width / 2, position.x - 140)
        const left = Math.max(pad, Math.min(vw - pad - width, baseX - width / 2))
        const fitsAbove = position.y - measuredHeight - 20 >= topSafe
        const top = fitsAbove
            ? position.y - measuredHeight - 20
            : Math.min(vh - bottomSafe - measuredHeight, position.y + 24)

        node.style.left = `${Math.round(left)}px`
        node.style.top = `${Math.round(Math.max(topSafe, top))}px`
        node.style.visibility = 'visible'
        node.dataset.ready = 'true'
    }, [position, side])

    const isReflection = kind === 'reflection'
    const label = isReflection ? 'تدبر' : 'ملاحظة'
    const icon = isReflection ? 'bi-lightbulb-fill' : 'bi-sticky-fill'
    const titleClass = isReflection ? 'text-info' : 'text-warning'
    const textClass = isReflection ? 'text-light' : 'text-white-50'
    const borderAccent = isReflection ? 'rgba(56, 189, 248, 0.38)' : 'rgba(228, 184, 74, 0.42)'

    return (
        <div
            ref={cardRef}
            className={`ann-side-card ann-side-card--${side} font-uuthmanic`}
            style={{
                borderColor: borderAccent,
                visibility: 'hidden'
            }}
        >
            {items.map((text, i) => (
                <div
                    key={`${kind}-${i}`}
                    className={i < items.length - 1 ? 'mb-2 pb-2' : ''}
                    style={i < items.length - 1 ? { borderBottom: '1px solid rgba(255,255,255,0.08)' } : undefined}
                >
                    <div className={`${titleClass} small fw-bold mb-1`}>
                        <i className={`bi ${icon} me-1`}></i>
                        {label} {items.length > 1 ? i + 1 : ''}:
                    </div>
                    <div className={`${textClass} small`} style={{ whiteSpace: 'pre-wrap', lineHeight: '1.7' }}>
                        {text}
                    </div>
                </div>
            ))}
        </div>
    )
}

function AnnotationTooltip({ allAnnotations, position, visible }) {
    if (!visible || !allAnnotations || allAnnotations.length === 0) return null

    const reflections = allAnnotations.map(a => a.reflection).filter(Boolean)
    const notes = allAnnotations.map(a => a.notes).filter(Boolean)

    if (reflections.length === 0 && notes.length === 0) return null

    const sig = position?.signature || allAnnotations.map(a => a.id).sort().join('|')

    return ReactDOM.createPortal(
        <>
            <style>{`
                .ann-side-card {
                    position: fixed;
                    top: -9999px;
                    left: -9999px;
                    z-index: 999999;
                    overflow-y: auto;
                    background: rgba(18, 20, 32, 0.96);
                    border: 1px solid rgba(184, 155, 94, 0.45);
                    border-radius: 0.65rem;
                    padding: 0.85rem 0.95rem;
                    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);
                    backdrop-filter: blur(10px);
                    pointer-events: none;
                    direction: rtl;
                    will-change: opacity, transform;
                }
                .ann-side-card--right[data-ready="true"] {
                    animation: annSlideInRight 190ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
                }
                .ann-side-card--left[data-ready="true"] {
                    animation: annSlideInLeft 190ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
                }
                @keyframes annSlideInRight {
                    from {
                        opacity: 0;
                        transform: translate3d(12px, 0, 0);
                    }
                    to {
                        opacity: 1;
                        transform: translate3d(0, 0, 0);
                    }
                }
                @keyframes annSlideInLeft {
                    from {
                        opacity: 0;
                        transform: translate3d(-12px, 0, 0);
                    }
                    to {
                        opacity: 1;
                        transform: translate3d(0, 0, 0);
                    }
                }
            `}</style>
            {notes.length > 0 && (
                <SideCard
                    key={`notes-${sig}`}
                    kind="notes"
                    items={notes}
                    position={position}
                    side="right"
                />
            )}
            {reflections.length > 0 && (
                <SideCard
                    key={`refl-${sig}`}
                    kind="reflection"
                    items={reflections}
                    position={position}
                    side="left"
                />
            )}
        </>,
        document.body
    )
}

export default AnnotationTooltip
