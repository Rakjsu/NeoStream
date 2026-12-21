import type { ContinueWatchingItem, Traduzir } from './types';

interface OfertaDeRetomadaProps {
    t: Traduzir;
    resumeOffer: ContinueWatchingItem;
    onTocar: () => void;
    onDispensar: () => void;
}

/** ⏯️ Toast "retomar ao abrir" (uma vez por sessão). */
export function OfertaDeRetomada({ t, resumeOffer, onTocar, onDispensar }: OfertaDeRetomadaProps) {
    return (
        <div
            style={{
                position: 'fixed',
                right: 24,
                bottom: 24,
                zIndex: 9000,
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
                border: '1px solid rgba(var(--ns-accent-rgb), 0.35)',
                borderRadius: 16,
                padding: '14px 18px',
                maxWidth: 440,
                boxShadow: '0 16px 48px rgba(0, 0, 0, 0.5)'
            }}
        >
            {resumeOffer.cover && (
                <img
                    src={resumeOffer.cover}
                    alt=""
                    style={{ width: 44, height: 62, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }}
                />
            )}
            <div style={{ minWidth: 0 }}>
                <div style={{ color: '#9ca3af', fontSize: 12 }}>{t('home', 'resumeOpenTitle')}</div>
                <div style={{ color: 'white', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {resumeOffer.name}
                </div>
            </div>
            <button
                onClick={onTocar}
                style={{
                    border: 'none',
                    borderRadius: 10,
                    padding: '10px 16px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))',
                    color: 'white',
                    flexShrink: 0
                }}
            >
                ▶ {t('home', 'resumeOpenPlay')}
            </button>
            <button
                onClick={onDispensar}
                aria-label={t('home', 'removeFromContinue')}
                style={{ border: 'none', background: 'transparent', color: '#9ca3af', fontSize: 16, cursor: 'pointer', flexShrink: 0 }}
            >
                ✕
            </button>
        </div>
    );
}
