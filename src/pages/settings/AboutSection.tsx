import { useState } from 'react';
import { useLanguage } from '../../services/languageService';
import { bootProfiler } from '../../services/bootProfiler';
import { LegalModal } from './LegalModal';

export function AboutSection() {
    const { t } = useLanguage();

    // Legal modals
    const [showTermsModal, setShowTermsModal] = useState(false);
    const [showPrivacyModal, setShowPrivacyModal] = useState(false);

    return (
        <>
            <div className="section-card">
                <div className="section-header">
                    <div className="section-icon" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)' }}>ℹ️</div>
                    <div>
                        <h2>{t('about', 'title')}</h2>
                        <p>{t('about', 'description')}</p>
                    </div>
                </div>

                {/* ⏱️ Item 20: tempo do último boot até a Home */}
                {(() => {
                    const profile = bootProfiler.getLast();
                    const homeMs = profile?.marks?.homeReady;
                    if (!homeMs) return null;
                    return (
                        <p style={{ fontSize: 12, opacity: 0.7, margin: '0 0 12px' }}>
                            ⏱️ {t('about', 'bootTime').replace('{ms}', String(homeMs))}
                        </p>
                    );
                })()}
                <div className="about-content">
                    <div className="app-logo">
                        <svg width="80" height="80" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                            <defs>
                                <linearGradient id="logoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" style={{ stopColor: 'var(--ns-accent)' }} />
                                    <stop offset="100%" style={{ stopColor: 'var(--ns-accent-grad-to)' }} />
                                </linearGradient>
                            </defs>
                            <path d="M 10,10 L 10,90 L 90,50 Z" fill="none" stroke="url(#logoGrad)" strokeWidth="6" strokeLinejoin="round" />
                            <rect x="35" y="35" width="6" height="30" fill="url(#logoGrad)" rx="3" />
                            <rect x="45" y="25" width="6" height="50" fill="url(#logoGrad)" rx="3" />
                            <rect x="55" y="40" width="6" height="20" fill="url(#logoGrad)" rx="3" />
                        </svg>
                    </div>
                    <h3 className="app-name">NeoStream</h3>
                    <p className="app-version">{t('about', 'version')} {__APP_VERSION__}</p>
                    <p className="app-description">
                        {t('about', 'appDescription')}
                    </p>
                    <div className="about-links">
                        <button
                            onClick={() => setShowTermsModal(true)}
                            className="about-link"
                        >
                            📄 {t('about', 'termsOfUse')}
                        </button>
                        <button
                            onClick={() => setShowPrivacyModal(true)}
                            className="about-link"
                        >
                            🔒 {t('about', 'privacyPolicy')}
                        </button>
                        <a href="mailto:suporte@neostream.app" className="about-link">💬 {t('about', 'support')}</a>
                    </div>
                </div>
            </div>

            {showTermsModal && <LegalModal doc="termos" onClose={() => setShowTermsModal(false)} />}
            {showPrivacyModal && <LegalModal doc="privacidade" onClose={() => setShowPrivacyModal(false)} />}
        </>
    );
}
