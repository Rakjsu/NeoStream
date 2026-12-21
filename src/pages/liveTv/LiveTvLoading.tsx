import { useLanguage } from '../../services/languageService';

type Traduzir = ReturnType<typeof useLanguage>['t'];

/** Tela de carregamento da TV ao vivo (ícone pulsando + cartões fantasma). */
export function LiveTvLoading({ t }: { t: Traduzir }) {
    return (
        <div style={{
            position: 'relative',
            height: '100vh',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center'
        }}>
            {/* Background */}
            <div style={{
                position: 'fixed',
                inset: 0,
                background: 'linear-gradient(135deg, var(--ns-bg-deep) 0%, var(--ns-bg-panel) 50%, var(--ns-bg-tint) 100%)',
                zIndex: 0
            }} />
            <div style={{
                position: 'fixed',
                inset: 0,
                background: `
                        radial-gradient(ellipse at 20% 20%, rgba(59, 130, 246, 0.15) 0%, transparent 50%),
                        radial-gradient(ellipse at 80% 80%, rgba(var(--ns-accent-rgb), 0.1) 0%, transparent 50%)
                    `,
                pointerEvents: 'none',
                zIndex: 0
            }} />

            <style>{`
                    @keyframes tvPulse {
                        0%, 100% { transform: scale(1); opacity: 1; }
                        50% { transform: scale(1.1); opacity: 0.8; }
                    }
                    @keyframes ringExpand {
                        /* The keyframe transform REPLACES the inline one, so the
                           centering translate must ride along — without it the
                           rings anchored top-left and drifted out of the icon. */
                        0% { transform: translate(-50%, -50%) scale(0.8); opacity: 0.8; }
                        100% { transform: translate(-50%, -50%) scale(2); opacity: 0; }
                    }
                    @keyframes shimmerLoad {
                        0% { background-position: -200% 0; }
                        100% { background-position: 200% 0; }
                    }
                    @keyframes fadeInUp {
                        from { opacity: 0; transform: translateY(20px); }
                        to { opacity: 1; transform: translateY(0); }
                    }
                    @keyframes dotPulse {
                        0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; }
                        40% { transform: scale(1); opacity: 1; }
                    }
                `}</style>

            {/* Animated Icon Container */}
            <div style={{
                position: 'relative',
                zIndex: 1,
                marginBottom: '40px'
            }}>
                {/* Expanding Rings */}
                {[0, 1, 2].map((i) => (
                    <div key={i} style={{
                        position: 'absolute',
                        top: '50%',
                        left: '50%',
                        transform: 'translate(-50%, -50%)',
                        width: '100px',
                        height: '100px',
                        borderRadius: '50%',
                        border: '2px solid rgba(59, 130, 246, 0.3)',
                        animation: `ringExpand 2s ease-out infinite`,
                        animationDelay: `${i * 0.5}s`
                    }} />
                ))}

                {/* TV Icon */}
                <div style={{
                    width: '100px',
                    height: '100px',
                    borderRadius: '24px',
                    background: 'linear-gradient(135deg, #3b82f6 0%, var(--ns-accent) 100%)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '48px',
                    boxShadow: '0 20px 60px rgba(59, 130, 246, 0.4)',
                    animation: 'tvPulse 2s ease-in-out infinite'
                }}>
                    📺
                </div>
            </div>

            {/* Loading Text with Dots */}
            <div style={{
                position: 'relative',
                zIndex: 1,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginBottom: '60px',
                animation: 'fadeInUp 0.6s ease-out'
            }}>
                <span style={{
                    fontSize: '18px',
                    fontWeight: '600',
                    color: 'rgba(255, 255, 255, 0.9)',
                    letterSpacing: '0.5px'
                }}>
                    {t('categories', 'loadingChannels')}
                </span>
                <div style={{ display: 'flex', gap: '4px' }}>
                    {[0, 1, 2].map((i) => (
                        <span key={i} style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: '#3b82f6',
                            animation: 'dotPulse 1.4s ease-in-out infinite',
                            animationDelay: `${i * 0.2}s`
                        }} />
                    ))}
                </div>
            </div>

            {/* Skeleton Cards Preview */}
            <div style={{
                position: 'relative',
                zIndex: 1,
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 200px)',
                gap: '16px',
                opacity: 0.5,
                animation: 'fadeInUp 0.6s ease-out 0.2s both'
            }}>
                {[1, 2, 3, 4, 5, 6].map((i) => (
                    <div key={i} style={{
                        background: 'linear-gradient(135deg, rgba(31, 41, 55, 0.6) 0%, rgba(55, 65, 81, 0.4) 100%)',
                        borderRadius: '12px',
                        padding: '12px 16px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        border: '1px solid rgba(255, 255, 255, 0.05)'
                    }}>
                        <div style={{
                            width: '48px',
                            height: '48px',
                            borderRadius: '10px',
                            background: 'linear-gradient(90deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.1) 50%, rgba(255,255,255,0.05) 100%)',
                            backgroundSize: '200% 100%',
                            animation: 'shimmerLoad 1.5s infinite'
                        }} />
                        <div style={{ flex: 1 }}>
                            <div style={{
                                height: '12px',
                                width: '80%',
                                borderRadius: '6px',
                                background: 'linear-gradient(90deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.1) 50%, rgba(255,255,255,0.05) 100%)',
                                backgroundSize: '200% 100%',
                                animation: 'shimmerLoad 1.5s infinite',
                                marginBottom: '8px'
                            }} />
                            <div style={{
                                height: '8px',
                                width: '50%',
                                borderRadius: '4px',
                                background: 'linear-gradient(90deg, rgba(255,255,255,0.03) 0%, rgba(255,255,255,0.06) 50%, rgba(255,255,255,0.03) 100%)',
                                backgroundSize: '200% 100%',
                                animation: 'shimmerLoad 1.5s infinite'
                            }} />
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
