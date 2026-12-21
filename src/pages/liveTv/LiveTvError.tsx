import { textoDoErroDeLista } from '../../services/xtreamLoginError';
import { useLanguage } from '../../services/languageService';

type Traduzir = ReturnType<typeof useLanguage>['t'];

interface LiveTvErrorProps {
    t: Traduzir;
    error: string;
    /** Refaz as DUAS buscas (streams e categorias), nesta ordem. */
    onRetry: () => void;
}

/** Tela de erro da TV ao vivo, com o botão de tentar de novo. */
export function LiveTvError({ t, error, onRetry }: LiveTvErrorProps) {
    return (
        <div style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '40px 20px',
            background: 'linear-gradient(135deg, #0a0a0f 0%, #0d0d15 50%, #0a0f1a 100%)',
            position: 'relative',
            overflow: 'hidden'
        }}>
            {/* Animated Background */}
            <div style={{
                position: 'absolute',
                width: '400px',
                height: '400px',
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(239, 68, 68, 0.2) 0%, transparent 70%)',
                filter: 'blur(80px)',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                animation: 'pulse 4s ease-in-out infinite'
            }} />

            {/* Content */}
            <div style={{
                position: 'relative',
                zIndex: 1,
                textAlign: 'center',
                maxWidth: '400px'
            }}>
                {/* Icon */}
                <div style={{
                    width: '80px',
                    height: '80px',
                    background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.2) 0%, rgba(239, 68, 68, 0.1) 100%)',
                    borderRadius: '20px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 24px',
                    border: '1px solid rgba(239, 68, 68, 0.3)'
                }}>
                    <span style={{ fontSize: '36px' }}>📡</span>
                </div>

                {/* Title */}
                <h2 style={{
                    fontSize: '24px',
                    fontWeight: 600,
                    color: 'white',
                    margin: '0 0 8px 0'
                }}>{t('login', 'loadChannelsError')}</h2>

                {/* Error Message */}
                <p style={{
                    fontSize: '14px',
                    color: 'rgba(255,255,255,0.5)',
                    margin: '0 0 8px 0'
                }}>{t('login', 'connectionErrorDetails')}</p>

                <p style={{
                    fontSize: '13px',
                    color: '#f87171',
                    margin: '0 0 32px 0',
                    padding: '12px 16px',
                    background: 'rgba(239, 68, 68, 0.1)',
                    borderRadius: '8px',
                    border: '1px solid rgba(239, 68, 68, 0.2)'
                }}>{textoDoErroDeLista(error, t)}</p>

                {/* Retry Button — refaz as DUAS buscas, nesta ordem:
                    `fetchStreams` limpa o `error` na entrada e o
                    `fetchCategories` só escreve depois do await, então
                    invertido o erro de categorias seria apagado. */}
                <button
                    onClick={onRetry}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '14px 28px',
                        background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                        border: 'none',
                        borderRadius: '12px',
                        color: 'white',
                        fontSize: '15px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        boxShadow: '0 8px 32px rgba(239, 68, 68, 0.3)',
                        transition: 'all 0.3s ease'
                    }}
                    onMouseOver={(e) => {
                        e.currentTarget.style.transform = 'translateY(-2px)';
                        e.currentTarget.style.boxShadow = '0 12px 40px rgba(239, 68, 68, 0.4)';
                    }}
                    onMouseOut={(e) => {
                        e.currentTarget.style.transform = 'translateY(0)';
                        e.currentTarget.style.boxShadow = '0 8px 32px rgba(239, 68, 68, 0.3)';
                    }}
                >
                    <span>🔄</span>
                    {t('profile', 'tryAgain') || 'Tentar novamente'}
                </button>
            </div>

            <style>{`
                    @keyframes pulse {
                        0%, 100% { opacity: 0.5; transform: translate(-50%, -50%) scale(1); }
                        50% { opacity: 0.8; transform: translate(-50%, -50%) scale(1.1); }
                    }
                `}</style>
        </div>
    );
}
