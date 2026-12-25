import React, { forwardRef, useImperativeHandle } from 'react'
import { useReviewNavigation } from '../../../hooks/useReviewNavigation'
import HorizontalCarousel from './HorizontalCarousel'
import BookPageFlip from './BookPageFlip'
import VerticalList from './VerticalList'

const ReviewEngine = forwardRef(({
    pages,
    initialIndex = 0,
    viewMode = 'horizontal', // 'horizontal' | 'vertical'
    renderPage,
    onIndexChange,
    onBeforeIndexChange,
    className,
    style
}, ref) => {

    const {
        currentIndex,
        setCurrentIndex,
        goToNext,
        goToPrev,
        visiblePages
    } = useReviewNavigation({ pages, initialIndex })

    const verticalRef = React.useRef(null)

    // Expose interaction methods to parent
    useImperativeHandle(ref, () => ({
        goToNext,
        goToPrev,
        jumpTo: (index) => {
            setCurrentIndex(index)
            if (viewMode === 'vertical') {
                verticalRef.current?.jumpTo(index)
            }
        },
        currentIndex
    }))

    // Use a ref to track if we've already done the initial mount trigger
    const initialIndexRef = React.useRef(initialIndex)
    const prevViewModeRef = React.useRef(viewMode)
    const isModeOrIndexJump = viewMode !== prevViewModeRef.current || initialIndex !== initialIndexRef.current
    const activeIndex = isModeOrIndexJump ? initialIndex : currentIndex

    // Notify parent of index changes (only when not jumping due to mode/initialIndex switch)
    React.useEffect(() => {
        if (!isModeOrIndexJump && onIndexChange && currentIndex !== initialIndexRef.current) {
            onIndexChange(currentIndex)
        }
    }, [currentIndex, onIndexChange, isModeOrIndexJump])

    // Sync refs and internal index cleanly when parent switches viewMode or initialIndex
    React.useEffect(() => {
        const modeChanged = viewMode !== prevViewModeRef.current
        const idxChanged = initialIndex !== initialIndexRef.current
        prevViewModeRef.current = viewMode
        initialIndexRef.current = initialIndex
        if (modeChanged || idxChanged) {
            setCurrentIndex(initialIndex)
        }
    }, [initialIndex, viewMode, setCurrentIndex])

    if (viewMode === 'vertical') {
        return (
            <VerticalList
                ref={verticalRef}
                pages={pages}
                currentIndex={activeIndex}
                onPageChange={setCurrentIndex}
                renderPage={renderPage}
            />
        )
    }

    if (viewMode === 'bookflip') {
        return (
            <BookPageFlip
                currentIndex={activeIndex}
                visiblePages={visiblePages}
                onBeforePageChange={onBeforeIndexChange}
                onPageChange={(dir) => {
                    if (dir === 'next') goToNext()
                    if (dir === 'prev') goToPrev()
                }}
                renderPage={renderPage}
                className={className}
                style={style}
            />
        )
    }

    return (
        <HorizontalCarousel
            currentIndex={activeIndex}
            visiblePages={visiblePages}
            onBeforePageChange={onBeforeIndexChange}
            onPageChange={(dir) => {
                if (dir === 'next') goToNext()
                if (dir === 'prev') goToPrev()
            }}
            renderPage={renderPage}
            className={className}
            style={style}
        />
    )
})

export default ReviewEngine
