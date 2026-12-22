import type { Traduzir } from './types';

const FUNDO_PADRAO = 'rgba(255, 255, 255, 0.05)';

/** Grade de atalhos do acesso rápido. */
export function AcessoRapido({ t, infantil }: { t: Traduzir; infantil: boolean }) {
    // Destino, emoji, texto e a cor de fundo no hover de cada atalho.
    const ATALHOS = [
        { href: '#/dashboard/live', emoji: '🔴', rotulo: t('home', 'liveTV'), hover: 'rgba(255, 255, 255, 0.1)' },
        { href: '#/dashboard/vod', emoji: '🎥', rotulo: t('home', 'movies'), hover: 'rgba(255, 255, 255, 0.1)' },
        { href: '#/dashboard/series', emoji: '📺', rotulo: t('home', 'seriesCount'), hover: 'rgba(255, 255, 255, 0.1)' },
        { href: '#/dashboard/my-list?tab=watchLater', emoji: '🔖', rotulo: t('home', 'myList'), hover: 'rgba(16, 185, 129, 0.15)' },
        { href: '#/dashboard/my-list?tab=favorites', emoji: '❤️', rotulo: t('home', 'favorites'), hover: 'rgba(239, 68, 68, 0.15)' },
        // Downloads é a mesma pasta para todos os perfis: some no infantil.
        ...(infantil ? [] : [{ href: '#/dashboard/downloads', emoji: '📥', rotulo: t('home', 'downloaded'), hover: 'rgba(6, 182, 212, 0.15)' }]),
        { href: '#/dashboard/settings', emoji: '⚙️', rotulo: t('home', 'settings'), hover: 'rgba(255, 255, 255, 0.1)' },
    ];
    return (
        <div style={{ marginTop: 40 }}>
            <h2 style={{
                fontSize: '16px',
                fontWeight: '600',
                color: 'white',
                marginBottom: '16px'
            }}>
                {t('home', 'quickAccess')}
            </h2>
            <div style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${ATALHOS.length}, 1fr)`,
                gap: '12px',
                maxWidth: '900px'
            }}>
                {ATALHOS.map(atalho => (
                    <a key={atalho.href} href={atalho.href} style={{
                        background: FUNDO_PADRAO,
                        borderRadius: '10px',
                        padding: '16px',
                        textAlign: 'center',
                        textDecoration: 'none',
                        border: '1px solid rgba(255, 255, 255, 0.1)',
                        transition: 'all 0.2s'
                    }}
                        onMouseEnter={(e) => e.currentTarget.style.background = atalho.hover}
                        onMouseLeave={(e) => e.currentTarget.style.background = FUNDO_PADRAO}
                    >
                        <div style={{ fontSize: '24px', marginBottom: '6px' }}>{atalho.emoji}</div>
                        <div style={{ color: 'white', fontSize: '12px', fontWeight: '500' }}>{atalho.rotulo}</div>
                    </a>
                ))}
            </div>
        </div>
    );
}

/** Rodapé com a versão do app. */
export function RodapeDaHome() {
    return (
        <div style={{
            marginTop: '60px',
            paddingTop: '20px',
            borderTop: '1px solid rgba(255, 255, 255, 0.05)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            color: 'rgba(156, 163, 175, 0.5)',
            fontSize: '11px'
        }}>
            <span>NeoStream IPTV</span>
            <span>v{__APP_VERSION__}</span>
        </div>
    );
}
