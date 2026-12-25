import { useEffect, useLayoutEffect, useRef } from 'react'

/**
 * True 2D Sliding-Leaf Mode Transition (zero blank box, zero 3D, zero flash).
 *
 * Uses exact on-screen clones of the real page cards:
 * - flip -> twopage: right/single page stays crisp and glides from center to the right spread slot
 *   while the underlying BookPageFlip left page reveals cleanly underneath once mounted.
 * - twopage -> flip: right page stays crisp and glides from the right spread slot to center
 *   while the left page smoothly tucks underneath it.
 */
function ModeMorphFrame({ active, direction, rightClone, leftClone, fromRightRect, toRightRect, fromLeftRect, toLeftRect, onDone }) {
    const overlayRef = useRef(null)
    const rightSlotRef = useRef(null)
    const leftSlotRef = useRef(null)
    const onDoneRef = useRef(onDone)

    useEffect(() => {
        onDoneRef.current = onDone
    }, [onDone])

    useLayoutEffect(() => {
        const overlay = overlayRef.current
        const rightSlot = rightSlotRef.current
        const leftSlot = leftSlotRef.current
        if (!active || !overlay || !rightSlot || !rightClone || !fromRightRect || !toRightRect) return

        // Clear any previous clones and mount exact visual snapshots
        rightSlot.innerHTML = ''
        rightSlot.appendChild(rightClone)
        if (leftSlot) {
            leftSlot.innerHTML = ''
            if (leftClone) leftSlot.appendChild(leftClone)
        }

        const isToTwo = direction === 'to-two'

        // Frame 0: snap synchronously to exact on-screen starting geometry BEFORE first paint
        overlay.style.transition = 'none'
        overlay.style.opacity = '1'

        rightSlot.style.transition = 'none'
        rightSlot.style.left = `${Math.round(fromRightRect.left)}px`
        rightSlot.style.top = `${Math.round(fromRightRect.top)}px`
        rightSlot.style.width = `${Math.round(fromRightRect.width)}px`
        rightSlot.style.height = `${Math.round(fromRightRect.height)}px`
        rightSlot.style.transform = 'translate3d(0, 0, 0)'

        if (leftSlot && leftClone && fromLeftRect && toLeftRect) {
            leftSlot.style.transition = 'none'
            leftSlot.style.display = 'block'
            leftSlot.style.left = `${Math.round(fromLeftRect.left)}px`
            leftSlot.style.top = `${Math.round(fromLeftRect.top)}px`
            leftSlot.style.width = `${Math.round(fromLeftRect.width)}px`
            leftSlot.style.height = `${Math.round(fromLeftRect.height)}px`
            leftSlot.style.opacity = isToTwo ? '0' : '1'
            leftSlot.style.transform = 'translate3d(0, 0, 0)'
        } else if (leftSlot) {
            leftSlot.style.display = 'none'
        }

        // Force style commit so the browser glides cleanly from frame 0 -> target
        void rightSlot.offsetWidth

        const ease = '380ms cubic-bezier(0.22, 1, 0.36, 1)'
        const dxRight = Math.round(toRightRect.left - fromRightRect.left)
        const dyRight = Math.round(toRightRect.top - fromRightRect.top)
        rightSlot.style.transition = `transform ${ease}, width ${ease}, height ${ease}`
        rightSlot.style.transform = `translate3d(${dxRight}px, ${dyRight}px, 0)`
        rightSlot.style.width = `${Math.round(toRightRect.width)}px`
        rightSlot.style.height = `${Math.round(toRightRect.height)}px`

        if (leftSlot && leftClone && fromLeftRect && toLeftRect) {
            const dxLeft = Math.round(toLeftRect.left - fromLeftRect.left)
            const dyLeft = Math.round(toLeftRect.top - fromLeftRect.top)
            leftSlot.style.transition = `transform ${ease}, opacity 280ms ease-out`
            leftSlot.style.transform = `translate3d(${dxLeft}px, ${dyLeft}px, 0)`
            leftSlot.style.opacity = isToTwo ? '1' : '0'
        }

        // Wait until the glide completes AND (for twopage) StPageFlip portals are actually mounted
        let finished = false
        let rafPoll = 0
        let settleTimer = 0
        let doneTimer = 0
        const startTime = performance.now()

        const beginUncover = () => {
            if (finished) return
            finished = true
            overlay.style.transition = 'opacity 140ms ease-out'
            overlay.style.opacity = '0'
            doneTimer = setTimeout(() => {
                onDoneRef.current?.()
            }, 160)
        }

        const waitForReady = () => {
            if (finished) return
            const elapsed = performance.now() - startTime
            const targetMounted = isToTwo
                ? Boolean(overlay.parentElement?.querySelector('.stf-book-container .two-page-card'))
                : Boolean(overlay.parentElement?.querySelector('.smart-review-card-width'))

            if (elapsed >= 390 && (targetMounted || elapsed >= 680)) {
                beginUncover()
                return
            }
            rafPoll = requestAnimationFrame(waitForReady)
        }

        settleTimer = setTimeout(waitForReady, 390)

        return () => {
            finished = true
            cancelAnimationFrame(rafPoll)
            clearTimeout(settleTimer)
            clearTimeout(doneTimer)
        }
    }, [active, direction, rightClone, leftClone, fromRightRect, toRightRect, fromLeftRect, toLeftRect])

    if (!active) return null

    return (
        <div
            ref={overlayRef}
            aria-hidden="true"
            style={{
                position: 'absolute',
                inset: 0,
                zIndex: 45,
                pointerEvents: 'none',
                overflow: 'hidden',
                opacity: 1,
            }}
        >
            {/* Left companion leaf (tucks under right leaf when closing to 1 page) */}
            <div
                ref={leftSlotRef}
                style={{
                    position: 'absolute',
                    zIndex: 1,
                    overflow: 'hidden',
                    willChange: 'transform, opacity',
                    boxSizing: 'border-box',
                }}
            />
            {/* Primary/Right anchor leaf (always on top, stays crisp & readable throughout) */}
            <div
                ref={rightSlotRef}
                style={{
                    position: 'absolute',
                    zIndex: 2,
                    overflow: 'hidden',
                    willChange: 'transform, width, height',
                    boxSizing: 'border-box',
                }}
            />
        </div>
    )
}

export default ModeMorphFrame
