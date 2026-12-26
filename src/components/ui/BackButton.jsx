import React from 'react'

const BUILD_COMMIT = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : ''

const BackButton = ({ onClick, label = null, className = '', style = {}, direction = 'right', variant = 'link' }) => {
    // direction: 'right' (default, for RTL back), 'left' (for LTR back), 'up', 'down'
    // icon mapping: right -> arrow-right, left -> arrow-left

    const iconClass = direction === 'left' ? 'bi-arrow-left' : 'bi-arrow-right'

    return (
        <div className={`d-inline-flex align-items-center gap-1 ${className}`}>
            <button
                className={`btn btn-${variant} d-flex align-items-center justify-content-center text-gold hover-scale`}
                onClick={onClick}
                style={{
                    borderRadius: '50%',
                    width: '40px',
                    height: '40px',
                    padding: 0,
                    transition: 'transform 0.2s ease',
                    textDecoration: 'none',
                    opacity: 0.9,
                    ...style
                }}
                title="رجوع"
            >
                <i className={`bi ${iconClass} fs-2 fw-bold`} style={{ filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.5))' }}></i>
                {label && <span className="ms-2 fw-bold">{label}</span>}
            </button>
            {BUILD_COMMIT && (
                <span
                    aria-hidden="true"
                    title={`نسخة الرفع: ${BUILD_COMMIT}`}
                    style={{
                        fontSize: '0.6rem',
                        lineHeight: 1,
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        color: 'rgba(203, 213, 225, 0.34)',
                        letterSpacing: '0.02em',
                        userSelect: 'text',
                        direction: 'ltr',
                        marginTop: '14px'
                    }}
                >
                    {BUILD_COMMIT}
                </span>
            )}
        </div>
    )
}

export default BackButton
