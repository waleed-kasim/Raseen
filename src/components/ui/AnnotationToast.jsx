import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom'

const AnnotationToast = ({ annotations, onClose }) => {
    const [isVisible, setIsVisible] = useState(false)

    useEffect(() => {
        requestAnimationFrame(() => setIsVisible(true))

        const timer = setTimeout(() => {
            setIsVisible(false)
            setTimeout(onClose, 260)
        }, 4500)

        return () => clearTimeout(timer)
    }, [onClose])

    if (!annotations || annotations.length === 0) return null

    const reflections = annotations.map(a => a.reflection).filter(Boolean)
    const notes = annotations.map(a => a.notes).filter(Boolean)

    if (reflections.length === 0 && notes.length === 0) return null

    return ReactDOM.createPortal(
        <div
            className={`annotation-toast-container ${isVisible ? 'show' : ''}`}
            onClick={onClose}
            style={{
                position: 'fixed',
                top: '50%',
                left: '50%',
                transform: isVisible
                    ? 'translate(-50%, -50%) scale(1)'
                    : 'translate(-50%, -46%) scale(0.96)',
                zIndex: 999999,
                width: 'min(90vw, 340px)',
                maxHeight: '60vh',
                overflowY: 'auto',
                pointerEvents: 'auto',
                direction: 'rtl'
            }}
        >
            <div
                className="rounded-3 shadow-lg p-3"
                style={{
                    backgroundColor: 'rgba(18, 20, 32, 0.97)',
                    border: '1px solid rgba(184, 155, 94, 0.5)',
                    backdropFilter: 'blur(12px)',
                    boxShadow: '0 14px 40px rgba(0, 0, 0, 0.75)'
                }}
            >
                {reflections.map((refl, i) => (
                    <div
                        key={`refl-${i}`}
                        className={i < reflections.length - 1 || notes.length > 0 ? 'mb-2 pb-2' : ''}
                        style={(i < reflections.length - 1 || notes.length > 0) ? { borderBottom: '1px solid rgba(255,255,255,0.08)' } : undefined}
                    >
                        <div className="text-info small fw-bold mb-1">
                            <i className="bi bi-lightbulb-fill me-1"></i>
                            تدبر {reflections.length > 1 ? i + 1 : ''}:
                        </div>
                        <div className="text-light small" style={{ whiteSpace: 'pre-wrap', lineHeight: '1.7' }}>
                            {refl}
                        </div>
                    </div>
                ))}

                {notes.map((note, i) => (
                    <div
                        key={`note-${i}`}
                        className={i < notes.length - 1 ? 'mb-2 pb-2' : ''}
                        style={i < notes.length - 1 ? { borderBottom: '1px solid rgba(255,255,255,0.08)' } : undefined}
                    >
                        <div className="text-warning small fw-bold mb-1">
                            <i className="bi bi-sticky-fill me-1"></i>
                            ملاحظة {notes.length > 1 ? i + 1 : ''}:
                        </div>
                        <div className="text-white-50 small" style={{ whiteSpace: 'pre-wrap', lineHeight: '1.7' }}>
                            {note}
                        </div>
                    </div>
                ))}
            </div>
            <style>{`
                .annotation-toast-container {
                    opacity: 0;
                    transition: opacity 0.25s ease, transform 0.25s ease;
                }
                .annotation-toast-container.show {
                    opacity: 1;
                }
            `}</style>
        </div>,
        document.body
    )
}

export default AnnotationToast
