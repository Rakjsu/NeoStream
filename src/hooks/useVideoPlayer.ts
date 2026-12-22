import { useEffect, useRef, useState, useCallback } from 'react';

export interface VideoPlayerState {
    playing: boolean;
    currentTime: number;
    duration: number;
    volume: number;
    muted: boolean;
    buffered: number;
    error: string | null;
    loading: boolean;
    fullscreen: boolean;
    playbackRate: number;
}

// Helper to get saved volume from localStorage
const getSavedVolume = (): number => {
    try {
        const saved = localStorage.getItem('playerVolume');
        if (saved !== null) {
            const vol = parseFloat(saved);
            return isNaN(vol) ? 1 : Math.max(0, Math.min(1, vol));
        }
    } catch {
        return 1;
    }
    return 1;
};

export function useVideoPlayer() {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [state, setState] = useState<VideoPlayerState>(() => ({
        playing: false,
        currentTime: 0,
        duration: 0,
        volume: getSavedVolume(),
        muted: false,
        buffered: 0,
        error: null,
        loading: true,
        fullscreen: false,
        playbackRate: 1
    }));

    // Precisão do relógio (#N041): `timeupdate` dispara ~4x/s e cada setState
    // re-renderiza o player inteiro. Com a barra escondida e sem laço A-B só
    // publicamos o tempo quando ele anda 1 s ou mais; com a barra visível (ou
    // laço A-B ativo) publicamos todos os eventos, como antes.
    const fineTimeRef = useRef(true);
    const lastPublishedTimeRef = useRef(0);
    const setFineTime = useCallback((fine: boolean) => {
        if (fineTimeRef.current === fine) return;
        fineTimeRef.current = fine;
        const video = videoRef.current;
        if (fine && video) {
            lastPublishedTimeRef.current = video.currentTime;
            setState(prev => (prev.currentTime === video.currentTime ? prev : { ...prev, currentTime: video.currentTime }));
        }
    }, []);

    // Play/Pause
    // Lê `paused` do próprio elemento (não de state.playing, que só muda no
    // evento) e engole a recusa do play() (AbortError/NotAllowedError): o
    // ícone segue os eventos play/pause, então continua certo (#N101).
    const togglePlay = useCallback(() => {
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) {
            void Promise.resolve(video.play()).catch(() => { /* recusado: o ícone segue o elemento */ });
        } else {
            video.pause();
        }
    }, []);

    // Seek
    const seek = useCallback((time: number) => {
        if (!videoRef.current) return;
        videoRef.current.currentTime = time;
    }, []);

    // Volume
    const setVolume = useCallback((volume: number) => {
        if (!videoRef.current) return;
        const clampedVolume = Math.max(0, Math.min(1, volume));
        videoRef.current.volume = clampedVolume;
        setState(prev => ({ ...prev, volume: clampedVolume }));
        // Save volume to localStorage
        try {
            localStorage.setItem('playerVolume', clampedVolume.toString());
        } catch {
            // Ignore storage write failures, e.g. private mode or blocked storage.
        }
    }, []);

    // Mute
    const toggleMute = useCallback(() => {
        if (!videoRef.current) return;
        videoRef.current.muted = !videoRef.current.muted;
        setState(prev => ({ ...prev, muted: !prev.muted }));
    }, []);

    // Fullscreen
    const toggleFullscreen = useCallback(() => {
        if (!document.fullscreenElement) {
            void Promise.resolve(videoRef.current?.parentElement?.requestFullscreen()).catch(() => { /* recusado pelo navegador */ });
        } else {
            void Promise.resolve(document.exitFullscreen()).catch(() => { /* já saiu */ });
        }
    }, []);

    // Playback Rate
    const setPlaybackRate = useCallback((rate: number) => {
        if (!videoRef.current) return;
        videoRef.current.playbackRate = rate;
        setState(prev => ({ ...prev, playbackRate: rate }));
    }, []);

    // Event Handlers — pendurados UMA vez por montagem. Nenhum handler lê
    // estado por closure (todos leem do próprio `video` ou do `prev`), então
    // o efeito não depende de nada. Antes dependia de `state.volume`: cada
    // passo do slider/seta de volume removia e readicionava os 12 ouvintes, e
    // a limpeza ainda cancelava o debounce do `fullscreenchange` — entrar em
    // tela cheia e mexer no volume logo em seguida deixava `state.fullscreen`
    // preso no valor antigo (#D009).
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        // Volume salvo aplicado na montagem — o mesmo valor com que o estado
        // nasceu. Depois disso o elemento é a fonte: `setVolume` grava nele e
        // o `volumechange` traz o valor de volta pro estado.
        video.volume = getSavedVolume();

        const handlePlay = () => setState(prev => ({ ...prev, playing: true }));
        const handlePause = () => {
            lastPublishedTimeRef.current = video.currentTime;
            setState(prev => ({ ...prev, playing: false, currentTime: video.currentTime }));
        };
        const handleTimeUpdate = () => {
            const t = video.currentTime;
            if (!fineTimeRef.current && Math.abs(t - lastPublishedTimeRef.current) < 1) return;
            lastPublishedTimeRef.current = t;
            setState(prev => ({ ...prev, currentTime: t }));
        };
        const handleDurationChange = () => setState(prev => ({ ...prev, duration: video.duration, loading: false }));
        const handleVolumeChange = () => setState(prev => ({ ...prev, volume: video.volume, muted: video.muted }));
        const handleWaiting = () => setState(prev => ({ ...prev, loading: true }));
        // `error: null` aqui é o que faz a caixa vermelha SUMIR: sem isso ela
        // ficava grudada em cima do vídeo já tocando (troca de canal/episódio,
        // recuperação do hls.js, retry) até o player ser fechado.
        const handleCanPlay = () => setState(prev => ({ ...prev, loading: false, error: null }));
        const handlePlaying = () => setState(prev => (prev.error ? { ...prev, error: null } : prev));
        const handleLoadStart = () => setState(prev => (prev.error ? { ...prev, error: null } : prev));
        const handleError = () => setState(prev => ({ ...prev, error: 'Erro ao carregar vídeo', loading: false }));
        const handleProgress = () => {
            if (video.buffered.length > 0) {
                const buffered = video.buffered.end(video.buffered.length - 1);
                setState(prev => ({ ...prev, buffered }));
            }
        };



        let fullscreenChangeTimeout: ReturnType<typeof setTimeout> | null = null;

        // Electron é Chromium: só a API padrão existe (#N102).
        const isInFullscreen = (): boolean => !!document.fullscreenElement;

        const handleFullscreenChange = () => {
            // Clear any pending timeout
            if (fullscreenChangeTimeout) {
                clearTimeout(fullscreenChangeTimeout);
            }

            // Debounce the state change
            fullscreenChangeTimeout = setTimeout(() => {
                const isFullscreen = isInFullscreen();
                
                setState(prev => {
                    if (prev.fullscreen !== isFullscreen) {
                                                return { ...prev, fullscreen: isFullscreen };
                    }
                    return prev;
                });
            }, 50);
        };

        video.addEventListener('play', handlePlay);
        video.addEventListener('pause', handlePause);
        video.addEventListener('timeupdate', handleTimeUpdate);
        video.addEventListener('durationchange', handleDurationChange);
        video.addEventListener('volumechange', handleVolumeChange);
        video.addEventListener('waiting', handleWaiting);
        video.addEventListener('canplay', handleCanPlay);
        video.addEventListener('playing', handlePlaying);
        video.addEventListener('loadstart', handleLoadStart);
        video.addEventListener('error', handleError);
        video.addEventListener('progress', handleProgress);

        // Use only standard fullscreenchange to prevent duplicate events
        document.addEventListener('fullscreenchange', handleFullscreenChange);

        return () => {
            if (fullscreenChangeTimeout) {
                clearTimeout(fullscreenChangeTimeout);
            }
            video.removeEventListener('play', handlePlay);
            video.removeEventListener('pause', handlePause);
            video.removeEventListener('timeupdate', handleTimeUpdate);
            video.removeEventListener('durationchange', handleDurationChange);
            video.removeEventListener('volumechange', handleVolumeChange);
            video.removeEventListener('waiting', handleWaiting);
            video.removeEventListener('canplay', handleCanPlay);
            video.removeEventListener('playing', handlePlaying);
            video.removeEventListener('loadstart', handleLoadStart);
            video.removeEventListener('error', handleError);
            video.removeEventListener('progress', handleProgress);
            document.removeEventListener('fullscreenchange', handleFullscreenChange);
        };
    }, []);

    // Keyboard shortcuts are intentionally NOT registered here: each consumer
    // (VideoPlayer, PipWindow) owns a single document-level listener so the
    // same key never fires two competing handlers.

    return {
        videoRef,
        state,
        controls: {
            togglePlay,
            seek,
            setVolume,
            toggleMute,
            toggleFullscreen,
            setPlaybackRate,
            setFineTime
        }
    };
}
