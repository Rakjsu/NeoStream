/**
 * PiP Window Page
 * Rendered in the independent PiP BrowserWindow
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Play, Pause, X, Maximize, Volume2, VolumeX, Volume1, Volume, SkipBack, SkipForward } from 'lucide-react';
import { useHls } from '../hooks/useHls';
import { useVideoPlayer } from '../hooks/useVideoPlayer';
import { useSearchParams } from 'react-router-dom';
import { movieProgressService } from '../services/movieProgressService';
import { watchProgressService } from '../services/watchProgressService';
import { useLanguage } from '../services/languageService';
import { playbackService } from '../services/playbackService';
import { shouldSampleProgress } from '../utils/progressSampling';
import { useKidsWatchGate } from '../hooks/useKidsWatchGate';

interface PipChannel {
    id: string | number;
    name: string;
    directUrl?: string;
}

interface PipContent {
    src: string;
    title: string;
    poster?: string;
    contentId?: string;
    contentType?: 'movie' | 'series' | 'live';
    currentTime?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    channelList?: PipChannel[];
}

interface NextEpisodeContent {
    src: string;
    title: string;
    seasonNumber: number;
    episodeNumber: number;
}

export function PipWindow() {
    const [searchParams] = useSearchParams();
    const [content, setContent] = useState<PipContent | null>(null);
    const [showVolumeSlider, setShowVolumeSlider] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);
    const [showControls, setShowControls] = useState(true);
    const [clickThrough, setClickThrough] = useState(false);
    const { videoRef } = useVideoPlayer();
    const { t } = useLanguage();
    const hideControlsTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastSavedProgressRef = useRef<number | null>(null);

    // Auto-hide controls after 3 seconds of inactivity
    const resetHideTimeout = useCallback(() => {
        setShowControls(true);
        if (hideControlsTimeout.current) {
            clearTimeout(hideControlsTimeout.current);
        }
        hideControlsTimeout.current = setTimeout(() => {
            if (isPlaying) {
                setShowControls(false);
            }
        }, 3000);
    }, [isPlaying]);

    // Cleanup timeout on unmount
    useEffect(() => {
        return () => {
            if (hideControlsTimeout.current) {
                clearTimeout(hideControlsTimeout.current);
            }
        };
    }, []);

    // Listen for click-through mode changes from main process
    useEffect(() => {
        const handleClickThroughChanged = (_event: unknown, enabled: boolean) => {
            setClickThrough(enabled);
        };
        window.ipcRenderer.on('pip:clickThroughChanged', handleClickThroughChanged);
        return () => {
            window.ipcRenderer.off('pip:clickThroughChanged', handleClickThroughChanged);
        };
    }, []);

    // Toggle click-through mode
    const toggleClickThrough = async () => {
        const newState = !clickThrough;
        await window.ipcRenderer.invoke('pip:clickThrough', newState);
    };

    // Auto-enable click-through mode if setting is enabled
    useEffect(() => {
        const config = playbackService.getConfig();
        if (config.clickThroughEnabled) {
            window.ipcRenderer.invoke('pip:clickThrough', true);
        }
    }, []);

    const parsedContent = useMemo((): PipContent | null => {
        const dataParam = searchParams.get('data');
        if (!dataParam) return null;

        try {
            return JSON.parse(decodeURIComponent(dataParam)) as PipContent;
        } catch (error) {
            console.error('Failed to parse PiP content:', error);
            return null;
        }
    }, [searchParams]);

    useEffect(() => {
        if (parsedContent) {
            queueMicrotask(() => setContent(parsedContent));
        }
    }, [parsedContent]);

    // Initialize HLS only when we have content
    useHls({ src: content?.src || '', videoRef });

    // ⏰ O PiP é uma BrowserWindow própria, com `useHls` próprio: sem isto, a
    // criança que estourou o limite de tela (ou está fora da janela de
    // horário) só precisava mandar o vídeo pro PiP pra continuar assistindo.
    const kidsBlocked = useKidsWatchGate(videoRef);

    // Set initial time and auto-play when content changes (including next episode)
    useEffect(() => {
        if (!content?.src || !videoRef.current) return;

        const video = videoRef.current;
        const autoPlay = () => {
            if (video) {
                // Set time if specified (resuming), otherwise start from beginning
                if (content.currentTime && content.currentTime > 0) {
                    video.currentTime = content.currentTime;
                }
                video.play().catch(console.error);
                setIsLoading(false);
            }
        };

        if (video.readyState >= 2) {
            autoPlay();
        } else {
            video.addEventListener('canplay', autoPlay, { once: true });
        }

        return () => {
            video.removeEventListener('canplay', autoPlay);
        };
    }, [content?.src, content?.currentTime, videoRef]);

    // Local loading state management
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        // Check if video is already playing
        if (video.readyState >= 3 && !video.paused) {
            queueMicrotask(() => setIsLoading(false));
        }

        const handleCanPlay = () => setIsLoading(false);
        const handlePlaying = () => setIsLoading(false);
        const handleWaiting = () => setIsLoading(true);
        const handleLoadedData = () => setIsLoading(false);

        video.addEventListener('canplay', handleCanPlay);
        video.addEventListener('playing', handlePlaying);
        video.addEventListener('waiting', handleWaiting);
        video.addEventListener('loadeddata', handleLoadedData);

        return () => {
            video.removeEventListener('canplay', handleCanPlay);
            video.removeEventListener('playing', handlePlaying);
            video.removeEventListener('waiting', handleWaiting);
            video.removeEventListener('loadeddata', handleLoadedData);
        };
    }, [content, videoRef]);

    // Local playback state updates
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        const handlePlay = () => setIsPlaying(true);
        const handlePause = () => setIsPlaying(false);
        const handleTimeUpdate = () => setCurrentTime(video.currentTime);
        const handleDurationChange = () => setDuration(video.duration || 0);
        const handleVolumeChange = () => {
            setVolume(video.volume);
            setIsMuted(video.muted);
        };

        video.addEventListener('play', handlePlay);
        video.addEventListener('pause', handlePause);
        video.addEventListener('timeupdate', handleTimeUpdate);
        video.addEventListener('durationchange', handleDurationChange);
        video.addEventListener('volumechange', handleVolumeChange);

        // Handle video ended - auto advance to next episode for series
        const handleEnded = async () => {
            if (!content || content.contentType !== 'series') return;
            if (!content.contentId || !content.seasonNumber || !content.episodeNumber) return;


            // Mark current episode as watched
            watchProgressService.markEpisodeWatched(
                content.contentId,
                content.seasonNumber,
                content.episodeNumber
            );

            // Request next episode from main process
            if (window.ipcRenderer) {
                try {
                    setIsLoading(true);
                    const nextEp = await window.ipcRenderer.invoke('pip:getNextEpisode', {
                        seriesId: content.contentId,
                        currentSeason: content.seasonNumber,
                        currentEpisode: content.episodeNumber
                    }) as NextEpisodeContent | null;

                    if (nextEp && nextEp.src) {
                        // Update content with next episode
                        setContent({
                            ...content,
                            src: nextEp.src,
                            title: nextEp.title,
                            seasonNumber: nextEp.seasonNumber,
                            episodeNumber: nextEp.episodeNumber,
                            currentTime: 0
                        });
                    } else {
                        setIsLoading(false);
                    }
                } catch (error) {
                    console.error('[PiP] Error loading next episode:', error);
                    setIsLoading(false);
                }
            }
        };

        video.addEventListener('ended', handleEnded);

        return () => {
            video.removeEventListener('play', handlePlay);
            video.removeEventListener('pause', handlePause);
            video.removeEventListener('timeupdate', handleTimeUpdate);
            video.removeEventListener('durationchange', handleDurationChange);
            video.removeEventListener('volumechange', handleVolumeChange);
            video.removeEventListener('ended', handleEnded);
        };
    }, [content, videoRef]);

    const isLive = content?.contentType === 'live';

    // Live TV zapping inside the PiP: switch to the adjacent channel from the
    // list snapshot, rebuilding the stream URL with the stored credentials.
    const handleZap = useCallback(async (direction: 1 | -1) => {
        if (!content?.channelList?.length) return;
        const list = content.channelList;
        const currentIndex = list.findIndex(c => String(c.id) === String(content.contentId));
        const nextIndex = (currentIndex + direction + list.length) % list.length;
        const target = list[nextIndex];
        if (!target || String(target.id) === String(content.contentId)) return;

        try {
            setIsLoading(true);
            // The main process resolves the URL per playlist type (Xtream
            // classic URL, M3U direct URL, Stalker create_link).
            let src: string | null = null;
            const resolved = await window.ipcRenderer.invoke('streams:get-live-url', { streamId: target.id })
                .catch(() => null) as { success: boolean; url?: string } | null;
            if (resolved?.success && resolved.url) {
                src = resolved.url;
            } else {
                // Fallback: rebuild locally the way older builds did.
                const result = await window.ipcRenderer.invoke('auth:get-credentials') as {
                    success: boolean;
                    credentials: { url: string; username: string; password: string };
                };
                if (!result.success) {
                    setIsLoading(false);
                    return;
                }
                const { url, username, password } = result.credentials;
                src = username === 'm3u' && target.directUrl
                    ? target.directUrl
                    : `${url}/live/${username}/${password}/${target.id}.m3u8`;
            }
            setContent({
                ...content,
                src,
                title: target.name,
                contentId: String(target.id),
                currentTime: 0
            });
        } catch (error) {
            console.error('[PiP] Zap error:', error);
            setIsLoading(false);
        }
    }, [content]);

    // Local control handlers
    const handleTogglePlay = useCallback(() => {
        if (videoRef.current) {
            if (isPlaying) {
                videoRef.current.pause();
            } else {
                videoRef.current.play();
            }
        }
    }, [isPlaying, videoRef]);

    const handleSeek = useCallback((time: number) => {
        if (videoRef.current) {
            videoRef.current.currentTime = time;
        }
    }, [videoRef]);

    const handleToggleMute = useCallback(() => {
        if (videoRef.current) {
            videoRef.current.muted = !videoRef.current.muted;
        }
    }, [videoRef]);

    const handleSetVolume = useCallback((vol: number) => {
        if (videoRef.current) {
            videoRef.current.volume = vol;
            if (vol > 0) videoRef.current.muted = false;
        }
    }, [videoRef]);

    // Keyboard shortcuts: Space toggles play, M toggles mute
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && (
                target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                target.tagName === 'SELECT' ||
                target.isContentEditable
            )) return;

            switch (e.key.toLowerCase()) {
                case ' ':
                    e.preventDefault();
                    handleTogglePlay();
                    break;
                case 'm':
                    handleToggleMute();
                    break;
                case 'arrowup':
                    if (isLive) {
                        e.preventDefault();
                        void handleZap(1);
                    }
                    break;
                case 'arrowdown':
                    if (isLive) {
                        e.preventDefault();
                        void handleZap(-1);
                    }
                    break;
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [handleTogglePlay, handleToggleMute, handleZap, isLive]);

    // Send state updates to main window
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        const sendState = () => {
            if (window.ipcRenderer) {
                window.ipcRenderer.send('pip:state', {
                    playing: !video.paused,
                    currentTime: video.currentTime,
                    duration: video.duration || 0
                });
            }
        };

        video.addEventListener('timeupdate', sendState);
        video.addEventListener('play', sendState);
        video.addEventListener('pause', sendState);

        return () => {
            video.removeEventListener('timeupdate', sendState);
            video.removeEventListener('play', sendState);
            video.removeEventListener('pause', sendState);
        };
    }, [videoRef]);

    // Listen for control commands from main window
    useEffect(() => {
        if (!window.ipcRenderer) return;

        const handleControl = (_event: unknown, action: string, value?: number) => {
            switch (action) {
                case 'play':
                    videoRef.current?.play();
                    break;
                case 'pause':
                    videoRef.current?.pause();
                    break;
                case 'togglePlay':
                    handleTogglePlay();
                    break;
                case 'mute':
                    handleToggleMute();
                    break;
                case 'seek':
                    if (typeof value === 'number') handleSeek(value);
                    break;
                case 'volume':
                    if (typeof value === 'number') handleSetVolume(value);
                    break;
            }
        };

        window.ipcRenderer.on('pip:control', handleControl);
        return () => {
            window.ipcRenderer?.off('pip:control', handleControl);
        };
    }, [handleSeek, handleSetVolume, handleToggleMute, handleTogglePlay, videoRef]);

    // Save progress to localStorage
    const saveProgress = useCallback(() => {
        if (!content || !videoRef.current) return;
        const time = videoRef.current.currentTime;
        const dur = videoRef.current.duration || 0;
        if (time <= 0 || dur <= 0) return;

        if (content.contentType === 'movie' && content.contentId) {
            movieProgressService.saveMovieTime(
                content.contentId,
                content.title,
                time,
                dur
            );
        } else if (content.contentType === 'series' && content.contentId && content.seasonNumber && content.episodeNumber) {
            watchProgressService.saveVideoTime(
                content.contentId,
                content.seasonNumber,
                content.episodeNumber,
                time,
                dur
            );
        }
    }, [content, videoRef]);

    // 💾 O ✕ e o ⧉ da barra interna não são as únicas saídas — e são justamente
    // as que o title bar do app cobre. O X do CustomTitleBar, Alt+F4, fechar
    // pela taskbar e sair do app matam a janela sem passar por handleClose, e o
    // currentTime que o main vinha recebendo em 'pip:state' morre com ela.
    // Grava em janelas de 5 s durante a reprodução, como AsyncVideoPlayer já
    // faz (MpvPlayerView faz o mesmo com throttle por tempo); é o
    // shouldSampleProgress que evita as ~4 gravações por segundo que o
    // 'timeupdate' bruto causaria.
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        const amostrar = () => {
            if (!shouldSampleProgress(video.currentTime, lastSavedProgressRef.current)) return;
            lastSavedProgressRef.current = video.currentTime;
            saveProgress();
        };

        video.addEventListener('timeupdate', amostrar);
        return () => video.removeEventListener('timeupdate', amostrar);
    }, [saveProgress, videoRef]);

    const handleClose = () => {
        saveProgress();
        if (window.ipcRenderer) {
            window.ipcRenderer.invoke('pip:close', {});
        }
    };

    const handleExpand = async () => {
        saveProgress();
        if (window.ipcRenderer && content) {
            await window.ipcRenderer.invoke('pip:expand', {
                ...content,
                currentTime: videoRef.current?.currentTime || 0
            });
            // Explicitly close PiP window as fallback
            window.ipcRenderer.invoke('pip:close', {});
        }
    };

    if (!content) {
        return (
            <div style={{
                width: 'calc(100 * var(--ns-vw))',
                height: 'calc(100 * var(--ns-vh))',
                background: '#000',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'white'
            }}>
                {t('common', 'loading')}
            </div>
        );
    }

    return (
        <div
            style={{
                width: 'calc(100 * var(--ns-vw))',
                height: 'calc(100 * var(--ns-vh))',
                background: '#000',
                borderRadius: 12,
                overflow: 'hidden',
                position: 'relative',
                boxShadow: '0 10px 40px rgba(0, 0, 0, 0.6)',
                border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
            }}
            onMouseMove={resetHideTimeout}
            onMouseEnter={() => setShowControls(true)}
            onMouseLeave={() => isPlaying && setShowControls(false)}
        >
            {/* Video */}
            <video
                ref={videoRef}
                style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover'
                }}
                poster={content.poster}
            />

            {/* ⏰ Limite de tela / janela de horário: mesmo bloqueio do player interno.
                SEM z-index de propósito — a barra de título (arrastar + ✕) e os
                controles vêm DEPOIS no DOM e precisam continuar por cima, senão
                a trava tranca a janela do PiP e nem o pai consegue fechá-la. */}
            {kidsBlocked && (
                <div
                    data-testid="pip-kids-gate"
                    style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'rgba(2, 6, 23, 0.95)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        textAlign: 'center',
                        padding: 16,
                    }}
                >
                    <span style={{ fontSize: 32 }}>⏰</span>
                    <strong style={{ color: 'white', fontSize: 14 }}>{t('player', 'kidsLimitTitle')}</strong>
                    <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11 }}>{t('player', 'kidsLimitText')}</span>
                </div>
            )}

            {/* Title Bar - Draggable zone */}
            <div
                className="pip-title-bar"
                style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    padding: '8px 12px',
                    background: 'linear-gradient(180deg, rgba(0,0,0,0.8) 0%, transparent 100%)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'grab',
                    opacity: showControls ? 1 : 0,
                    transition: 'opacity 0.3s ease',
                    pointerEvents: showControls ? 'auto' : 'none',
                }}
            >
                <span style={{
                    color: 'white',
                    fontSize: 12,
                    fontWeight: 600,
                    maxWidth: 200,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                }}>
                    {content.title}
                </span>
                <div className="pip-title-buttons" style={{ display: 'flex', gap: 4 }}>
                    <button
                        onClick={handleExpand}
                        className="pip-btn pip-btn-expand"
                        style={{
                            background: 'rgba(255,255,255,0.2)',
                            border: 'none',
                            borderRadius: 4,
                            padding: 6,
                            cursor: 'pointer',
                            display: 'flex',
                            transition: 'all 0.2s ease'
                        }}
                        title={t('common', 'expand')}
                    >
                        <Maximize size={12} color="white" />
                    </button>
                    <button
                        onClick={handleClose}
                        className="pip-btn pip-btn-close"
                        style={{
                            background: 'rgba(239, 68, 68, 0.6)',
                            border: 'none',
                            borderRadius: 4,
                            padding: 6,
                            cursor: 'pointer',
                            display: 'flex',
                            transition: 'all 0.2s ease'
                        }}
                        title={t('common', 'close')}
                    >
                        <X size={12} color="white" />
                    </button>
                </div>
            </div>

            {/* Controls Bar */}
            <div style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                right: 0,
                padding: '8px 12px',
                background: 'linear-gradient(0deg, rgba(0,0,0,0.8) 0%, transparent 100%)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                opacity: showControls ? 1 : 0,
                transition: 'opacity 0.3s ease',
                pointerEvents: showControls ? 'auto' : 'none',
            }}>
                <button
                    onClick={handleTogglePlay}
                    className="pip-btn pip-btn-play"
                    style={{
                        background: 'rgba(var(--ns-accent-rgb), 0.8)',
                        border: 'none',
                        borderRadius: 6,
                        padding: 8,
                        cursor: 'pointer',
                        display: 'flex',
                        transition: 'all 0.2s ease'
                    }}
                >
                    {isPlaying ? <Pause size={12} color="white" /> : <Play size={12} color="white" />}
                </button>

                {isLive ? (
                    /* Live TV: zapping buttons + LIVE badge instead of a seek bar */
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                        {!!content.channelList?.length && (
                            <button
                                onClick={() => void handleZap(-1)}
                                className="pip-btn"
                                title={t('player', 'previousChannel')}
                                style={{ background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 4, padding: 5, cursor: 'pointer', display: 'flex' }}
                            >
                                <SkipBack size={11} color="white" />
                            </button>
                        )}
                        <span style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: 10,
                            fontWeight: 700,
                            color: 'white',
                            letterSpacing: '0.5px'
                        }}>
                            <span style={{
                                width: 7,
                                height: 7,
                                borderRadius: '50%',
                                background: '#ef4444',
                                animation: 'pipLivePulse 1.5s ease-in-out infinite'
                            }} />
                            {t('player', 'liveBadge')}
                        </span>
                        {!!content.channelList?.length && (
                            <button
                                onClick={() => void handleZap(1)}
                                className="pip-btn"
                                title={t('player', 'nextChannel')}
                                style={{ background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 4, padding: 5, cursor: 'pointer', display: 'flex' }}
                            >
                                <SkipForward size={11} color="white" />
                            </button>
                        )}
                    </div>
                ) : (
                    /* Progress bar */
                    <div
                        style={{
                            flex: 1,
                            height: 4,
                            background: 'rgba(255,255,255,0.3)',
                            borderRadius: 2,
                            cursor: 'pointer',
                            overflow: 'hidden'
                        }}
                        onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const pos = (e.clientX - rect.left) / rect.width;
                            handleSeek(pos * duration);
                        }}
                    >
                        <div style={{
                            width: `${(currentTime / duration) * 100 || 0}%`,
                            height: '100%',
                            background: 'linear-gradient(90deg, var(--ns-accent), var(--ns-accent))',
                            borderRadius: 2
                        }} />
                    </div>
                )}

                {/* Volume control */}
                <div
                    onMouseEnter={() => setShowVolumeSlider(true)}
                    onMouseLeave={() => setShowVolumeSlider(false)}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        position: 'relative'
                    }}
                >
                    <button
                        onClick={handleToggleMute}
                        className="pip-btn"
                        style={{
                            background: 'transparent',
                            border: 'none',
                            padding: 4,
                            cursor: 'pointer',
                            display: 'flex',
                            transition: 'all 0.2s ease'
                        }}
                    >
                        {(() => {
                            if (isMuted || volume === 0) {
                                return <VolumeX size={14} color="white" style={{ transition: 'transform 0.2s ease' }} />;
                            } else if (volume < 0.33) {
                                return <Volume size={14} color="white" style={{ transition: 'transform 0.2s ease' }} />;
                            } else if (volume < 0.66) {
                                return <Volume1 size={14} color="white" style={{ transition: 'transform 0.2s ease' }} />;
                            } else {
                                return <Volume2 size={14} color="white" style={{ transition: 'transform 0.2s ease' }} />;
                            }
                        })()}
                    </button>

                    <div style={{
                        width: showVolumeSlider ? 60 : 0,
                        overflow: 'hidden',
                        transition: 'width 0.2s ease',
                        display: 'flex',
                        alignItems: 'center'
                    }}>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={isMuted ? 0 : volume}
                            onChange={(e) => handleSetVolume(parseFloat(e.target.value))}
                            style={{
                                width: 55,
                                height: 4,
                                cursor: 'pointer',
                                accentColor: 'var(--ns-accent)'
                            }}
                        />
                    </div>
                </div>

                {/* Click-through toggle button */}
                <button
                    onClick={toggleClickThrough}
                    className="pip-btn"
                    title={clickThrough ? 'Click-Through: ON (F9)' : 'Click-Through: OFF (F9)'}
                    style={{
                        background: clickThrough ? 'rgba(var(--ns-accent-rgb), 0.8)' : 'transparent',
                        border: clickThrough ? '1px solid var(--ns-accent)' : '1px solid rgba(255,255,255,0.3)',
                        padding: '2px 6px',
                        cursor: 'pointer',
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 600,
                        color: 'white',
                        transition: 'all 0.2s ease'
                    }}
                >
                    F9
                </button>
            </div>

            {/* Loading indicator */}
            {isLoading && (
                <div style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'rgba(0,0,0,0.5)'
                }}>
                    <div style={{
                        width: 24,
                        height: 24,
                        border: '2px solid rgba(255,255,255,0.3)',
                        borderTopColor: 'var(--ns-accent)',
                        borderRadius: '50%',
                        animation: 'spin 1s linear infinite'
                    }} />
                </div>
            )}

            <style>{`
                @keyframes spin {
                    to { transform: rotate(360deg); }
                }
                @keyframes pipLivePulse {
                    0%, 100% { opacity: 1; }
                    50% { opacity: 0.4; }
                }
                .pip-btn {
                    transition: all 0.2s ease;
                }
                .pip-btn:hover {
                    transform: scale(1.15);
                    filter: brightness(1.2);
                }
                .pip-btn:active {
                    transform: scale(0.95);
                }
                .pip-btn-close:hover {
                    background: rgba(239, 68, 68, 0.9) !important;
                }
                .pip-btn-expand:hover {
                    background: rgba(255,255,255,0.35) !important;
                }
                .pip-btn-play:hover {
                    background: rgba(var(--ns-accent-rgb), 1) !important;
                }
                .pip-title-bar {
                    -webkit-app-region: drag;
                }
                .pip-title-buttons {
                    -webkit-app-region: no-drag;
                }
            `}</style>
        </div>
    );
}

export default PipWindow;
