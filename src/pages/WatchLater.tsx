import { useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { watchLaterService, type WatchLaterItem } from '../services/watchLater';
import { fetchTraktWatchlist } from '../services/traktService';
import { matchCatalogByTitles } from '../services/personSearchHelpers';
import { castResolvedQueue, type CastQueueItem } from '../services/castQueue';
import { ContentDetailModal } from '../components/ContentDetailModal';
import AsyncVideoPlayer from '../components/AsyncVideoPlayer';
import { ResumeModal } from '../components/ResumeModal';
import { ConfirmClear } from '../components/ConfirmClear';
import { watchProgressService } from '../services/watchProgressService';
import { movieProgressService } from '../services/movieProgressService';
import { useLanguage } from '../services/languageService';

export function WatchLater() {
    const [items, setItems] = useState<WatchLaterItem[]>(() => watchLaterService.getAll());
    // 🖐️ Índice sendo arrastado (só na aba 'all', onde índice = posição real).
    const dragIndexRef = useRef<number | null>(null);
    const [removingId, setRemovingId] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<'all' | 'movies' | 'series'>('all');
    // ⭐ Item B2-4: importa a watchlist do Trakt cruzando com o catálogo.
    const [traktImporting, setTraktImporting] = useState(false);
    const [traktMsg, setTraktMsg] = useState('');
    const importFromTrakt = () => {
        if (traktImporting) return;
        setTraktImporting(true);
        setTraktMsg('');
        void (async () => {
            try {
                const wishlist = await fetchTraktWatchlist();
                if (wishlist.length === 0) {
                    setTraktMsg(t('watchLater', 'traktEmpty'));
                    return;
                }
                const [moviesRes, seriesRes] = await Promise.all([
                    window.ipcRenderer.invoke('streams:get-vod', {}) as Promise<{ success?: boolean; data?: { stream_id: number; name: string; stream_icon?: string }[] }>,
                    window.ipcRenderer.invoke('streams:get-series', {}) as Promise<{ success?: boolean; data?: { series_id: number; name: string; cover?: string }[] }>,
                ]);
                let added = 0;
                for (const wish of wishlist) {
                    if (wish.kind === 'movie') {
                        const match = matchCatalogByTitles(moviesRes?.data ?? [], [wish.title], 1)[0];
                        if (match && !watchLaterService.has(String(match.stream_id), 'movie')) {
                            if (watchLaterService.add({ id: String(match.stream_id), type: 'movie', name: match.name, cover: match.stream_icon || '' }, { skipTrakt: true })) added++;
                        }
                    } else {
                        const match = matchCatalogByTitles(seriesRes?.data ?? [], [wish.title], 1)[0];
                        if (match && !watchLaterService.has(String(match.series_id), 'series')) {
                            if (watchLaterService.add({ id: String(match.series_id), type: 'series', name: match.name, cover: match.cover || '' }, { skipTrakt: true })) added++;
                        }
                    }
                }
                setItems(watchLaterService.getAll());
                setTraktMsg(added > 0
                    ? t('watchLater', 'traktImported').replace('{n}', String(added))
                    : t('watchLater', 'traktNoMatch'));
            } catch {
                setTraktMsg(t('watchLater', 'traktFail'));
            } finally {
                setTraktImporting(false);
            }
        })();
    };
    const navigate = useNavigate();
    const { t } = useLanguage();

    // Modal and player states
    const [selectedContent, setSelectedContent] = useState<{
        id: string;
        type: 'series' | 'movie';
        name: string;
        cover: string;
    } | null>(null);
    const [playingContent, setPlayingContent] = useState<{
        id: string;
        type: 'series' | 'movie';
        name: string;
        season?: number;
        episode?: number;
        resumeTime?: number;
    } | null>(null);
    const [showResumeModal, setShowResumeModal] = useState(false);
    const [pendingPlay, setPendingPlay] = useState<{
        id: string;
        type: 'series' | 'movie';
        name: string;
        season?: number;
        episode?: number;
        currentTime: number;
        duration: number;
    } | null>(null);

    const loadItems = useCallback(() => {
        setItems(watchLaterService.getAll());
    }, []);

    const removeItem = useCallback((id: string, type: 'series' | 'movie') => {
        setRemovingId(`${type}-${id}`);
        setTimeout(() => {
            watchLaterService.remove(id, type);
            loadItems();
            setRemovingId(null);
        }, 300);
    }, [loadItems]);

    const getMovieProgress = (movieId: string) => {
        return movieProgressService.getMoviePositionById(movieId);
    };

    const formatRemainingTime = (currentTime: number, duration: number) => {
        const remaining = Math.max(0, duration - currentTime);
        const minutes = Math.floor(remaining / 60);
        if (minutes < 60) return `${minutes} ${t('home', 'minRemaining')}`;
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        return `${hours}h ${mins}min ${t('home', 'hRemaining').replace('h ', '')}`;
    };

    const handleItemClick = (item: WatchLaterItem) => {
        setSelectedContent({
            id: item.id,
            type: item.type,
            name: item.name,
            cover: item.cover || ''
        });
    };

    const [confirmarLimpeza, setConfirmarLimpeza] = useState(false);
    const fecharConfirmacao = useCallback(() => setConfirmarLimpeza(false), []);
    const clearAll = () => {
        watchLaterService.clear();
        setConfirmarLimpeza(false);
        loadItems();
    };

    const movies = items.filter(item => item.type === 'movie');
    const series = items.filter(item => item.type === 'series');

    // Cast the movie queue to the first Chromecast found (QUEUE_LOAD). Each
    // movie's play URL is resolved via IPC (works for Xtream, M3U, Stalker).
    const [castingQueue, setCastingQueue] = useState(false);
    const [castMessage, setCastMessage] = useState<string | null>(null);
    const castQueue = useCallback(async () => {
        setCastingQueue(true);
        setCastMessage(t('watchLater', 'castResolving'));
        try {
            // Best-effort subtitle per movie (few items here) so the cast queue
            // carries legendas, same as the single-item cast. Failures skip.
            const { autoFetchSubtitle } = await import('../services/subtitleService');
            const queue: CastQueueItem[] = [];
            for (const movie of movies) {
                const res = await window.ipcRenderer.invoke('streams:get-vod-url', { streamId: movie.id, container: 'mp4' })
                    .catch(() => null) as { success: boolean; url?: string } | null;
                if (!res?.success || !res.url) continue;
                let subtitleVtt: string | undefined;
                let subtitleLanguage: string | undefined;
                try {
                    const sub = await autoFetchSubtitle({ title: movie.name });
                    if (sub?.vttContent) { subtitleVtt = sub.vttContent; subtitleLanguage = sub.language; }
                } catch { /* best-effort: cast without subtitle */ }
                queue.push({ url: res.url, title: movie.name, subtitleVtt, subtitleLanguage });
            }

            const result = await castResolvedQueue(queue);
            if (result.status === 'no-device') setCastMessage(t('watchLater', 'castNoDevice'));
            else if (result.status === 'empty') setCastMessage(t('watchLater', 'castNoUrls'));
            else if (result.status === 'ok') setCastMessage(
                t('watchLater', 'castQueued').replace('{n}', String(result.count)).replace('{device}', result.deviceName));
            else setCastMessage(t('watchLater', 'castError'));
        } finally {
            setCastingQueue(false);
            setTimeout(() => setCastMessage(null), 6000);
        }
    }, [movies, t]);

    const displayItems = activeTab === 'all' ? items :
        activeTab === 'movies' ? movies : series;

    // Empty State
    if (items.length === 0) {
        return (
            <>
                <style>{watchLaterStyles}</style>
                <div className="watchlater-page">
                    <div className="watchlater-backdrop" />
                    <div className="empty-state">
                        <div className="empty-icon-container">
                            <div className="empty-icon">🔖</div>
                            <div className="empty-icon-glow" />
                        </div>
                        <h2 className="empty-title">{t('watchLater', 'emptyTitle')}</h2>
                        <p className="empty-text">
                            {t('watchLater', 'emptyText')} <strong>{t('watchLater', 'emptyButton')}</strong>
                        </p>
                        <div className="empty-suggestions">
                            <button
                                className="suggestion-btn"
                                onClick={() => navigate('/dashboard/vod')}
                            >
                                <span>🎬</span>
                                <span>{t('watchLater', 'exploreMovies')}</span>
                            </button>
                            <button
                                className="suggestion-btn"
                                onClick={() => navigate('/dashboard/series')}
                            >
                                <span>📺</span>
                                <span>{t('watchLater', 'exploreSeries')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            </>
        );
    }

    return (
        <>
            <style>{watchLaterStyles}</style>
            <div className="watchlater-page">
                <div className="watchlater-backdrop" />

                {/* Header */}
                <header className="watchlater-header">
                    <div className="header-title">
                        <div className="title-icon">🔖</div>
                        <div>
                            <h1>{t('watchLater', 'title')}</h1>
                            <p className="subtitle">{items.length} {items.length === 1 ? t('watchLater', 'itemSaved') : t('watchLater', 'itemsSaved')}</p>
                        </div>
                    </div>

                    <div className="header-actions">
                        {movies.length > 0 && (
                            <button className="clear-all-btn" onClick={() => void castQueue()} disabled={castingQueue}>
                                <span>📡</span>
                                <span>{castingQueue ? t('watchLater', 'castingQueue') : t('watchLater', 'castQueue')}</span>
                            </button>
                        )}
                        {items.length > 0 && (
                            <button className="clear-all-btn" onClick={() => setConfirmarLimpeza(true)}>
                                <span>🗑️</span>
                                <span>{t('watchLater', 'clearAll')}</span>
                            </button>
                        )}
                    </div>
                    {castMessage && (
                        <div style={{ position: 'absolute', top: 12, right: 12, background: 'rgba(0,0,0,0.85)', padding: '8px 14px', borderRadius: 8, fontSize: 13, zIndex: 5 }}>
                            {castMessage}
                        </div>
                    )}
                </header>

                {/* Tabs */}
                <div className="tabs-container">
                    <button
                        className={`tab ${activeTab === 'all' ? 'active' : ''}`}
                        onClick={() => setActiveTab('all')}
                    >
                        <span className="tab-icon">📋</span>
                        <span>{t('watchLater', 'all')}</span>
                        <span className="tab-count">{items.length}</span>
                    </button>
                    <button
                        className={`tab ${activeTab === 'movies' ? 'active' : ''}`}
                        onClick={() => setActiveTab('movies')}
                    >
                        <span className="tab-icon">🎬</span>
                        <span>{t('watchLater', 'movies')}</span>
                        <span className="tab-count">{movies.length}</span>
                    </button>
                    <button
                        className={`tab ${activeTab === 'series' ? 'active' : ''}`}
                        onClick={() => setActiveTab('series')}
                    >
                        <span className="tab-icon">📺</span>
                        <span>{t('watchLater', 'series')}</span>
                        <span className="tab-count">{series.length}</span>
                    </button>
                </div>

                {/* Content Grid */}
                <div className="content-scroll">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                        <button
                            onClick={importFromTrakt}
                            disabled={traktImporting}
                            style={{ padding: '8px 14px', borderRadius: 10, border: '1px solid rgba(237, 28, 36, 0.5)', background: 'rgba(237, 28, 36, 0.15)', color: 'white', fontSize: 13, fontWeight: 600, cursor: traktImporting ? 'wait' : 'pointer' }}
                        >
                            {traktImporting ? '…' : t('watchLater', 'traktImport')}
                        </button>
                        {traktMsg ? <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)' }}>{traktMsg}</span> : null}
                    </div>
                    {displayItems.length === 0 ? (
                        <div className="no-items-message">
                            <p>{activeTab === 'movies' ? t('watchLater', 'noMovies') : t('watchLater', 'noSeries')}</p>
                        </div>
                    ) : (
                        <div className="items-grid">
                            {displayItems.map((item, index) => {
                                const isRemoving = removingId === `${item.type}-${item.id}`;
                                const coverUrl = item.cover?.startsWith('http') ? item.cover : `https://${item.cover}`;
                                const movieProgress = item.type === 'movie' ? getMovieProgress(item.id) : null;
                                const progressPercent = movieProgress ? Math.round((movieProgress.currentTime / movieProgress.duration) * 100) : 0;
                                const seriesProgress = item.type === 'series' ? watchProgressService.getSeriesProgress(item.id, item.name) : null;

                                return (
                                    <div
                                        key={`${item.type}-${item.id}`}
                                        className={`item-card ${isRemoving ? 'removing' : ''}`}
                                        draggable={activeTab === 'all'}
                                        onDragStart={() => { dragIndexRef.current = index; }}
                                        onDragOver={(e) => { if (activeTab === 'all') e.preventDefault(); }}
                                        onDrop={() => {
                                            if (activeTab !== 'all' || dragIndexRef.current === null) return;
                                            setItems(watchLaterService.reorder(dragIndexRef.current, index));
                                            dragIndexRef.current = null;
                                        }}
                                        style={{ animationDelay: `${index * 0.05}s` }}
                                    >
                                        {/* Remove Button */}
                                        <button
                                            className="remove-btn"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                removeItem(item.id, item.type);
                                            }}
                                            title={t('watchLater', 'removeFromList')}
                                        >
                                            <span>✕</span>
                                        </button>

                                        {/* Type Badge */}
                                        <div className={`type-badge ${item.type}`}>
                                            {item.type === 'movie' ? '🎬' : '📺'}
                                        </div>

                                        {/* Poster */}
                                        <div
                                            className="card-poster"
                                            onClick={() => handleItemClick(item)}
                                        >
                                            {item.cover ? (
                                                <img
                                                    src={coverUrl}
                                                    alt={item.name}
                                                    loading="lazy"
                                                />
                                            ) : (
                                                <div className="poster-fallback">
                                                    <span>{item.type === 'movie' ? '🎬' : '📺'}</span>
                                                </div>
                                            )}

                                            {/* Overlay */}
                                            <div className="card-overlay">
                                                <div className="play-icon">▶</div>
                                            </div>

                                            {/* Progress Bar for movies */}
                                            {movieProgress && progressPercent > 0 && (
                                                <div className="card-progress-container">
                                                    <div
                                                        className="card-progress-bar"
                                                        style={{ width: `${progressPercent}%` }}
                                                    />
                                                </div>
                                            )}

                                            {/* Remaining Time Badge (shown on hover) */}
                                            {movieProgress && movieProgress.currentTime > 0 && progressPercent < 95 && (
                                                <div className="remaining-time-badge">
                                                    {formatRemainingTime(movieProgress.currentTime, movieProgress.duration)}
                                                </div>
                                            )}

                                            {/* Series episode info */}
                                            {seriesProgress && (
                                                <div className="episode-badge">
                                                    T{seriesProgress.lastWatchedSeason} E{seriesProgress.lastWatchedEpisode}
                                                </div>
                                            )}
                                        </div>

                                        {/* Card Info */}
                                        <div
                                            className="card-info"
                                            onClick={() => handleItemClick(item)}
                                        >
                                            <h3 className="card-title">{item.name}</h3>
                                            <p className="card-type">
                                                {item.type === 'movie' ? t('watchLater', 'movie') : t('watchLater', 'serie')}
                                            </p>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* Content Detail Modal */}
            {selectedContent && (
                <ContentDetailModal
                    isOpen={!!selectedContent}
                    onClose={() => setSelectedContent(null)}
                    contentId={selectedContent.id}
                    contentType={selectedContent.type}
                    contentData={selectedContent}
                    onPlay={(season, episode) => {
                        if (selectedContent.type === 'series') {
                            const progress = watchProgressService.getEpisodeProgress(
                                selectedContent.id,
                                season || 1,
                                episode || 1
                            );
                            const progressPercent = progress ? Math.round((progress.currentTime / progress.duration) * 100) : 0;

                            if (progress && progress.currentTime > 10 && progressPercent < 95) {
                                setPendingPlay({
                                    id: selectedContent.id,
                                    type: 'series',
                                    name: selectedContent.name,
                                    season: season,
                                    episode: episode,
                                    currentTime: progress.currentTime,
                                    duration: progress.duration
                                });
                                setShowResumeModal(true);
                                setSelectedContent(null);
                            } else {
                                setPlayingContent({
                                    id: selectedContent.id,
                                    type: 'series',
                                    name: selectedContent.name,
                                    season: season,
                                    episode: episode
                                });
                                setSelectedContent(null);
                            }
                        } else {
                            const movieProgress = movieProgressService.getMoviePositionById(selectedContent.id);
                            setPlayingContent({
                                id: selectedContent.id,
                                type: 'movie',
                                name: selectedContent.name,
                                resumeTime: movieProgress?.currentTime || 0
                            });
                            setSelectedContent(null);
                        }
                    }}
                />
            )}

            {/* Video Player */}
            {playingContent && (
                <AsyncVideoPlayer
                    movie={playingContent}
                    buildStreamUrl={async (content) => {
                        const result = await window.ipcRenderer.invoke('auth:get-credentials');
                        if (result.success) {
                                        if (content.type === 'series') {
                                // Episodes + play URL via IPC (Xtream, M3U e Stalker).
                                const infoResult = await window.ipcRenderer.invoke('series:get-info', { seriesId: content.id }) as {
                                    success: boolean;
                                    info?: { episodes?: Record<string, { id: number | string; episode_num: number | string; container_extension?: string }[]> };
                                };
                                const episodes = infoResult.info?.episodes?.[content.season || 1];
                                const episode = episodes?.find(ep => Number(ep.episode_num) === (content.episode || 1));
                                if (episode) {
                                    const urlResult = await window.ipcRenderer.invoke('streams:get-series-url', {
                                        streamId: episode.id,
                                        container: episode.container_extension || 'mp4'
                                    }) as { success: boolean; url?: string };
                                    if (urlResult.success && urlResult.url) return urlResult.url;
                                }
                                throw new Error('Episode not found');
                            } else {
                                // Movie URL via IPC (Xtream, M3U e Stalker).
                                const urlResult = await window.ipcRenderer.invoke('streams:get-vod-url', {
                                    streamId: content.id,
                                    container: 'mp4'
                                }) as { success: boolean; url?: string };
                                if (urlResult.success && urlResult.url) return urlResult.url;
                                throw new Error('Movie not found');
                            }
                        }
                        throw new Error('Credentials not found');
                    }}
                    onClose={() => setPlayingContent(null)}
                    customTitle={playingContent.type === 'series'
                        ? `${playingContent.name} - T${playingContent.season} E${playingContent.episode}`
                        : playingContent.name
                    }
                    seriesId={playingContent.type === 'series' ? playingContent.id : undefined}
                    seasonNumber={playingContent.season}
                    episodeNumber={playingContent.episode}
                    resumeTime={playingContent.resumeTime || null}
                />
            )}

            {/* Resume Modal */}
            {showResumeModal && pendingPlay && (
                <ResumeModal
                    seriesName={pendingPlay.name}
                    seasonNumber={pendingPlay.season || 1}
                    episodeNumber={pendingPlay.episode || 1}
                    currentTime={pendingPlay.currentTime}
                    duration={pendingPlay.duration}
                    onResume={() => {
                        setPlayingContent({
                            id: pendingPlay.id,
                            type: pendingPlay.type,
                            name: pendingPlay.name,
                            season: pendingPlay.season,
                            episode: pendingPlay.episode,
                            resumeTime: pendingPlay.currentTime
                        });
                        setShowResumeModal(false);
                        setPendingPlay(null);
                    }}
                    onRestart={() => {
                        setPlayingContent({
                            id: pendingPlay.id,
                            type: pendingPlay.type,
                            name: pendingPlay.name,
                            season: pendingPlay.season,
                            episode: pendingPlay.episode,
                            resumeTime: 0
                        });
                        setShowResumeModal(false);
                        setPendingPlay(null);
                    }}
                    onCancel={() => {
                        setShowResumeModal(false);
                        setPendingPlay(null);
                    }}
                />
            )}
            <ConfirmClear
                aberto={confirmarLimpeza}
                titulo={t('watchLater', 'clearAll')}
                aoConfirmar={clearAll}
                aoFechar={fecharConfirmacao}
            />
        </>
    );
}

// CSS Styles
const watchLaterStyles = `
/* Page Container */
.watchlater-page {
    position: relative;
    min-height: 100vh;
    padding: 32px;
    overflow-x: hidden;
    background: linear-gradient(135deg, var(--ns-bg-deep) 0%, var(--ns-bg-panel) 50%, var(--ns-bg-tint) 100%);
}

/* Animated Backdrop */
.watchlater-backdrop {
    position: fixed;
    inset: 0;
    background: 
        radial-gradient(ellipse at 20% 20%, rgba(var(--ns-accent-rgb), 0.15) 0%, transparent 50%),
        radial-gradient(ellipse at 80% 80%, rgba(236, 72, 153, 0.1) 0%, transparent 50%),
        radial-gradient(ellipse at 50% 50%, rgba(59, 130, 246, 0.05) 0%, transparent 70%);
    pointer-events: none;
    z-index: 0;
    animation: backdropPulse 8s ease-in-out infinite;
}

@keyframes backdropPulse {
    0%, 100% { opacity: 0.5; }
    50% { opacity: 0.8; }
}

/* Header */
.watchlater-header {
    position: relative;
    z-index: 10;
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 32px;
    animation: fadeInDown 0.5s ease;
}

@keyframes fadeInDown {
    from {
        opacity: 0;
        transform: translateY(-20px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

.header-title {
    display: flex;
    align-items: center;
    gap: 20px;
}

.title-icon {
    font-size: 48px;
    animation: iconBounce 2s ease-in-out infinite;
}

@keyframes iconBounce {
    0%, 100% { transform: translateY(0) rotate(0deg); }
    25% { transform: translateY(-5px) rotate(-5deg); }
    75% { transform: translateY(-5px) rotate(5deg); }
}

.header-title h1 {
    font-size: 42px;
    font-weight: 800;
    color: white;
    letter-spacing: -0.02em;
    background: linear-gradient(135deg, #fff 0%, var(--ns-accent-light) 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
}

.subtitle {
    color: rgba(255, 255, 255, 0.5);
    font-size: 14px;
    margin-top: 4px;
}

.header-actions {
    display: flex;
    gap: 12px;
}

.clear-all-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 20px;
    background: rgba(239, 68, 68, 0.15);
    border: 1px solid rgba(239, 68, 68, 0.3);
    color: #f87171;
    font-size: 14px;
    font-weight: 600;
    border-radius: 12px;
    cursor: pointer;
    transition: all 0.3s ease;
}

.clear-all-btn:hover {
    background: rgba(239, 68, 68, 0.25);
    border-color: rgba(239, 68, 68, 0.5);
    transform: translateY(-2px);
}

/* Tabs */
.tabs-container {
    position: relative;
    z-index: 10;
    display: flex;
    gap: 12px;
    margin-bottom: 32px;
    padding: 8px;
    background: rgba(255, 255, 255, 0.03);
    border-radius: 16px;
    border: 1px solid rgba(255, 255, 255, 0.05);
    animation: fadeIn 0.5s ease 0.1s backwards;
}

.tab {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 24px;
    background: transparent;
    border: none;
    color: rgba(255, 255, 255, 0.6);
    font-size: 15px;
    font-weight: 600;
    border-radius: 12px;
    cursor: pointer;
    transition: all 0.3s ease;
}

.tab:hover {
    color: white;
    background: rgba(255, 255, 255, 0.05);
}

.tab.active {
    background: linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.2) 0%, rgba(var(--ns-accent-grad-to-rgb), 0.2) 100%);
    color: white;
    border: 1px solid rgba(var(--ns-accent-rgb), 0.3);
}

.tab-icon {
    font-size: 18px;
}

.tab-count {
    padding: 4px 10px;
    background: rgba(255, 255, 255, 0.1);
    border-radius: 20px;
    font-size: 12px;
    font-weight: 700;
}

.tab.active .tab-count {
    background: rgba(var(--ns-accent-rgb), 0.4);
}

/* Content Scroll */
.content-scroll {
    position: relative;
    z-index: 10;
}

/* Items Grid */
.items-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 24px;
}

@media (max-width: 768px) {
    .items-grid {
        grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
        gap: 16px;
    }
}

@media (max-width: 480px) {
    .items-grid {
        grid-template-columns: repeat(2, 1fr);
        gap: 12px;
    }
}

/* Item Card */
.item-card {
    position: relative;
    border-radius: 20px;
    overflow: hidden;
    cursor: pointer;
    background: rgba(255, 255, 255, 0.03);
    border: 2px solid transparent;
    transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
    animation: cardSlideIn 0.5s ease backwards;
}

@keyframes cardSlideIn {
    from {
        opacity: 0;
        transform: translateY(30px) scale(0.9);
    }
    to {
        opacity: 1;
        transform: translateY(0) scale(1);
    }
}

.item-card:hover {
    transform: translateY(-10px) scale(1.02);
    border-color: rgba(var(--ns-accent-rgb), 0.5);
    box-shadow: 
        0 25px 50px rgba(0, 0, 0, 0.4),
        0 0 50px rgba(var(--ns-accent-rgb), 0.15);
}

.item-card.removing {
    animation: cardRemove 0.3s ease forwards;
}

@keyframes cardRemove {
    to {
        opacity: 0;
        transform: scale(0.8) translateY(-20px);
    }
}

/* Remove Button */
.remove-btn {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 20;
    width: 36px;
    height: 36px;
    background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
    border: none;
    border-radius: 50%;
    color: white;
    font-size: 16px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transform: scale(0.8);
    transition: all 0.3s ease;
    box-shadow: 0 4px 15px rgba(239, 68, 68, 0.4);
}

.item-card:hover .remove-btn {
    opacity: 1;
    transform: scale(1);
}

.remove-btn:hover {
    transform: scale(1.15) rotate(90deg);
    box-shadow: 0 6px 20px rgba(239, 68, 68, 0.6);
}

/* Type Badge */
.type-badge {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 15;
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 18px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}

.type-badge.movie {
    background: linear-gradient(135deg, #6366f1 0%, #4f46e5 100%);
}

.type-badge.series {
    background: linear-gradient(135deg, #a855f7 0%, #9333ea 100%);
}

/* Card Poster */
.card-poster {
    position: relative;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    background: linear-gradient(135deg, var(--ns-bg-panel) 0%, var(--ns-bg-deep) 100%);
}

.card-poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 0.5s ease;
}

.item-card:hover .card-poster img {
    transform: scale(1.1);
}

.poster-fallback {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, #1e1e3f 0%, var(--ns-bg-deep) 100%);
    font-size: 56px;
}

/* Card Overlay */
.card-overlay {
    position: absolute;
    inset: 0;
    background: linear-gradient(
        to top,
        rgba(0, 0, 0, 0.9) 0%,
        rgba(0, 0, 0, 0.3) 40%,
        transparent 70%
    );
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transition: opacity 0.3s ease;
}

.item-card:hover .card-overlay {
    opacity: 1;
}

.play-icon {
    width: 70px;
    height: 70px;
    background: linear-gradient(135deg, var(--ns-accent) 0%, var(--ns-accent-grad-to) 100%);
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 28px;
    color: white;
    transform: scale(0);
    transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
    box-shadow: 0 8px 30px rgba(var(--ns-accent-rgb), 0.5);
}

.item-card:hover .play-icon {
    transform: scale(1);
}

/* Card Progress Bar */
.card-progress-container {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    height: 4px;
    background: rgba(0, 0, 0, 0.6);
}

.card-progress-bar {
    height: 100%;
    background: linear-gradient(90deg, var(--ns-accent), var(--ns-accent-grad-to));
    transition: width 0.3s ease;
}

/* Remaining Time Badge */
.remaining-time-badge {
    position: absolute;
    top: 50px;
    left: 12px;
    padding: 6px 10px;
    background: rgba(16, 185, 129, 0.9);
    backdrop-filter: blur(4px);
    border-radius: 6px;
    font-size: 11px;
    font-weight: 600;
    color: white;
    opacity: 0;
    transform: translateY(-5px);
    transition: all 0.3s ease;
    box-shadow: 0 4px 12px rgba(16, 185, 129, 0.4);
    z-index: 15;
}

.item-card:hover .remaining-time-badge {
    opacity: 1;
    transform: translateY(0);
}

/* Episode Badge for series */
.episode-badge {
    position: absolute;
    bottom: 8px;
    left: 8px;
    right: 8px;
    background: rgba(0, 0, 0, 0.85);
    border-radius: 6px;
    padding: 5px 8px;
    font-size: 11px;
    font-weight: 600;
    color: white;
    text-align: center;
}

/* Card Info */
.card-info {
    padding: 16px;
    background: linear-gradient(to top, rgba(15, 15, 26, 0.98), rgba(26, 26, 46, 0.9));
}

.card-title {
    font-size: 15px;
    font-weight: 600;
    color: white;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin: 0 0 6px 0;
    transition: color 0.2s ease;
}

.item-card:hover .card-title {
    color: var(--ns-accent-light);
}

.card-type {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.5);
    margin: 0;
    text-transform: uppercase;
    letter-spacing: 0.05em;
}

/* No Items Message */
.no-items-message {
    text-align: center;
    padding: 60px 20px;
    color: rgba(255, 255, 255, 0.5);
    font-size: 16px;
}

/* Empty State */
.empty-state {
    position: relative;
    z-index: 10;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 80vh;
    text-align: center;
    animation: fadeIn 0.6s ease;
}

@keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
}

.empty-icon-container {
    position: relative;
    margin-bottom: 32px;
}

.empty-icon {
    font-size: 100px;
    animation: floatIcon 3s ease-in-out infinite;
}

@keyframes floatIcon {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-15px); }
}

.empty-icon-glow {
    position: absolute;
    bottom: -20px;
    left: 50%;
    transform: translateX(-50%);
    width: 80px;
    height: 20px;
    background: radial-gradient(ellipse, rgba(var(--ns-accent-rgb), 0.4) 0%, transparent 70%);
    border-radius: 50%;
    animation: glowPulse 3s ease-in-out infinite;
}

@keyframes glowPulse {
    0%, 100% { opacity: 0.6; transform: translateX(-50%) scale(1); }
    50% { opacity: 1; transform: translateX(-50%) scale(1.2); }
}

.empty-title {
    font-size: 32px;
    font-weight: 700;
    color: white;
    margin-bottom: 12px;
}

.empty-text {
    color: rgba(255, 255, 255, 0.6);
    font-size: 16px;
    max-width: 400px;
    line-height: 1.6;
    margin-bottom: 32px;
}

.empty-text strong {
    color: var(--ns-accent-light);
}

.empty-suggestions {
    display: flex;
    gap: 16px;
}

.suggestion-btn {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 16px 28px;
    background: linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.15) 0%, rgba(var(--ns-accent-grad-to-rgb), 0.15) 100%);
    border: 1px solid rgba(var(--ns-accent-rgb), 0.3);
    color: white;
    font-size: 15px;
    font-weight: 600;
    border-radius: 14px;
    cursor: pointer;
    transition: all 0.3s ease;
}

.suggestion-btn:hover {
    background: linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.25) 0%, rgba(var(--ns-accent-grad-to-rgb), 0.25) 100%);
    border-color: rgba(var(--ns-accent-rgb), 0.5);
    transform: translateY(-3px);
    box-shadow: 0 10px 30px rgba(var(--ns-accent-rgb), 0.2);
}

.suggestion-btn span:first-child {
    font-size: 20px;
}

/* Responsive */
@media (max-width: 600px) {
    .watchlater-page {
        padding: 20px;
    }

    .watchlater-header {
        flex-direction: column;
        align-items: flex-start;
        gap: 16px;
    }

    .header-title h1 {
        font-size: 32px;
    }

    .title-icon {
        font-size: 36px;
    }

    .tabs-container {
        width: 100%;
        overflow-x: auto;
        padding: 6px;
    }

    .tab {
        padding: 12px 16px;
        font-size: 14px;
        white-space: nowrap;
    }

    .empty-suggestions {
        flex-direction: column;
        width: 100%;
    }

    .suggestion-btn {
        justify-content: center;
    }
}
`;
