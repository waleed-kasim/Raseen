import React, { useEffect, useState } from 'react'

const FirstTimeModal = ({ onClose }) => {
    const [isVisible, setIsVisible] = useState(false)

    useEffect(() => {
        // Small delay for animation
        setTimeout(() => setIsVisible(true), 100)
    }, [])

    const handleClose = () => {
        setIsVisible(false)
        setTimeout(onClose, 300)
    }

    return (
        <div className={`modal-overlay ${isVisible ? 'fade-in' : 'fade-out'}`} style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            zIndex: 10050, // Higher than TutorialOverlay
            background: 'rgba(0,0,0,0.85)',
            backdropFilter: 'blur(5px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
        }}>
            <div className={`card border-0 shadow-lg text-center ${isVisible ? 'slide-up' : ''}`} style={{
                background: 'linear-gradient(145deg, #1a1a2e, #16213e)',
                border: '1px solid var(--gold)',
                borderRadius: '20px',
                maxWidth: '450px',
                width: '100%',
                boxShadow: '0 0 50px rgba(212, 175, 55, 0.2)',
                transform: isVisible ? 'translateY(0)' : 'translateY(20px)',
                transition: 'all 0.3s ease-out'
            }}>
                <div className="card-body p-4 position-relative">
                    {/* Decorative Header */}
                    <div className="position-absolute top-0 start-50 translate-middle" style={{
                        width: '60px', height: '60px',
                        background: 'var(--bg-dark)',
                        borderRadius: '50%',
                        border: '1px solid var(--gold)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 4px 15px rgba(0,0,0,0.5)'
                    }}>
                        <i className="bi bi-info-circle-fill text-gold fs-2"></i>
                    </div>

                    <h4 className="fw-bold text-white mt-4 mb-4" style={{ fontFamily: 'var(--font-quran)' }}>تنبيه هام</h4>

                    <div className="alert alert-warning bg-opacity-10 border-warning text-warning mb-4" role="alert">
                        <i className="bi bi-exclamation-triangle me-2"></i>
                        هذه نسخة تجريبية
                    </div>

                    <div className="text-light mb-4" dir="rtl" style={{ textAlign: 'right', lineHeight: '1.75', fontSize: '0.98rem' }}>
                        <p className="mb-2">
                            هذه نسخة تجريبية من تطبيق <strong>رصين</strong>، يرجى الانتباه للملاحظات التالية:
                        </p>
                        <ul className="mb-2" style={{ listStyleType: 'disc', paddingRight: '1.25rem', paddingLeft: 0, textAlign: 'right' }}>
                            <li className="mb-1">
                                قد يظهر رسم بعض الكلمات غير دقيق في أحد الخطوط بينما يظهر بشكل صحيح في خط آخر (يمكنك التبديل بين الخطوط من إعدادات العرض).
                            </li>
                            <li className="mb-1">
                                ميزة <strong>التسميع الصوتي</strong> تجريبية؛ دقتها ما زالت محدودة ولا ترصد أحكام التجويد.
                            </li>
                        </ul>
                        <p className="mb-0 text-muted small">
                            في حال وجود أي ملاحظات أو أخطاء برمجية، يرجى التواصل معنا عبر الوسائل التالية:
                        </p>
                    </div>

                    <div className="bg-dark rounded-3 p-3 mb-4 border border-secondary">
                        <div className="text-center mb-3">
                            <span className="text-gold fw-bold ltr" style={{ fontSize: '1.2rem', letterSpacing: '1px' }}>0788644248</span>
                        </div>
                        <div className="d-flex justify-content-center gap-2">
                            <a href="https://wa.me/962788644248" target="_blank" rel="noreferrer" className="btn btn-sm btn-success rounded-pill flex-grow-1">
                                <i className="bi bi-whatsapp me-1"></i> واتساب
                            </a>
                        </div>
                    </div>

                    <button
                        className="btn btn-gold w-100 py-2 fw-bold shadow-gold rounded-pill"
                        onClick={handleClose}
                    >
                        فهمت، ابدأ التطبيق
                    </button>
                </div>
            </div>
        </div>
    )
}

export default FirstTimeModal
