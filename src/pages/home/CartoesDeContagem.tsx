import type { Traduzir } from './types';

interface CartoesDeContagemProps {
    t: Traduzir;
    loading: boolean;
    isKidsProfile: boolean;
    canaisCarregando: boolean;
    filteredCounts: { live: number | null; vod: number; series: number };
}

/** Os três cartões de contagem do topo (canais, filmes, séries). */
export function CartoesDeContagem({ t, loading, isKidsProfile, canaisCarregando, filteredCounts }: CartoesDeContagemProps) {
    return (
        <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '16px',
            marginBottom: '32px',
            maxWidth: '700px'
        }
        }>
            {/* Live TV Card */}
            <a href="#/dashboard/live" style={{
                background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.15) 0%, rgba(239, 68, 68, 0.05) 100%)',
                borderRadius: '16px',
                padding: '20px',
                border: '1px solid rgba(239, 68, 68, 0.2)',
                textDecoration: 'none',
                transition: 'all 0.3s ease',
                cursor: 'pointer'
            }}
                onMouseEnter={(e) => {
                    e.currentTarget.style.transform = 'translateY(-4px)';
                    e.currentTarget.style.boxShadow = '0 20px 40px rgba(239, 68, 68, 0.2)';
                }}
                onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'translateY(0)';
                    e.currentTarget.style.boxShadow = 'none';
                }}>
                <div style={{ fontSize: '28px', marginBottom: '8px' }}>📺</div>
                <div style={{ fontSize: '24px', fontWeight: '700', color: 'white', marginBottom: '2px' }}>
                    {loading || (isKidsProfile && canaisCarregando)
                        ? '...'
                        : (filteredCounts.live === null ? '—' : filteredCounts.live.toLocaleString())}
                </div>
                <div style={{ fontSize: '12px', color: 'rgba(239, 68, 68, 0.9)', fontWeight: '600' }}>
                    {t('home', 'channels')}
                </div>
            </a>

            {/* VOD Card */}
            <a href="#/dashboard/vod" style={{
                background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.15) 0%, rgba(59, 130, 246, 0.05) 100%)',
                borderRadius: '16px',
                padding: '20px',
                border: '1px solid rgba(59, 130, 246, 0.2)',
                textDecoration: 'none',
                transition: 'all 0.3s ease',
                cursor: 'pointer'
            }}
                onMouseEnter={(e) => {
                    e.currentTarget.style.transform = 'translateY(-4px)';
                    e.currentTarget.style.boxShadow = '0 20px 40px rgba(59, 130, 246, 0.2)';
                }}
                onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'translateY(0)';
                    e.currentTarget.style.boxShadow = 'none';
                }}>
                <div style={{ fontSize: '28px', marginBottom: '8px' }}>🎬</div>
                <div style={{ fontSize: '24px', fontWeight: '700', color: 'white', marginBottom: '2px' }}>
                    {loading ? '...' : filteredCounts.vod.toLocaleString()}
                </div>
                <div style={{ fontSize: '12px', color: 'rgba(59, 130, 246, 0.9)', fontWeight: '600' }}>
                    {t('home', 'movies')}
                </div>
            </a>

            {/* Series Card */}
            <a href="#/dashboard/series" style={{
                background: 'linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.15) 0%, rgba(var(--ns-accent-rgb), 0.05) 100%)',
                borderRadius: '16px',
                padding: '20px',
                border: '1px solid rgba(var(--ns-accent-rgb), 0.2)',
                textDecoration: 'none',
                transition: 'all 0.3s ease',
                cursor: 'pointer'
            }}
                onMouseEnter={(e) => {
                    e.currentTarget.style.transform = 'translateY(-4px)';
                    e.currentTarget.style.boxShadow = '0 20px 40px rgba(var(--ns-accent-rgb), 0.2)';
                }}
                onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'translateY(0)';
                    e.currentTarget.style.boxShadow = 'none';
                }}>
                <div style={{ fontSize: '28px', marginBottom: '8px' }}>📺</div>
                <div style={{ fontSize: '24px', fontWeight: '700', color: 'white', marginBottom: '2px' }}>
                    {loading ? '...' : filteredCounts.series.toLocaleString()}
                </div>
                <div style={{ fontSize: '12px', color: 'rgba(var(--ns-accent-rgb), 0.9)', fontWeight: '600' }}>
                    {t('home', 'seriesCount')}
                </div>
            </a>
        </div>
    );
}
