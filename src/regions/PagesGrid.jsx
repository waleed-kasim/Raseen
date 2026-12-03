import React from 'react'
import { StorageService } from '../services/storage'

const PagesGrid = ({ 
    pages, 
    memorizedIds, 
    onTogglePage, 
    showQualityColors = false, 
    normalizedRatings = {} 
}) => {
    return (
        <div className="pages-grid d-flex flex-wrap gap-3 p-3 justify-content-center">
            {pages.map(page => {
                const isMemorized = memorizedIds.has(page.id)
                const ratingData = isMemorized && showQualityColors ? (normalizedRatings[page.id] || null) : null

                // الأنماط الديناميكية حسب وضع العرض
                let background = 'linear-gradient(135deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.02) 100%)'
                let color = 'var(--text-muted)'
                let border = '1px solid rgba(255,255,255,0.1)'
                let boxShadow = 'none'
                let isNeon = false

                if (isMemorized) {
                    if (showQualityColors && ratingData) {
                        background = ratingData.background
                        color = ratingData.color
                        border = ratingData.border
                        boxShadow = ratingData.boxShadow
                        isNeon = ratingData.isNeon
                    } else {
                        // النمط الافتراضي للمحفوظ عند تعطيل وضع الجودة
                        background = 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)'
                        color = '#fff'
                        border = 'none'
                        boxShadow = '0 4px 12px rgba(34, 197, 94, 0.3)'
                    }
                }

                return (
                    <div
                        key={page.id}
                        onClick={() => onTogglePage(page.id)}
                        className={`page-square d-flex align-items-center justify-content-center shadow-sm position-relative ${isNeon ? 'neon-glow-10' : ''}`}
                        style={{
                            width: 'var(--page-grid-size, 60px)',
                            height: 'var(--page-grid-size, 60px)',
                            borderRadius: '12px',
                            cursor: 'pointer',
                            fontSize: '1.1rem',
                            fontWeight: isMemorized ? 'bold' : '500',
                            background,
                            color,
                            border,
                            boxShadow,
                            transition: 'all 0.25s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
                            userSelect: 'none',
                            overflow: (showQualityColors && isMemorized) ? 'visible' : 'hidden'
                        }}
                    >
                        {/* حاوية داخلية مقصوصة الحواف (overflow: hidden) لحصر اللمعة داخل المربع ومنع تسربها للخارج */}
                        <div 
                            className="page-square-inner-effects"
                            style={{
                                position: 'absolute',
                                inset: 0,
                                borderRadius: 'inherit',
                                overflow: 'hidden',
                                pointerEvents: 'none',
                                zIndex: 1
                            }}
                        >
                            {/* لمعة النيون الحصرية للتقييم 10 - محصورة تماماً داخل حدود المربع */}
                            {isMemorized && showQualityColors && isNeon && (
                                <div className="neon-shimmer-effect"></div>
                            )}

                            {/* تأثير اللمعة العادي عند تعطيل وضع الجودة */}
                            {isMemorized && !showQualityColors && (
                                <div
                                    style={{
                                        position: 'absolute',
                                        top: 0,
                                        left: 0,
                                        right: 0,
                                        bottom: 0,
                                        background: 'linear-gradient(45deg, transparent 40%, rgba(255,255,255,0.2) 50%, transparent 60%)',
                                        width: '200%',
                                    }}
                                    className="shine-effect"
                                ></div>
                            )}
                        </div>

                        {/* الرقم العائم فوق المربع بمحور Y (من 0 إلى 10) - مخصص ليتسع ويكبر على البيسي */}
                        {showQualityColors && isMemorized && ratingData && (
                            <div
                                className="floating-page-score position-absolute d-flex align-items-center justify-content-center"
                                style={{
                                    top: '-11px',
                                    left: '50%',
                                    transform: 'translateX(-50%)',
                                    zIndex: 15,
                                    backgroundColor: ratingData.badgeBg,
                                    color: ratingData.badgeText,
                                    border: `1.5px solid ${ratingData.badgeBorder}`,
                                    boxShadow: isNeon 
                                        ? '0 0 10px rgba(56, 189, 248, 0.85)' 
                                        : '0 2px 6px rgba(0, 0, 0, 0.6)',
                                    pointerEvents: 'none'
                                }}
                                title={`التقييم المسوى: ${ratingData.displayScore} / 10\n(تقييم الصفحة: ${ratingData.pageScore?.toFixed(1)} | العوامل الأخرى: ${ratingData.otherScore?.toFixed(1)})`}
                            >
                                {ratingData.displayScore}
                            </div>
                        )}

                        {/* علامة الصفحة المشتركة بين سورتين */}
                        {StorageService.getPageChunks(page.pageNumber).length > 1 && (
                            <div className="composite-page-badge"></div>
                        )}

                        {/* رقم الصفحة */}
                        <span style={{ zIndex: 2, textShadow: isMemorized ? '0 1px 2px rgba(0,0,0,0.4)' : 'none' }}>
                            {page.pageNumber}
                        </span>
                    </div>
                )
            })}
        </div>
    )
}

export default PagesGrid
