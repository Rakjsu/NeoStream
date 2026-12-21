import type { MutableRefObject } from 'react';
import type { ContinueWatchingItem, MovieData, SeriesData, Traduzir } from './types';

export interface ContextoDoCard {
    t: Traduzir;
    /** Ids de TODAS as séries seguidas com episódio novo (selo "Novo Ep!"). */
    updatedSeriesIds: Set<string>;
    framePreviewTimer: MutableRefObject<ReturnType<typeof setTimeout> | null>;
    setFramePreview: (p: { url: string; time: number; x: number; y: number } | null) => void;
    handleContentClick: (
        contentId: string,
        contentType: 'series' | 'movie',
        name: string,
        cover: string,
        rating?: string
    ) => Promise<void>;
}

function formatProgress(t: Traduzir, currentTime: number, duration: number) {
    const remaining = Math.max(0, duration - currentTime);
    const minutes = Math.floor(remaining / 60);
    if (minutes < 60) return `${minutes} ${t('home', 'minRemaining')}`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${hours}h ${mins}min ${t('home', 'hRemaining').replace('h ', '')}`;
}

/**
 * Card de conteúdo com preview no hover - SEM estado, pra não re-renderizar.
 * Função simples (NÃO componente): é chamada inline pela fileira.
 */
export function renderContentCard(ctx: ContextoDoCard, { item, type, showProgress = false, rating, onRemove, key }: {
    key: string;
    item: ContinueWatchingItem | SeriesData | MovieData;
    type: 'continue' | 'series' | 'movie';
    showProgress?: boolean;
    rating?: string;
    onRemove?: () => void;
}) {
    const { t, updatedSeriesIds, framePreviewTimer, setFramePreview, handleContentClick } = ctx;
    const isContinue = type === 'continue';
    const continueItem = item as ContinueWatchingItem;
    const seriesItem = item as SeriesData;
    const movieItem = item as MovieData;
    // Selo "Novo Ep!": só série (id de filme é outro espaço no provedor).
    const hasNewEpisode = isContinue && continueItem.type === 'series' && updatedSeriesIds.has(continueItem.id);

    const cover = isContinue ? continueItem.cover :
        type === 'series' ? seriesItem.cover :
            (movieItem.cover || movieItem.stream_icon);
    const name = isContinue ? continueItem.name :
        type === 'series' ? seriesItem.name : movieItem.name;


    const itemRating = rating || (type === 'series' ? seriesItem.rating : movieItem.rating);

    const progress = isContinue && continueItem.type === 'movie'
        ? continueItem.movieProgress?.progress
        : undefined;

    return (
        <div
            key={key}
            className="content-card"
            onMouseEnter={(e) => {
                if (!isContinue || continueItem.type !== 'movie' || !continueItem.movieProgress) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const savedTime = continueItem.movieProgress.currentTime;
                const movieId = continueItem.id;
                if (framePreviewTimer.current) clearTimeout(framePreviewTimer.current);
                framePreviewTimer.current = setTimeout(async () => {
                    const urlResult = await window.ipcRenderer.invoke('streams:get-vod-url', { streamId: movieId, container: 'mp4' })
                        .catch(() => null) as { success?: boolean; url?: string } | null;
                    if (urlResult?.success && urlResult.url) {
                        setFramePreview({ url: urlResult.url, time: savedTime, x: rect.right + 10, y: rect.top });
                    }
                }, 600);
            }}
            onMouseLeave={() => {
                if (framePreviewTimer.current) clearTimeout(framePreviewTimer.current);
                framePreviewTimer.current = null;
                setFramePreview(null);
            }}
            style={{
                position: 'relative',
                minWidth: 160,
                maxWidth: 160,
                borderRadius: '12px',
                overflow: 'visible',
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                flexShrink: 0
            }}
        >
            {/* ✕: tira do continuar assistindo OU bane das recomendações */}
            {onRemove && (
                <button
                    className="remove-btn"
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onRemove?.();
                    }}
                    style={{
                        position: 'absolute',
                        top: -8,
                        right: -8,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: 'rgba(239, 68, 68, 0.9)',
                        border: 'none',
                        color: 'white',
                        fontSize: 14,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 150
                    }}
                    title={isContinue ? t('home', 'removeFromContinue') : t('home', 'dontRecommend')}
                >
                    ✕
                </button>
            )}

            <div
                onClick={() => {
                    const contentId = isContinue ? continueItem.id :
                        type === 'series' ? String(seriesItem.series_id) : String(movieItem.stream_id);
                    const contentType = isContinue ? continueItem.type :
                        (type === 'series' ? 'series' : 'movie');
                    handleContentClick(contentId, contentType, name, cover, itemRating);
                }}
                style={{
                    textDecoration: 'none',
                    display: 'block',
                    cursor: 'pointer'
                }}
            >
                <div style={{
                    aspectRatio: '2/3',
                    borderRadius: '12px 12px 0 0',
                    position: 'relative',
                    background: 'linear-gradient(135deg, rgba(30,30,50,1) 0%, rgba(50,50,80,1) 100%)',
                    overflow: 'hidden'
                }}>
                    {/* Image with native lazy loading */}
                    <img
                        src={cover}
                        alt={name}
                        loading="lazy"
                        style={{
                            position: 'absolute',
                            inset: 0,
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover'
                        }}
                    />

                    {/* Hover Preview Overlay */}
                    <div
                        className="preview-overlay"
                        style={{
                            position: 'absolute',
                            inset: 0,
                            background: 'linear-gradient(180deg, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0.95) 100%)',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'flex-end',
                            padding: 12,
                            borderRadius: '12px 12px 0 0'
                        }}>
                        {/* Play button */}
                        <div className="play-btn" style={{
                            position: 'absolute',
                            top: '40%',
                            left: '50%',
                            transform: 'translate(-50%, -50%) scale(0)',
                            width: 48,
                            height: 48,
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 18,
                            color: 'white',
                            boxShadow: '0 4px 20px rgba(var(--ns-accent-rgb), 0.5)',
                            cursor: 'pointer'
                        }}>▶</div>

                        {/* Rating badge */}
                        {itemRating && (
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4,
                                marginBottom: 6
                            }}>
                                <span style={{ fontSize: 12 }}>⭐</span>
                                <span style={{
                                    fontSize: 12,
                                    fontWeight: 600,
                                    color: '#fbbf24'
                                }}>{itemRating}</span>
                            </div>
                        )}

                        {/* Type and time info */}
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <div style={{
                                display: 'inline-flex',
                                padding: '3px 8px',
                                background: type === 'series' || (isContinue && continueItem.type === 'series')
                                    ? 'rgba(var(--ns-accent-rgb), 0.8)'
                                    : 'rgba(59, 130, 246, 0.8)',
                                borderRadius: 4,
                                fontSize: 10,
                                fontWeight: 600,
                                color: 'white'
                            }}>
                                {type === 'series' || (isContinue && continueItem.type === 'series') ? t('home', 'series') : t('home', 'movie')}
                            </div>
                            {isContinue && continueItem.movieProgress && (
                                <div style={{
                                    display: 'inline-flex',
                                    padding: '3px 8px',
                                    background: 'rgba(16, 185, 129, 0.8)',
                                    borderRadius: 4,
                                    fontSize: 10,
                                    fontWeight: 600,
                                    color: 'white'
                                }}>
                                    {formatProgress(t, continueItem.movieProgress.currentTime, continueItem.movieProgress.duration)}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Progress bar for continue watching */}
                    {showProgress && progress !== undefined && (
                        <div style={{
                            position: 'absolute',
                            bottom: 0,
                            left: 0,
                            right: 0,
                            height: 4,
                            background: 'rgba(0, 0, 0, 0.6)'
                        }}>
                            <div style={{
                                height: '100%',
                                width: `${progress}%`,
                                background: 'linear-gradient(90deg, var(--ns-accent), var(--ns-accent-grad-to))',
                                borderRadius: 2
                            }} />
                        </div>
                    )}

                    {/* Series episode info */}
                    {isContinue && continueItem.type === 'series' && continueItem.progress && (
                        <div style={{
                            position: 'absolute',
                            bottom: 8,
                            left: 8,
                            right: 8,
                            background: 'rgba(0, 0, 0, 0.85)',
                            borderRadius: 6,
                            padding: '5px 8px',
                            fontSize: 10,
                            fontWeight: 600,
                            color: 'white'
                        }}>
                            T{continueItem.progress.lastWatchedSeason} E{continueItem.progress.lastWatchedEpisode}
                        </div>
                    )}

                    {/* New Episode badge */}
                    {hasNewEpisode && (
                        <div style={{
                            position: 'absolute',
                            top: 8,
                            right: 8,
                            background: 'linear-gradient(135deg, #10b981, #059669)',
                            borderRadius: 4,
                            padding: '4px 8px',
                            fontSize: 9,
                            fontWeight: 700,
                            color: 'white',
                            textTransform: 'uppercase',
                            animation: 'pulse 2s infinite'
                        }}>
                            {t('home', 'newEpisode')}
                        </div>
                    )}
                </div>
                <div style={{
                    padding: '10px 12px',
                    background: 'linear-gradient(180deg, rgba(15, 15, 35, 0.9) 0%, rgba(15, 15, 35, 1) 100%)',
                    borderRadius: '0 0 12px 12px'
                }}>
                    <div style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'white',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                    }}>{name}</div>
                </div>
            </div>
        </div>
    );
}
