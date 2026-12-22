import { useState, useEffect, useMemo, useRef } from 'react';
import { VideoPlayer } from './VideoPlayer/VideoPlayer';
import { watchProgressService } from '../services/watchProgressService';
import { movieProgressService } from '../services/movieProgressService';
import { findMovieVersions } from '../services/movieVersionService';
import { playbackService } from '../services/playbackService';
import { shouldSampleProgress } from '../utils/progressSampling';
import MpvPlayerView from './MpvPlayerView';
import { useLanguage } from '../services/languageService';
import './AsyncVideoPlayer.css';

interface MediaItem {
    id?: number | string;
    stream_id?: number | string;
    container_extension?: string;
    series_id?: number | string;
    type?: string;
    season?: number;
    episode?: number;
    name?: string;
    title?: string;
    cover?: string;
    stream_icon?: string;
    tmdb_id?: string | number;
    tmdb?: string | number;
    tmdbId?: string | number;
    imdb_id?: string;
    imdb?: string;
    imdbId?: string;
    genre?: string;
}

interface LiveQualityVariant<TVersion extends MediaItem> {
    channel: TVersion;
    quality: string;
    priority: number;
    label: string;
}

interface AsyncVideoPlayerProps<TMovie extends MediaItem, TVersion extends MediaItem = TMovie> {
    movie: TMovie;
    buildStreamUrl: (movie: TMovie) => Promise<string>;
    onClose: () => void;
    onNextEpisode?: () => void;
    onPreviousEpisode?: () => void;
    canGoNext?: boolean;
    canGoPrevious?: boolean;
    currentEpisode?: number;
    customTitle?: string;
    // For video resume tracking
    seriesId?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    // For movie progress tracking
    resumeTime?: number | null;
    onTimeUpdate?: (currentTime: number, duration: number) => void;
    // For PiP expand functionality
    contentId?: string;
    contentType?: 'movie' | 'series' | 'live';
    // For movie version switching
    allMovies?: TVersion[];
    onSwitchVersion?: (movie: TVersion, currentTime: number) => void;
    // For live TV quality switching
    liveQualityVariants?: LiveQualityVariant<TVersion>[];
    onSwitchQuality?: (channel: TVersion) => void;
    // Live TV zapping (channel list inside the player)
    channelList?: { id: string | number; name: string; logo?: string; num?: number }[];
    onSwitchChannel?: (id: string | number) => void;
    /** End-of-video countdown texts (movie queue). */
    nextCountdownLabel?: string;
    nextActionLabel?: string;
    /** Live TV mini-EPG (now/next) shown under the player title. */
    liveEpg?: { nowTitle: string; timeRange?: string; progressPct?: number; nextTitle?: string };
}

function AsyncVideoPlayer<TMovie extends MediaItem, TVersion extends MediaItem = TMovie>({
    movie,
    buildStreamUrl,
    onClose,
    onNextEpisode,
    onPreviousEpisode,
    canGoNext,
    canGoPrevious,
    nextCountdownLabel,
    nextActionLabel,
    liveEpg,
    currentEpisode,
    customTitle,
    seriesId,
    seasonNumber,
    episodeNumber,
    resumeTime: externalResumeTime,
    onTimeUpdate: externalOnTimeUpdate,
    contentId,
    contentType,
    allMovies,
    onSwitchVersion,
    liveQualityVariants,
    onSwitchQuality,
    channelList,
    onSwitchChannel
}: AsyncVideoPlayerProps<TMovie, TVersion>) {
    const [streamUrl, setStreamUrl] = useState<string>('');
    const [loading, setLoading] = useState(true);
    // O motivo, não a frase: o texto sai do t() na hora de mostrar (#D007).
    const [error, setError] = useState<'invalidUrl' | 'loadFailed' | null>(null);
    const [isAnimating, setIsAnimating] = useState(true);
    // 🔁 Contador de tentativas: entra nas deps do efeito 1 para o botão
    // "tentar de novo" do cartão de erro re-rodar o buildStreamUrl sem
    // obrigar a pessoa a fechar o player e achar o título de novo na grade.
    // Não precisa zerar o urlLoadedRef: no caminho de erro ele nunca virou true.
    const [retryToken, setRetryToken] = useState(0);
    const urlLoadedRef = useRef(false);
    const lastMovieIdRef = useRef<string | number | null>(null);
    const lastEpisodeRef = useRef<string | null>(null);
    // Último `currentTime` gravado, por mídia: o `timeupdate` dispara ~4x/s e a
    // condição antiga (`currentTime % 5 < 0.5`) era verdadeira em MEIO segundo,
    // ou seja ~2 gravações por janela de 5 s. A chave zera a referência quando
    // o episódio/filme troca.
    const lastSavedProgressRef = useRef<{ key: string; time: number } | null>(null);

    // EXPERIMENTAL — MPV phase 2. When the toggle is on, live channels, movies
    // AND series episodes are handed to a pseudo-embedded MPV window with
    // in-app controls (MpvPlayerView) instead of the internal player.
    // Read once on mount so the choice is stable for this playback session.
    const [mpvRequested] = useState<boolean>(() => playbackService.getConfig().mpvEnabled);
    // Set when mpv turns out to be missing/broken — falls back to the internal player.
    const [mpvFailed, setMpvFailed] = useState(false);
    const useMpv = mpvRequested && !mpvFailed;

    const { t } = useLanguage();

    // Effect 1: Load stream URL (only triggers on movie/episode changes, NOT resumeTime)
    useEffect(() => {
        // Create a unique key for current content (movie ID + episode info for series)
        const currentMovieId = movie.stream_id || movie.id || null;
        const currentEpisodeKey = seriesId ? `${seriesId}-S${seasonNumber}-E${episodeNumber}` : null;

        // Reset urlLoadedRef if movie changed (for version switching)
        if (lastMovieIdRef.current !== null && lastMovieIdRef.current !== currentMovieId) {
            urlLoadedRef.current = false;
        }
        lastMovieIdRef.current = currentMovieId;

        // Reset urlLoadedRef if episode changed (for series navigation)
        if (currentEpisodeKey && lastEpisodeRef.current !== null && lastEpisodeRef.current !== currentEpisodeKey) {
            urlLoadedRef.current = false;
        }
        lastEpisodeRef.current = currentEpisodeKey;

        // Skip if already loaded for this content. Uses the ref only (not the
        // streamUrl closure) so a re-run can never re-enter the load path once
        // the URL is in — re-entering would setLoading(true) and, under the
        // experimental MPV path, unmount MpvPlayerView right after it launched.
        if (urlLoadedRef.current) {
            return;
        }

        let cancelled = false;

        queueMicrotask(() => {
            if (cancelled) return;
            setLoading(true);
            setError(null);

            buildStreamUrl(movie)
                .then(url => {
                    if (cancelled) return;
                    if (!url) {
                        setError('invalidUrl');
                        setLoading(false);
                        return;
                    }
                    setStreamUrl(url);
                    setLoading(false);
                    urlLoadedRef.current = true;
                })
                .catch((err) => {
                    if (cancelled) return;
                    console.error('Error building stream URL:', err);
                    setError('loadFailed');
                    setLoading(false);
                });
        });

        return () => {
            cancelled = true;
        };
        // Re-run only when the CONTENT changes (movie/episode), not when the
        // parent re-creates buildStreamUrl or when streamUrl is set — those
        // caused the effect to churn (cancel + restart the load) on every
        // parent render. buildStreamUrl is intentionally omitted.
        // eslint-disable-next-line react-hooks/exhaustive-deps -- recarrega só quando o conteúdo muda; buildStreamUrl é recriado a cada render do pai
    }, [movie, currentEpisode, seriesId, seasonNumber, episodeNumber, retryToken]);

    const resumeTime = useMemo(() => {
        if (!streamUrl || loading) return null;

        if (externalResumeTime !== undefined && externalResumeTime !== null && externalResumeTime > 0) {
            return externalResumeTime;
        }

        if (seriesId && seasonNumber !== undefined && episodeNumber !== undefined) {
            return watchProgressService.getVideoTime(seriesId, seasonNumber, episodeNumber) || null;
        }

        if (externalResumeTime !== undefined) {
            return externalResumeTime;
        }

        return null;
    }, [streamUrl, loading, externalResumeTime, seriesId, seasonNumber, episodeNumber]);

    // 📱 ⏮/⏭ do controle do celular (media:control 'next'/'previous'). Os
    // dois motores ignoram o comando de propósito — "próximo" é da lista, não
    // do player — e quem tem a lista é o pai, cujas callbacks passam por aqui.
    // Um ouvinte só, então, valendo pro player interno E pro mpv, com as
    // mesmas guardas dos botões da barra. Ao vivo fica de fora: lá o zap é do
    // LiveTV, e dois consumidores fariam o ⏭ andar duas vezes.
    useEffect(() => {
        if (!window.ipcRenderer || contentType === 'live') return;
        const handler = (_event: unknown, action: unknown) => {
            if (action === 'next') {
                if (canGoNext && onNextEpisode) onNextEpisode();
            } else if (action === 'previous') {
                if (canGoPrevious && onPreviousEpisode) onPreviousEpisode();
            }
        };
        window.ipcRenderer.on('media:control', handler);
        return () => { window.ipcRenderer?.off('media:control', handler); };
    }, [contentType, canGoNext, canGoPrevious, onNextEpisode, onPreviousEpisode]);

    // Disable animation after it completes
    useEffect(() => {
        const timer = setTimeout(() => setIsAnimating(false), 800);
        return () => clearTimeout(timer);
    }, []);

    // So `.loading-text` e `.error-message` ficam aqui (o resto esta em AsyncVideoPlayer.css): o mesmo
    // nome solto existe em outras telas, e um .css importado entraria na cascata em outra ordem.
    const playerStyles = `
        .loading-text {
            color: rgba(255, 255, 255, 0.8);
            font-size: 16px;
            font-weight: 500;
        }
        .error-message {
            font-size: 16px;
            color: rgba(255, 255, 255, 0.7);
            text-align: center;
            max-width: 300px;
        }
`;


    if (error) {
        return (
            <>
                <style>{playerStyles}</style>
                <div className="player-backdrop">
                    <button className="loading-close-btn" onClick={onClose}>✕</button>
                    <div className="error-screen">
                        <div className="error-icon">⚠️</div>
                        <p className="error-message">{t('player', error === 'invalidUrl' ? 'streamInvalidUrl' : 'streamLoadFailed')}</p>
                        <div className="error-actions">
                            <button className="error-btn" onClick={() => setRetryToken(n => n + 1)}>
                                {t('player', 'streamRetry')}
                            </button>
                            <button className="error-btn error-btn-secondary" onClick={onClose}>
                                {t('player', 'close')}
                            </button>
                        </div>
                    </div>
                </div>
            </>
        );
    }

    if (loading || !streamUrl) {
        return (
            <>
                <style>{playerStyles}</style>
                <div className="player-backdrop">
                    <button className="loading-close-btn" onClick={onClose}>✕</button>
                    <div className="loading-screen">
                        <div className="loading-icon">
                            <span>🎬</span>
                        </div>
                        <div className="loading-dots">
                            <div className="loading-dot"></div>
                            <div className="loading-dot"></div>
                            <div className="loading-dot"></div>
                        </div>
                        <span className="loading-text">{t('player', 'preparingVideo')}</span>
                    </div>
                </div>
            </>
        );
    }

    // 📊 Identidade nas Estatísticas, montada UMA vez e entregue aos DOIS
    // motores. O MPV já gravava progresso igual ao player interno, mas não
    // abria sessão nenhuma; ao passar a abrir, a chave TEM que ser a mesma —
    // senão o mesmo título vira duas linhas na Retrospectiva e o "mais
    // assistido" reparte o tempo entre as duas.
    const statsContentId = contentId || seriesId || (movie.stream_id?.toString() || movie.id?.toString());
    // Mesmo genero nos dois motores (Estatisticas por genero).
    const statsGenre = typeof movie.genre === 'string' && movie.genre.trim() ? movie.genre : undefined;
    const statsContentType = contentType || (seriesId ? 'series' : 'movie');

    // EXPERIMENTAL — MPV phase 2: hand the stream to the pseudo-embedded MPV
    // window and render the in-app controls bar instead of the internal player.
    // Identidade do conteúdo para as preferências de faixa (idioma do áudio e
    // da legenda): a mesma chave nos dois motores, para a escolha valer em ambos.
    const mpvIsSeries = Boolean(seriesId) && seasonNumber !== undefined && episodeNumber !== undefined;
    const mpvMovieId = movie.stream_id || movie.id || movie.series_id;
    const prefsMovieId = contentType !== 'live' && !mpvIsSeries && mpvMovieId ? String(mpvMovieId) : undefined;
    const prefsSeriesId = mpvIsSeries ? seriesId : undefined;
    if (useMpv) {
        return (
            <MpvPlayerView
                streamUrl={streamUrl}
                title={customTitle || movie.name || movie.title || 'NeoStream'}
                startSeconds={resumeTime}
                movieId={prefsMovieId}
                movieName={movie.name || movie.title}
                seriesId={prefsSeriesId}
                seasonNumber={mpvIsSeries ? seasonNumber : undefined}
                episodeNumber={mpvIsSeries ? episodeNumber : undefined}
                isLive={contentType === 'live'}
                // Sem estas duas o MPV não tem como continuar a série (nem a
                // fila de filmes do VOD): quem sabe o que é "próximo" é sempre
                // o pai — o MpvPlayerView só consegue avisar que o arquivo
                // terminou.
                onNextEpisode={onNextEpisode}
                canGoNext={canGoNext}
                onClose={onClose}
                onFallback={() => setMpvFailed(true)}
                contentId={statsContentId}
                contentType={statsContentType}
                genre={statsGenre}
            />
        );
    }

    // 📱 Item 39: dados pro QR "continuar no celular" — o app do celular resolve
    // a URL com a conta DELE (filme: stream_id; série: id do episódio).
    const handoffType = contentType || (seriesId ? 'series' : 'movie');
    const handoffSid = handoffType === 'series' ? (movie.id ?? movie.stream_id) : (movie.stream_id ?? movie.id);
    const mobileHandoff = handoffType !== 'live' && handoffSid !== undefined && handoffSid !== null
        ? {
            kind: handoffType as 'movie' | 'series',
            sid: String(handoffSid),
            container: movie.container_extension || 'mp4',
            name: customTitle || movie.name || movie.title || '',
        }
        : undefined;

    return (
        <>
            <style>{playerStyles}</style>
            <div className="player-backdrop">
                <div
                    className="player-container"
                    style={{ '--player-container-animation': isAnimating ? 'playerContainerReveal 0.8s cubic-bezier(0.16, 1, 0.3, 1)' : 'none' } as React.CSSProperties}
                >
                    <VideoPlayer
                        mobileHandoff={mobileHandoff}
                        src={streamUrl}
                        title={customTitle || movie.name}
                        poster={movie.cover || movie.stream_icon}
                        onClose={onClose}
                        autoPlay={true}
                        onNextEpisode={onNextEpisode}
                        nextCountdownLabel={nextCountdownLabel}
                        nextActionLabel={nextActionLabel}
                        liveEpg={liveEpg}
                        onPreviousEpisode={onPreviousEpisode}
                        canGoNext={canGoNext}
                        canGoPrevious={canGoPrevious}
                        resumeTime={resumeTime}
                        contentId={statsContentId}
                        contentType={statsContentType}
                        genre={statsGenre}
                        seasonNumber={seasonNumber}
                        episodeNumber={episodeNumber}
                        prefsMovieId={prefsMovieId}
                        prefsSeriesId={prefsSeriesId}
                        movieVersions={
                            // For live TV, convert quality variants to MovieVersion format
                            liveQualityVariants && liveQualityVariants.length > 0
                                ? liveQualityVariants.map(v => ({
                                    movie: v.channel,
                                    quality: v.quality.toLowerCase().includes('4k') || v.quality.toLowerCase().includes('uhd') ? '4k' : '1080p',
                                    audio: 'dubbed' as const,
                                    label: v.label
                                }))
                                : allMovies && !seriesId ? findMovieVersions(movie as unknown as TVersion, allMovies) : undefined
                        }
                        currentMovieId={Number(movie.stream_id || movie.id)}
                        onSwitchVersion={contentType === 'live' && onSwitchQuality
                            ? (channel: TVersion) => onSwitchQuality(channel)
                            : onSwitchVersion
                        }
                        tmdbId={movie.tmdb_id || movie.tmdb || movie.tmdbId}
                        imdbId={movie.imdb_id || movie.imdb || movie.imdbId}
                        isSubtitled={/\[L\]/i.test(movie.name || customTitle || '')}
                        liveQualityVariants={liveQualityVariants}
                        currentQualityIndex={liveQualityVariants ? liveQualityVariants.findIndex(v => v.channel.stream_id === movie.stream_id) : 0}
                        channelList={channelList}
                        onSwitchChannel={onSwitchChannel}
                        onTimeUpdate={(currentTime, duration) => {
                            // Call external onTimeUpdate if provided
                            if (externalOnTimeUpdate) {
                                externalOnTimeUpdate(currentTime, duration);
                            }

                            const movieId = movie ? (movie.stream_id || movie.id || movie.series_id) : null;
                            const progressKey = seriesId
                                ? `s:${seriesId}-${seasonNumber}-${episodeNumber}`
                                : `m:${movieId ?? ''}`;
                            const lastSaved = lastSavedProgressRef.current?.key === progressKey
                                ? lastSavedProgressRef.current.time
                                : null;
                            // Uma gravação por janela de 5 s — e não uma por
                            // `timeupdate` caído dentro da janela.
                            const sample = duration > 0 && shouldSampleProgress(currentTime, lastSaved);
                            if (sample) {
                                lastSavedProgressRef.current = { key: progressKey, time: currentTime };
                            }

                            // Save video progress for series every 5 seconds. O
                            // `duration > 0` espelha o ramo de filme logo abaixo:
                            // sem ele, um timeupdate com duration NaN/0 grava o
                            // episódio como concluído.
                            if (sample && seriesId && seasonNumber !== undefined && episodeNumber !== undefined) {
                                watchProgressService.saveVideoTime(
                                    seriesId,
                                    seasonNumber,
                                    episodeNumber,
                                    currentTime,
                                    duration
                                );
                            }

                            // Save movie progress every 5 seconds (if not a series)
                            if (sample && !seriesId && movieId) {
                                movieProgressService.saveMovieTime(
                                    String(movieId),
                                    movie.name || movie.title || 'Unknown',
                                    currentTime,
                                    duration
                                );
                            }
                        }}
                    />
                </div>
            </div>
        </>
    );
}

export default AsyncVideoPlayer;
