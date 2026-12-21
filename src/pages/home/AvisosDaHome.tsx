import { useNavigate } from 'react-router-dom';
import { dismissDepartures } from '../../services/catalogDeparturesService';
import type { Traduzir } from './types';

interface AvisosDaHomeProps {
    t: Traduzir;
    convidarTmdb: boolean;
    onDispensarTmdb: () => void;
    expiryBanner: number | null;
    onAdiarExpiracao: () => void;
    departures: { id: string; name: string }[];
    onLimparSaidas: () => void;
}

/** Os três avisos do topo da Home: convite da chave TMDB, lista expirando e títulos que saíram. */
export function AvisosDaHome({ t, convidarTmdb, onDispensarTmdb, expiryBanner, onAdiarExpiracao, departures, onLimparSaidas }: AvisosDaHomeProps) {
    const navigate = useNavigate();
    return (
        <>
        {convidarTmdb && (
            <div style={{
                display: 'flex', alignItems: 'center', gap: 12,
                background: 'rgba(var(--ns-accent-rgb), 0.10)',
                border: '1px solid rgba(var(--ns-accent-rgb), 0.35)',
                borderRadius: 12, padding: '12px 16px', marginBottom: 18,
                fontSize: 13, position: 'relative', zIndex: 1
            }}>
                <span style={{ fontSize: 18 }}>🎬</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ display: 'block', color: 'var(--ns-accent)', marginBottom: 2 }}>
                        {t('apiKeys', 'onboardingTitle')}
                    </strong>
                    <span style={{ color: 'rgba(255,255,255,0.72)' }}>
                        {t('apiKeys', 'onboardingText')}
                    </span>
                </div>
                <button
                    onClick={() => navigate('/dashboard/settings?section=apis&onboarding=1')}
                    style={{
                        flexShrink: 0, padding: '8px 16px', borderRadius: 8, border: 'none',
                        background: 'var(--ns-accent)', color: '#0b0b12',
                        fontSize: 13, fontWeight: 700, cursor: 'pointer'
                    }}
                >
                    {t('apiKeys', 'onboardingCta')}
                </button>
                <button
                    onClick={() => onDispensarTmdb()}
                    style={{
                        flexShrink: 0, padding: '8px 12px', borderRadius: 8,
                        border: '1px solid rgba(255,255,255,0.2)', background: 'transparent',
                        color: 'rgba(255,255,255,0.7)', fontSize: 13, cursor: 'pointer'
                    }}
                >
                    {t('apiKeys', 'onboardingDismiss')}
                </button>
            </div>
        )}
        {expiryBanner !== null && (
            <div style={{
                display: 'flex', alignItems: 'center', gap: 10,
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.4)',
                borderRadius: 12, padding: '10px 16px', marginBottom: 18,
                color: '#fcd34d', fontSize: 13, position: 'relative', zIndex: 1
            }}>
                <span>⚠️</span>
                <span style={{ flex: 1 }}>
                    {expiryBanner <= 0
                        ? t('home', 'expiryExpired')
                        : t('home', 'expiryWarn').replace('{days}', String(expiryBanner))}
                </span>
                <button
                    onClick={onAdiarExpiracao}
                    title={t('home', 'expiryDismiss')}
                    style={{ background: 'none', border: 'none', color: '#fcd34d', cursor: 'pointer', fontSize: 14 }}
                >
                    ✕
                </button>
            </div>
        )}
        {departures.length > 0 && (
            <div style={{
                display: 'flex', alignItems: 'center', gap: 10,
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                borderRadius: 12, padding: '10px 16px', marginBottom: 18,
                color: '#fca5a5', fontSize: 13, position: 'relative', zIndex: 1
            }}>
                <span>📉</span>
                <span style={{ flex: 1 }}>
                    {t('home', 'departuresWarn')
                        .replace('{count}', String(departures.length))
                        .replace('{names}', departures.slice(0, 3).map(d => d.name).join(', '))}
                </span>
                <button
                    onClick={() => { dismissDepartures(departures.map(d => d.id)); onLimparSaidas(); }}
                    title={t('home', 'expiryDismiss')}
                    style={{ background: 'none', border: 'none', color: '#fca5a5', cursor: 'pointer', fontSize: 14 }}
                >
                    ✕
                </button>
            </div>
        )}
        </>
    );
}
