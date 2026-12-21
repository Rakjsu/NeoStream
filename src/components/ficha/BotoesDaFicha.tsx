import type { Dispatch, SetStateAction } from 'react';
import { watchLaterService } from '../../services/watchLater';
import { queueService } from '../../services/queueService';
import { favoritesService } from '../../services/favoritesService';
import { downloadService } from '../../services/downloadService';
import { movieProgressService } from '../../services/movieProgressService';
import { useLanguage } from '../../services/languageService';
import { mobilePushMessageKey } from '../../utils/mobilePushResult';
import { BotaoBaixarDaFicha } from './BotaoBaixarDaFicha';
import type { DadosDoConteudo, SeriesEpisode, TmdbDetails, EstadoDoBotaoBaixar } from './fichaCompartilhado';

interface Props {
    contentId: string;
    contentType: 'series' | 'movie';
    contentData: DadosDoConteudo;
    tmdbDetails: TmdbDetails | null;
    selectedSeason: number;
    selectedEpisode: number;
    episodes: SeriesEpisode[];
    episodeProgressMap: Map<number, { watched: boolean; pct: number }>;
    movieProgress: ReturnType<typeof movieProgressService.getMoviePositionById> | null;
    hasMovieProgress: boolean | null | undefined;
    tocarSelecionado: () => void;
    downloadStatus: EstadoDoBotaoBaixar;
    downloadProgress: number;
    aoClicarEmBaixar: () => Promise<void>;
    avisar: (msg: string) => void;
    setRefresh: Dispatch<SetStateAction<number>>;
}

/** Linha de botões da ficha: tocar, ver depois, fila, baixar, celular, visto e favorito. */
export function BotoesDaFicha({
    contentId, contentType, contentData, tmdbDetails, selectedSeason, selectedEpisode, episodes,
    episodeProgressMap, movieProgress, hasMovieProgress, tocarSelecionado, downloadStatus,
    downloadProgress, aoClicarEmBaixar, avisar, setRefresh,
}: Props) {
    const { t } = useLanguage();
    return (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {/* Play Button */}
            <button
                onClick={tocarSelecionado}
                style={{
                    flex: 1,
                    minWidth: 200,
                    padding: '14px 24px',
                    borderRadius: 12,
                    border: 'none',
                    background: (contentType === 'movie' && downloadService.isDownloaded(contentData.name, 'movie')) ||
                        (contentType === 'series' && downloadService.getOfflineEpisodePath(contentData.name, selectedSeason, selectedEpisode))
                        ? 'linear-gradient(135deg, #06b6d4, #0891b2)'
                        : 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))',
                    color: 'white',
                    fontSize: 15,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 10,
                    boxShadow: (contentType === 'movie' && downloadService.isDownloaded(contentData.name, 'movie')) ||
                        (contentType === 'series' && downloadService.getOfflineEpisodePath(contentData.name, selectedSeason, selectedEpisode))
                        ? '0 8px 24px rgba(6, 182, 212, 0.4)'
                        : '0 8px 24px rgba(var(--ns-accent-rgb), 0.4)',
                    transition: 'all 0.3s'
                }}
                onMouseEnter={e => {
                    e.currentTarget.style.transform = 'translateY(-2px)';
                }}
                onMouseLeave={e => {
                    e.currentTarget.style.transform = 'translateY(0)';
                }}
            >
                <span style={{ fontSize: 18 }}>
                    {(contentType === 'movie' && downloadService.isDownloaded(contentData.name, 'movie')) ||
                        (contentType === 'series' && downloadService.getOfflineEpisodePath(contentData.name, selectedSeason, selectedEpisode))
                        ? '📥' : '▶'}
                </span>
                {contentType === 'series'
                    ? downloadService.getOfflineEpisodePath(contentData.name, selectedSeason, selectedEpisode)
                        ? `${t('contentModal', 'offlineSeason')}${selectedSeason} ${t('contentModal', 'episode')}${selectedEpisode}`
                        : `${(episodeProgressMap.get(selectedEpisode)?.pct ?? 0) > 0 ? t('contentModal', 'continueSeason') : t('contentModal', 'watchSeason')}${selectedSeason} ${t('contentModal', 'episode')}${selectedEpisode}${(episodeProgressMap.get(selectedEpisode)?.pct ?? 0) > 0 ? ` · ${Math.round(episodeProgressMap.get(selectedEpisode)!.pct)}%` : ''}`
                    : downloadService.isDownloaded(contentData.name, 'movie')
                        ? t('contentModal', 'watchOffline')
                        : hasMovieProgress
                            ? `${t('contentModal', 'continueWatching')} · ${Math.round(movieProgress!.progress)}%`
                            : t('contentModal', 'watchMovie')
                }
            </button>

            {/* Watch Later Button */}
            <button
                onClick={() => {
                    if (watchLaterService.has(contentId, contentType)) {
                        watchLaterService.remove(contentId, contentType);
                    } else {
                        watchLaterService.add({
                            id: contentId,
                            type: contentType,
                            name: contentData.name,
                            cover: contentData.cover
                        });
                    }
                    setRefresh(r => r + 1); // Force UI update
                }}
                style={{
                    padding: '14px 20px',
                    borderRadius: 12,
                    border: watchLaterService.has(contentId, contentType)
                        ? '2px solid #10b981'
                        : '2px solid rgba(255, 255, 255, 0.2)',
                    background: watchLaterService.has(contentId, contentType)
                        ? 'rgba(16, 185, 129, 0.2)'
                        : 'rgba(255, 255, 255, 0.08)',
                    color: watchLaterService.has(contentId, contentType)
                        ? '#6ee7b7'
                        : 'white',
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    transition: 'all 0.2s'
                }}
            >
                {watchLaterService.has(contentId, contentType) ? '✓' : '+'}
                {watchLaterService.has(contentId, contentType) ? t('contentModal', 'saved') : t('contentModal', 'watchLater')}
            </button>
            {/* 🎞️ Item 30: fila manual de reprodução (só filmes) */}
            {contentType === 'movie' && (
                <button
                    onClick={() => {
                        if (queueService.has(contentId)) queueService.remove(contentId);
                        else queueService.add({ id: contentId, name: contentData.name, cover: contentData.cover });
                        setRefresh(r => r + 1);
                    }}
                    style={{
                        padding: '10px 18px', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer',
                        border: queueService.has(contentId) ? '1px solid var(--ns-accent, #7c3aed)' : '1px solid rgba(255,255,255,0.25)',
                        background: queueService.has(contentId) ? 'rgba(124, 58, 237, 0.25)' : 'transparent',
                        color: 'white',
                    }}
                    title={queueService.has(contentId) ? t('contentModal', 'queueRemove') : t('contentModal', 'queueAdd')}
                >
                    🎞️ {queueService.has(contentId) ? t('contentModal', 'queued') : t('contentModal', 'queueAdd')}
                </button>
            )}


            {/* Download Button (Movies and Series) */}
            <BotaoBaixarDaFicha downloadStatus={downloadStatus} downloadProgress={downloadProgress} onClick={aoClicarEmBaixar} />

            {/* 📱 Tocar no celular pareado (app conectado no controle web) */}
            <button
                onClick={async () => {
                    const payload = contentType === 'series'
                        ? (() => {
                            const ep = episodes.find(e => Number(e.episode_num) === selectedEpisode);
                            if (!ep) return null;
                            return {
                                kind: 'series',
                                sid: String(ep.id),
                                container: ep.container_extension || 'mp4',
                                name: `${contentData.name} · S${selectedSeason}E${selectedEpisode}`
                            };
                        })()
                        : {
                            kind: 'movie',
                            sid: contentId,
                            container: contentData.container_extension || 'mp4',
                            name: contentData.name
                        };
                    if (!payload) return;
                    const result = await window.ipcRenderer.invoke('web-remote:play-vod-on-mobile', payload) as { success: boolean; delivered?: number; status?: string };
                    avisar(t('common', mobilePushMessageKey(result)));
                }}
                style={{
                    width: 50,
                    height: 50,
                    borderRadius: '50%',
                    border: '2px solid rgba(255, 255, 255, 0.2)',
                    background: 'rgba(255, 255, 255, 0.05)',
                    color: 'white',
                    fontSize: 20,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.2s'
                }}
                title={t('contentModal', 'sendToPhone')}
            >
                📱
            </button>

            {/* ✓ Marcar visto manual (filmes; episódios têm o ✓ por linha) */}
            {contentType === 'movie' && (
                <button
                    onClick={() => {
                        if (movieProgress?.completed) {
                            movieProgressService.clearMovieProgress(contentId);
                        } else {
                            // 100% assistido sem reprodução: completed = progress >= 95.
                            movieProgressService.saveMovieTime(contentId, contentData.name, 5400, 5400);
                        }
                        setRefresh(r => r + 1);
                    }}
                    style={{
                        width: 50,
                        height: 50,
                        borderRadius: '50%',
                        border: movieProgress?.completed
                            ? '2px solid #10b981'
                            : '2px solid rgba(255, 255, 255, 0.2)',
                        background: movieProgress?.completed
                            ? 'rgba(16, 185, 129, 0.2)'
                            : 'rgba(255, 255, 255, 0.05)',
                        color: 'white',
                        fontSize: 20,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        transition: 'all 0.2s'
                    }}
                    title={movieProgress?.completed ? t('contentModal', 'unmarkWatched') : t('contentModal', 'markWatched')}
                >
                    {movieProgress?.completed ? '✅' : '☑️'}
                </button>
            )}

            {/* Favorite Button */}
            <button
                onClick={() => {
                    favoritesService.toggle({
                        id: contentId,
                        type: contentType,
                        title: contentData.name,
                        poster: contentData.cover,
                        rating: tmdbDetails?.vote_average?.toFixed(1)
                    });
                    setRefresh(r => r + 1); // Force UI update
                }}
                style={{
                    width: 50,
                    height: 50,
                    borderRadius: '50%',
                    border: favoritesService.has(contentId, contentType)
                        ? '2px solid #ef4444'
                        : '2px solid rgba(255, 255, 255, 0.2)',
                    background: favoritesService.has(contentId, contentType)
                        ? 'rgba(239, 68, 68, 0.2)'
                        : 'rgba(255, 255, 255, 0.05)',
                    color: 'white',
                    fontSize: 20,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.2s'
                }}
                title={favoritesService.has(contentId, contentType) ? t('contentModal', 'removeFromFavorites') : t('contentModal', 'addToFavorites')}
            >
                {favoritesService.has(contentId, contentType) ? '❤️' : '🤍'}
            </button>
        </div>
    );
}
