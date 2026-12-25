import ReactDOM from 'react-dom'

function MutashabihahHoverHint({ target }) {
    if (!target) return null

    const top = Math.max(8, target.top - 26)
    const left = Math.max(54, Math.min(window.innerWidth - 54, target.centerX))

    return ReactDOM.createPortal(
        <div
            className="mutashabihah-rc-hint"
            style={{
                position: 'fixed',
                top,
                left,
                transform: 'translateX(-50%)',
                zIndex: 999998,
                pointerEvents: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '2px 7px',
                borderRadius: '999px',
                background: 'rgba(18, 20, 32, 0.94)',
                border: '1px solid rgba(184, 155, 94, 0.5)',
                color: '#e6d3a3',
                fontSize: '0.68rem',
                lineHeight: 1.2,
                boxShadow: '0 4px 14px rgba(0, 0, 0, 0.45)',
                backdropFilter: 'blur(6px)',
                direction: 'rtl',
                whiteSpace: 'nowrap'
            }}
        >
            <svg width="11" height="14" viewBox="0 0 12 16" fill="none" aria-hidden="true">
                <rect x="1" y="1" width="10" height="14" rx="5" stroke="rgba(230,211,163,0.75)" strokeWidth="1.2" />
                <path d="M6 1V7H11V6C11 3.23858 8.76142 1 6 1Z" fill="#e4b84a" />
                <line x1="1" y1="7" x2="11" y2="7" stroke="rgba(230,211,163,0.55)" strokeWidth="1" />
                <line x1="6" y1="1" x2="6" y2="7" stroke="rgba(230,211,163,0.55)" strokeWidth="1" />
            </svg>
            <span>متشابهة</span>
        </div>,
        document.body
    )
}

export default MutashabihahHoverHint
