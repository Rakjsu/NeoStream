import type { MovieData, Traduzir } from './types';

interface RoletaDaHomeProps {
    t: Traduzir;
    rouletteItem: MovieData | null;
    semFilmes: boolean;
    onSortear: () => void;
    onAbrir: (filme: MovieData) => void;
}

/** 🎰 Roleta por gosto: sorteia um filme não visto. */
export function RoletaDaHome({ t, rouletteItem, semFilmes, onSortear, onAbrir }: RoletaDaHomeProps) {
    return (
        <div style={{ marginTop: 40, position: 'relative', zIndex: 1 }}>
            <h2 style={{ fontSize: '16px', fontWeight: '600', color: 'white', marginBottom: '16px' }}>
                🎰 {t('home', 'rouletteTitle')}
            </h2>
            {rouletteItem ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                    <div
                        onClick={() => onAbrir(rouletteItem)}
                        style={{ display: 'flex', alignItems: 'center', gap: 14, cursor: 'pointer', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(var(--ns-accent-rgb), 0.35)', borderRadius: 12, padding: '12px 18px', maxWidth: 480 }}
                    >
                        {rouletteItem.stream_icon && (
                            <img
                                src={rouletteItem.stream_icon}
                                alt=""
                                style={{ width: 52, height: 74, objectFit: 'cover', borderRadius: 8 }}
                                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                            />
                        )}
                        <div style={{ color: 'white', fontSize: 15, fontWeight: 600 }}>{rouletteItem.name}</div>
                    </div>
                    <button
                        onClick={onSortear}
                        style={{ padding: '10px 18px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.25)', background: 'transparent', color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                    >
                        🎲 {t('home', 'rouletteSpin')}
                    </button>
                </div>
            ) : (
                <button
                    onClick={onSortear}
                    disabled={semFilmes}
                    style={{ padding: '12px 22px', borderRadius: 10, border: '1px solid rgba(var(--ns-accent-rgb), 0.45)', background: 'rgba(var(--ns-accent-rgb), 0.15)', color: 'white', fontSize: 14, fontWeight: 600, cursor: semFilmes ? 'default' : 'pointer' }}
                >
                    🎲 {t('home', 'rouletteSpin')}
                </button>
            )}
        </div>
    );
}
