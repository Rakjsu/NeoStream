import React, { memo, useState, useEffect, useRef, useCallback } from 'react';
import { Play, Pause, Volume2, Volume1, Volume, VolumeX, Maximize, Minimize, Minimize2, Cast, Captions, PictureInPicture2 } from 'lucide-react';
import { useVideoPlayer } from '../../hooks/useVideoPlayer';
import { useHls } from '../../hooks/useHls';
import { useMediaSession } from '../../hooks/useMediaSession';
import { CastDeviceSelector } from '../CastDeviceSelector';
import { CastControls } from '../CastControls';
import { formatTime, percentage } from '../../utils/videoHelpers';
import { barraTemDuracao, tempoPorTeclaNaBarra } from './barraDeProgresso';
import { usageStatsService } from '../../services/usageStatsService';
import { useKidsWatchGate } from '../../hooks/useKidsWatchGate';
import { SubtitleOverlay } from './SubtitleOverlay';
import { useSubtitleManager } from './useSubtitleManager';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { clampBoost, cycleAbState, abLoopTarget, type AbLoopState, filterCssOf, nextVideoFilter } from './playerExtras';
import { bookmarkService, type VideoBookmark } from '../../services/bookmarkService';
import { traktScrobble, getTraktResumePct } from '../../services/traktService';
import { loadSubtitleStyle, type SubtitleStyle } from '../../utils/subtitleStyle';
import { PlayerSettingsMenu } from './PlayerSettingsMenu';
import { useAmbientLight } from './useAmbientLight';
import { buildHandoffLink, type MobileHandoff } from '../../utils/mobileHandoff';
import { qrToSvg } from '../../utils/qrEncoder';
import { SeekPreviewThumb } from './SeekPreviewThumb';
import { useSleepTimer, formatSleepCountdown } from './useSleepTimer';
import { aspectPrefs, aspectPrefKey } from '../../utils/aspectPrefs';
import { subtitleSyncPrefs, subtitleSyncKey } from '../../utils/subtitleSyncPrefs';
import { ForcedSubtitlesMenu } from './ForcedSubtitlesMenu';
import { ChannelZapOverlay, type PlayerChannel } from './ChannelZapOverlay';
import { useLanguage } from '../../services/languageService';
import { profileService } from '../../services/profileService';
import { trackPrefKey, trackPrefsStorageKey, lerTrackPref, gravarTrackPref } from '../../utils/mpvTrackPrefs';
import './VideoPlayer.css';

import type { MovieVersion } from '../../services/movieVersionService';
import type { SwitchableContent } from './PlayerSettingsMenu';

// Live TV quality variant type (matches LiveTV.tsx structure)
export interface QualityVariant<TChannel = unknown> {
    channel: TChannel;
    quality: string;
    priority: number;
    label: string;
}

export interface VideoPlayerProps<TSwitchContent extends SwitchableContent = SwitchableContent> {
    src: string;
    title?: string;
    poster?: string;
    onClose?: () => void;
    autoPlay?: boolean;
    onNextEpisode?: () => void;
    onPreviousEpisode?: () => void;
    canGoNext?: boolean;
    canGoPrevious?: boolean;
    resumeTime?: number | null; // Time in seconds to resume from
    onTimeUpdate?: (currentTime: number, duration: number) => void; // Callback for video progress
    // Usage stats tracking
    contentId?: string;
    contentType?: 'movie' | 'series' | 'live';
    /** 📱 Item 39: QR pro celular continuar este conteúdo (ausente = sem botão). */
    mobileHandoff?: MobileHandoff;
    genre?: string;
    // For series PiP expand
    seasonNumber?: number;
    episodeNumber?: number;
    /**
     * Identidade do conteúdo para lembrar o idioma do áudio (a mesma chave do
     * MPV: série vale pela série toda, filme pelo filme). Sem nenhum dos dois
     * — canal ao vivo — nada é lembrado.
     */
    prefsMovieId?: string;
    prefsSeriesId?: string;
    // Movie version switching
    movieVersions?: MovieVersion<TSwitchContent>[];
    currentMovieId?: number;
    onSwitchVersion?: (movie: TSwitchContent, currentTime: number) => void;
    // Subtitle search
    tmdbId?: string | number;
    imdbId?: string;
    // If true, movie is already subtitled (has [L] in name), hide subtitle button
    isSubtitled?: boolean;
    // Live TV quality fallback
    liveQualityVariants?: QualityVariant<TSwitchContent>[];
    currentQualityIndex?: number;
    // Live TV zapping (channel list inside the player)
    channelList?: PlayerChannel[];
    onSwitchChannel?: (id: string | number) => void;
    /** Override the end-of-video countdown texts (e.g. movie queue: "A seguir em"). */
    nextCountdownLabel?: string;
    nextActionLabel?: string;
    /** Live TV mini-EPG shown under the title (now / next + progress). */
    liveEpg?: {
        nowTitle: string;
        timeRange?: string;
        progressPct?: number;
        nextTitle?: string;
    };
}

function VideoPlayerImpl<TSwitchContent extends SwitchableContent = SwitchableContent>({
    src,
    title,
    poster,
    onClose,
    autoPlay = false,
    onNextEpisode,
    onPreviousEpisode,
    canGoNext,
    canGoPrevious,
    resumeTime,
    onTimeUpdate,
    contentId,
    contentType = 'movie',
    mobileHandoff,
    genre,
    seasonNumber,
    episodeNumber,
    prefsMovieId,
    prefsSeriesId,
    movieVersions,
    currentMovieId,
    onSwitchVersion,
    tmdbId,
    imdbId,
    isSubtitled,
    liveQualityVariants,
    currentQualityIndex = 0,
    channelList,
    onSwitchChannel,
    nextCountdownLabel,
    nextActionLabel,
    liveEpg
}: VideoPlayerProps<TSwitchContent>) {
    const { videoRef, state, controls } = useVideoPlayer();
    const { t } = useLanguage();
    const [streamErrorToast, setStreamErrorToast] = useState<string | null>(null);
    // ⛔ Falha terminal de stream: sem isso o useHls destruía o Hls e o
    // callback era no-op (só agia em live com 2+ variantes, o caso raro) — o
    // detach do hls.js não dispara 'error' no elemento, então nem state.error
    // acendia: ficava "Carregando..." pra sempre, sem toast e sem retry.
    const [fatalStreamError, setFatalStreamError] = useState(false);
    // Bump reinicializa a MESMA fonte no useHls ("Tentar novamente").
    const [streamReloadToken, setStreamReloadToken] = useState(0);

    // Endereço reserva: se o provedor tem reserva e o principal caiu com o
    // vídeo aberto, o main devolve a MESMA URL no outro endereço. Uma vez por
    // fonte; sem reserva cadastrada nem se pergunta nada na hora do erro.
    const temReservaRef = useRef(false);
    const reservaTentadaRef = useRef<string | null>(null);
    const [srcDaReserva, setSrcDaReserva] = useState<{ de: string; para: string } | null>(null);
    const srcEmUso = srcDaReserva && srcDaReserva.de === src ? srcDaReserva.para : src;
    useEffect(() => {
        void window.ipcRenderer?.invoke('provider:reserva-cadastrada')
            .then((r: unknown) => { temReservaRef.current = r === true; })
            .catch(() => { /* sem reserva */ });
    }, []);
    // true = a pergunta foi feita (o `seguir` roda depois dela, se a URL não trocar).
    const tentarEnderecoReserva = useCallback((seguir: () => void): boolean => {
        if (!temReservaRef.current || reservaTentadaRef.current === src) return false;
        reservaTentadaRef.current = src;
        void window.ipcRenderer.invoke('provider:url-falhou', { url: srcEmUso })
            .then((r: { success?: boolean; url?: string } | null) => {
                if (r?.success && r.url) {
                    setFatalStreamError(false);
                    setSrcDaReserva({ de: src, para: r.url });
                } else {
                    seguir();
                }
            })
            .catch(seguir);
        return true;
    }, [src, srcEmUso]);

    const retryStream = useCallback(() => {
        setFatalStreamError(false);
        const recarregar = () => setStreamReloadToken(n => n + 1);
        if (!tentarEnderecoReserva(recarregar)) recarregar();
    }, [tentarEnderecoReserva]);

    // Handle stream error for fallback
    const handleStreamError = useCallback(() => {
        const seguir = () => {
            if (contentType === 'live' && liveQualityVariants && liveQualityVariants.length > 1) {
                // Find next lower quality variant
                const nextIndex = currentQualityIndex + 1;
                if (nextIndex < liveQualityVariants.length && onSwitchVersion) {
                    const nextVariant = liveQualityVariants[nextIndex];
                    setStreamErrorToast(`${t('player', 'streamFallback')} ${nextVariant.label}...`);
                    setTimeout(() => setStreamErrorToast(null), 3000);
                    onSwitchVersion(nextVariant.channel, 0);
                } else {
                    console.warn('[Fallback] No more quality variants available');
                    setFatalStreamError(true);
                }
                return;
            }
            // Sem variante pra cair (VOD, ou canal com uma fonte só): antes daqui
            // não acontecia NADA — o usuário ficava no spinner eterno.
            setFatalStreamError(true);
        };
        if (!tentarEnderecoReserva(seguir)) seguir();
    }, [contentType, liveQualityVariants, currentQualityIndex, onSwitchVersion, t, tentarEnderecoReserva]);

    // ⏪ Item 15: timeshift — o main copia o canal pra um HLS local com
    // janela de ~30 min e o player passa a tocar do buffer (pause real).
    const [timeshiftUrl, setTimeshiftUrl] = useState<string | null>(null);
    const [timeshiftBusy, setTimeshiftBusy] = useState(false);
    // reportBandwidth so aqui: este e o player PRINCIPAL. O mosaico de favoritos
    // e o mini-player tambem usam o useHls, e a banda de uma miniatura nao pode
    // definir o buffer da proxima reproducao de verdade.
    // 🔊 Idioma de áudio lembrado por filme/série e por perfil, no mesmo mapa
    // do MPV (o subLang do mesmo conteúdo fica intacto: gravarTrackPref mescla).
    const audioPrefKey = contentType === 'live' ? null : trackPrefKey(prefsMovieId, prefsSeriesId);
    const audioPrefKeyRef = useRef(audioPrefKey);
    useEffect(() => { audioPrefKeyRef.current = audioPrefKey; }, [audioPrefKey]);
    const lerAudioPref = useCallback((): string | null => {
        const chave = audioPrefKeyRef.current;
        if (!chave) return null;
        return lerTrackPref(trackPrefsStorageKey(profileService.getActiveProfile()?.id), chave)?.audioLang ?? null;
    }, []);
    // As faixas só existem depois do manifesto: o hls avisa e o menu relê (inclusive
    // se já estiver aberto), em vez de mostrar a faixa antiga como ativa.
    const [audioTracksVersion, setAudioTracksVersion] = useState(0);
    const onAudioTracksChange = useCallback(() => setAudioTracksVersion(v => v + 1), []);
    const hlsRef = useHls({ src: timeshiftUrl ?? srcEmUso, videoRef, onStreamError: handleStreamError, reloadToken: streamReloadToken, reportBandwidth: true, audioLangPreferido: lerAudioPref, onAudioTracksChange });

    // Sleep timer: pauses playback when the countdown hits zero.
    const sleepTimer = useSleepTimer(useCallback(() => {
        videoRef.current?.pause();
        setStreamErrorToast(t('player', 'sleepTimerPaused'));
        setTimeout(() => setStreamErrorToast(null), 5000);
    }, [videoRef, t]));

    // Tray menu mirror: report playback state; obey play/pause/stop clicks.
    useEffect(() => {
        try {
            window.ipcRenderer?.send('media:state', { hasMedia: true, playing: state.playing, title: title || '' });
        } catch { /* older preloads block the channel */ }
    }, [state.playing, title]);
    useEffect(() => () => {
        try {
            window.ipcRenderer?.send('media:state', { hasMedia: false, playing: false, title: '' });
        } catch { /* ignore */ }
    }, []);
    useEffect(() => {
        if (!window.ipcRenderer) return;
        const handler = (_event: unknown, action: unknown, arg?: unknown) => {
            // Commands come from the tray menu AND the phone web-remote.
            if (action === 'togglePlay') controls.togglePlay();
            else if (action === 'stop') onClose?.();
            else if (action === 'mute') controls.toggleMute();
            else if (action === 'volumeUp') controls.setVolume(Math.min(1, state.volume + 0.1));
            else if (action === 'volumeDown') controls.setVolume(Math.max(0, state.volume - 0.1));
            else if (action === 'seek' && typeof arg === 'number') {
                controls.seek(Math.max(0, Math.min(state.duration || 0, (videoRef.current?.currentTime ?? state.currentTime) + arg)));
            }
            else if (action === 'sleep' && typeof arg === 'number') {
                // 😴 Sleep remoto (controle web): 0 cancela o timer.
                if (arg > 0) sleepTimer.start(arg);
                else sleepTimer.cancel();
            }
            // 'next'/'previous' are list-level — ignored by the modal player on
            // purpose: live zap is LiveTV's, episode/queue skip is
            // AsyncVideoPlayer's. Handling them here too would skip twice.
        };
        window.ipcRenderer.on('media:control', handler);
        return () => { window.ipcRenderer?.off('media:control', handler); };
    }, [controls, onClose, videoRef, state.volume, state.duration, state.currentTime, sleepTimer]);

    // OS media integration: hardware media keys + Windows media overlay (SMTC)
    useMediaSession({
        videoRef,
        playing: state.playing,
        title,
        poster,
        contentType,
        seasonNumber,
        episodeNumber,
        onNext: onNextEpisode,
        onPrevious: onPreviousEpisode,
        canGoNext,
        canGoPrevious
    });


    const [showControls, setShowControls] = useState(true);
    const [seeking, setSeeking] = useState(false);
    const [showVolumeSlider, setShowVolumeSlider] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [showDeviceSelector, setShowDeviceSelector] = useState(false);
    const [castingDevice, setCastingDevice] = useState<{ id: string; name: string; type: 'dlna' | 'chromecast' | 'airplay' } | null>(null);
    const [hoverTime, setHoverTime] = useState<number | null>(null);
    // Subtitle sync offset (seconds); adjusted from the gear menu in 0.5s steps.
    // Lembrado por conteudo (utils/subtitleSyncPrefs): trocar de episodio faz o
    // AsyncVideoPlayer voltar pra tela de carregamento e DESMONTAR este player,
    // entao o ajuste ia embora a cada episodio. Mesmo padrao do aspectMode.
    const [subtitleOffset, setSubtitleOffset] = useState(0);
    const subSyncKey = subtitleSyncKey(contentType, contentId);
    useEffect(() => {
        const salvo = subtitleSyncPrefs.get(subSyncKey);
        queueMicrotask(() => setSubtitleOffset(salvo));
    }, [subSyncKey]);
    const ajustarSincronia = useCallback((delta: number) => {
        setSubtitleOffset(anterior => {
            // Passo de meio segundo, como o menu da engrenagem sempre usou.
            const proximo = Math.round((anterior + delta) * 2) / 2;
            subtitleSyncPrefs.set(subtitleSyncKey(contentType, contentId), proximo);
            return proximo;
        });
    }, [contentType, contentId]);
    // Aspect ratio mode (gear menu): how the video fills the stage.
    // Default 'fill' (cover) = the player's historical rendering; 'original'
    // shows the full frame uncropped (letterbox for 4:3 content). The chosen
    // mode is remembered per content (utils/aspectPrefs), so a 4:3 channel
    // keeps its mode across sessions and zapping.
    const [aspectMode, setAspectMode] = useState<'original' | 'stretch' | 'fill' | 'zoom'>('fill');
    useEffect(() => {
        const saved = aspectPrefs.get(aspectPrefKey(contentType, contentId));
        queueMicrotask(() => setAspectMode(saved ?? 'fill'));
    }, [contentType, contentId]);
    const chooseAspectMode = useCallback((mode: 'original' | 'stretch' | 'fill' | 'zoom') => {
        setAspectMode(mode);
        aspectPrefs.set(aspectPrefKey(contentType, contentId), mode);
    }, [contentType, contentId]);
    const aspectStyle: React.CSSProperties =
        aspectMode === 'stretch' ? { objectFit: 'fill' }
        : aspectMode === 'fill' ? { objectFit: 'cover' }
        : aspectMode === 'zoom' ? { objectFit: 'contain', transform: 'scale(1.33)' }
        : { objectFit: 'contain' };
    const [hoverPosition, setHoverPosition] = useState(0);

    // 🔊 Volume boost (>100%) via WebAudio GainNode — o grafo é criado só no
    // primeiro boost (createMediaElementSource captura o áudio do elemento;
    // streams sem CORS ficariam mudos à toa se fosse criado sempre).
    const [volumeBoost, setVolumeBoost] = useState(1);
    // 🎚️ Normalização (tecla N): compressor aplaina os picos (comerciais,
    // trocas de canal) — mesmo grafo lazy do boost.
    const [audioNormalize, setAudioNormalize] = useState(() => localStorage.getItem('neostream_audio_normalize') === '1');
    const audioGraphRef = useRef<{ ctx: AudioContext; source: MediaElementAudioSourceNode; gain: GainNode; comp: DynamicsCompressorNode | null } | null>(null);
    const ensureAudioGraph = useCallback((): boolean => {
        const video = videoRef.current;
        if (!video) return false;
        if (audioGraphRef.current) return true;
        try {
            const ctx = new AudioContext();
            const source = ctx.createMediaElementSource(video);
            const gain = ctx.createGain();
            source.connect(gain);
            gain.connect(ctx.destination);
            audioGraphRef.current = { ctx, source, gain, comp: null };
            return true;
        } catch (err) {
            console.warn('[Player] grafo de áudio indisponível:', err);
            return false;
        }
    }, [videoRef]);
    /** Reconecta source→(compressor?)→gain conforme a normalização. */
    const wireAudioGraph = useCallback((normalize: boolean) => {
        const graph = audioGraphRef.current;
        if (!graph) return;
        graph.source.disconnect();
        graph.comp?.disconnect();
        if (normalize) {
            if (!graph.comp) {
                const comp = graph.ctx.createDynamicsCompressor();
                comp.threshold.value = -24;
                comp.knee.value = 30;
                comp.ratio.value = 6;
                comp.attack.value = 0.003;
                comp.release.value = 0.25;
                graph.comp = comp;
            }
            graph.source.connect(graph.comp);
            graph.comp.connect(graph.gain);
        } else {
            graph.source.connect(graph.gain);
        }
    }, []);
    const applyVolumeBoost = useCallback((mult: number) => {
        const clamped = clampBoost(mult);
        setVolumeBoost(clamped);
        if (clamped <= 1 && !audioGraphRef.current) return; // lazy: cria só quando precisa
        if (!ensureAudioGraph()) return;
        const graph = audioGraphRef.current;
        if (!graph) return;
        graph.gain.gain.value = clamped;
        void graph.ctx.resume();
    }, [ensureAudioGraph]);
    const toggleNormalize = useCallback(() => setAudioNormalize(v => !v), []);
    useEffect(() => {
        localStorage.setItem('neostream_audio_normalize', audioNormalize ? '1' : '0');
        if (audioNormalize && !ensureAudioGraph()) return;
        wireAudioGraph(audioNormalize);
        if (audioNormalize && audioGraphRef.current) void audioGraphRef.current.ctx.resume();
    }, [audioNormalize, ensureAudioGraph, wireAudioGraph]);

    // 🎨 Filtros de vídeo (tecla V cicla os presets; escolha persistida).
    const [videoFilter, setVideoFilter] = useState(() => localStorage.getItem('neostream_video_filter') || 'normal');
    const cycleVideoFilter = useCallback(() => {
        const next = nextVideoFilter(videoFilter).id;
        localStorage.setItem('neostream_video_filter', next);
        setVideoFilter(next);
    }, [videoFilter]);

    // 💬 Estilo da legenda (tamanho/fundo/cor) persistido.
    const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(() => loadSubtitleStyle(localStorage.getItem('neostream_subtitle_style')));
    const applySubtitleStyle = useCallback((next: SubtitleStyle) => {
        setSubtitleStyle(next);
        localStorage.setItem('neostream_subtitle_style', JSON.stringify(next));
    }, []);

    // 📻 Modo rádio: tela preta com o áudio seguindo (clique volta).
    const [radioMode, setRadioMode] = useState(false);
    // 🎬 Item 29: modo cinema — vinheta + luz ambiente da cor do filme.
    const [cinemaMode, setCinemaMode] = useState(() => localStorage.getItem('neostream_cinema_mode') === '1');
    // 📱 Item 39: overlay com QR pro celular continuar o conteúdo atual.
    const [showHandoffQr, setShowHandoffQr] = useState(false);
    const toggleCinemaMode = () => {
        const next = !cinemaMode;
        localStorage.setItem('neostream_cinema_mode', next ? '1' : '0');
        setCinemaMode(next);
    };

    // 🗔 Maximizar/restaurar a janela do app direto da barra do player (o
    // window:maximize do main já é um toggle; is-maximized diz o estado atual).
    const hasWindowControls = typeof window !== 'undefined' && !!window.ipcRenderer;
    const [windowMaximized, setWindowMaximized] = useState(false);
    useEffect(() => {
        if (!hasWindowControls) return;
        window.ipcRenderer.invoke('window:is-maximized')
            .then((v: unknown) => setWindowMaximized(!!v))
            .catch(() => undefined);
    }, [hasWindowControls]);
    const toggleWindowMaximize = useCallback(() => {
        if (!hasWindowControls) return;
        window.ipcRenderer.invoke('window:maximize')
            .then(() => window.ipcRenderer.invoke('window:is-maximized'))
            .then((v: unknown) => setWindowMaximized(!!v))
            .catch(() => undefined);
    }, [hasWindowControls]);
    useEffect(() => () => {
        try { void audioGraphRef.current?.ctx.close(); } catch { /* ignore */ }
    }, []);

    // 🔁 Repetição A-B (tecla B cicla A → A-B → limpo); volta pro A ao passar do B.
    const [abLoop, setAbLoop] = useState<AbLoopState>({ a: null, b: null });
    // #N041: barra escondida e sem laço A-B -> o tempo é publicado 1x/s em vez
    // de 4x/s (cada publicação re-renderiza o player inteiro).
    const abLoopAtivo = abLoop.a != null || abLoop.b != null;
    useEffect(() => {
        controls.setFineTime(showControls || abLoopAtivo);
    }, [controls, showControls, abLoopAtivo]);
    // 📡 Trakt "assistindo agora": start ao abrir, pause com o progresso ao
    // sair (sem conexão as chamadas são no-op). Episódios usam os números
    // reais das props; o showTitle tira o sufixo SxxEyy do título composto.
    const traktProgressRef = useRef(0);
    useEffect(() => {
        if (state.duration > 0) traktProgressRef.current = (state.currentTime / state.duration) * 100;
    }, [state.currentTime, state.duration]);
    useEffect(() => {
        if (!title || (contentType !== 'movie' && contentType !== 'series')) return;
        const target = contentType === 'movie'
            ? { kind: 'movie' as const, title }
            : (seasonNumber != null && episodeNumber != null
                ? {
                    kind: 'episode' as const,
                    showTitle: title.replace(/\s*[-–—·:]?\s*S\d{1,2}\s*E\d{1,3}.*$/i, '').trim() || title,
                    season: seasonNumber,
                    episode: episodeNumber,
                }
                : null);
        if (!target) return;
        void traktScrobble(target, 'start', 0);
        return () => {
            void traktScrobble(target, 'pause', traktProgressRef.current);
        };
    }, [contentType, title, seasonNumber, episodeNumber]);
    // ▶️ Retomada via Trakt com "maior progresso vence" (item 44): compara
    // o % pausado lá com o progresso local e pula pro que estiver mais à
    // frente. Uma tentativa por mount, só filmes, e só no comecinho.
    const traktResumeTriedRef = useRef(false);
    useEffect(() => {
        if (traktResumeTriedRef.current) return;
        if (contentType !== 'movie' || !title || state.duration <= 0) return;
        traktResumeTriedRef.current = true;
        void getTraktResumePct(title).then(pct => {
            if (pct == null || pct <= 1 || pct >= 95) return;
            const target = (pct / 100) * state.duration;
            const localPct = ((resumeTime || 0) / state.duration) * 100;
            if (pct > localPct + 1 && target > 30 && state.currentTime < target) {
                controls.seek(target);
            }
        });
    }, [contentType, title, resumeTime, state.duration, state.currentTime, controls]);

    // ✓ Confirmação visível quando o visto sincroniza no Trakt.
    const [traktToast, setTraktToast] = useState(false);
    useEffect(() => {
        const onSynced = () => {
            setTraktToast(true);
            setTimeout(() => setTraktToast(false), 3500);
        };
        window.addEventListener('trakt:synced', onSynced);
        return () => window.removeEventListener('trakt:synced', onSynced);
    }, []);
    // ✂️ Exporta o intervalo A–B como clipe (ffmpeg -c copy no main).
    const [clipStatus, setClipStatus] = useState<'idle' | 'busy' | 'ok' | 'fail'>('idle');
    const exportClip = useCallback(async () => {
        if (abLoop.a == null || abLoop.b == null || clipStatus === 'busy') return;
        setClipStatus('busy');
        const result = await window.ipcRenderer.invoke('clip:export', { url: src, start: abLoop.a, end: abLoop.b, title })
            .catch(() => null) as { success?: boolean } | null;
        setClipStatus(result?.success ? 'ok' : 'fail');
    }, [abLoop, clipStatus, src, title]);
    // 🔖 Marcadores de posição (X marca; Shift+X abre o painel; null = fechado).
    const [bookmarkPanel, setBookmarkPanel] = useState<VideoBookmark[] | null>(null);
    const [bookmarkFlash, setBookmarkFlash] = useState(false);
    const addBookmark = useCallback(() => {
        if (!contentId || contentType === 'live') return;
        const updated = bookmarkService.add(contentId, videoRef.current?.currentTime ?? state.currentTime);
        setBookmarkPanel(prev => (prev !== null ? updated : prev));
        setBookmarkFlash(true);
        setTimeout(() => setBookmarkFlash(false), 1200);
    }, [contentId, contentType, state.currentTime, videoRef]);
    const toggleBookmarkPanel = useCallback(() => {
        if (!contentId || contentType === 'live') return;
        setBookmarkPanel(prev => (prev === null ? bookmarkService.list(contentId) : null));
    }, [contentId, contentType]);
    useEffect(() => {
        const target = abLoopTarget(state.currentTime, abLoop);
        if (target != null) controls.seek(target);
    }, [state.currentTime, abLoop, controls]);

    // 📊 Nerd stats (tecla I): coleta 1x/s enquanto o overlay está aberto.
    interface PlayerStats { width: number; height: number; dropped: number; total: number; bufferAheadSec: number; bitrateKbps: number | null }
    const [showStats, setShowStats] = useState(false);
    const [stats, setStats] = useState<PlayerStats | null>(null);
    useEffect(() => {
        if (!showStats) { queueMicrotask(() => setStats(null)); return; }
        const collect = () => {
            const video = videoRef.current;
            if (!video) return;
            const q = video.getVideoPlaybackQuality?.();
            const hls = hlsRef.current;
            const level = hls && hls.currentLevel >= 0 ? hls.levels?.[hls.currentLevel] : undefined;
            let bufferAheadSec = 0;
            for (let i = 0; i < video.buffered.length; i++) {
                if (video.buffered.start(i) <= video.currentTime && video.currentTime <= video.buffered.end(i)) {
                    bufferAheadSec = video.buffered.end(i) - video.currentTime;
                    break;
                }
            }
            setStats({
                width: video.videoWidth,
                height: video.videoHeight,
                dropped: q?.droppedVideoFrames ?? 0,
                total: q?.totalVideoFrames ?? 0,
                bufferAheadSec,
                bitrateKbps: level?.bitrate ? Math.round(level.bitrate / 1000) : null
            });
        };
        queueMicrotask(collect);
        const timer = setInterval(collect, 1000);
        return () => clearInterval(timer);
    }, [showStats, videoRef, hlsRef]);

    // ,/. — quadro a quadro (~30fps) com o vídeo pausado.
    const stepFrame = useCallback((deltaSec: number) => {
        const video = videoRef.current;
        if (!video || !video.paused) return;
        const max = Number.isFinite(video.duration) ? video.duration : Number.MAX_SAFE_INTEGER;
        video.currentTime = Math.max(0, Math.min(max, video.currentTime + deltaSec));
    }, [videoRef]);

    // 📸 Screenshot do quadro atual (tecla S): canvas → PNG → dialog no main.
    const captureFrame = useCallback(async () => {
        const video = videoRef.current;
        if (!video || !video.videoWidth || !window.ipcRenderer) return;
        try {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            canvas.getContext('2d')?.drawImage(video, 0, 0);
            const dataUrl = canvas.toDataURL('image/png');
            const result = await window.ipcRenderer.invoke('player:save-frame', { dataUrl, name: title || 'frame' });
            if (result?.success) {
                setStreamErrorToast(t('player', 'frameSaved'));
                setTimeout(() => setStreamErrorToast(null), 4000);
            }
        } catch (err) {
            // Canvas taint (stream sem CORS) ou dialog cancelado.
            console.warn('[Player] screenshot falhou:', err);
            setStreamErrorToast(t('player', 'frameError'));
            setTimeout(() => setStreamErrorToast(null), 4000);
        }
    }, [videoRef, title, t]);
    const {
        subtitlesEnabled,
        setSubtitlesEnabled,
        subtitleLoading,
        subtitleLanguage,
        vttContent,
        legendaNaTela,
        subtitleWarning,
        isForcedSubtitle,
        forcedEnabledForSession,
        handleSubtitleToggle,
        handleSubtitleLanguageSelect,
        handleSubtitlesOff,
        handleOpenSubtitleFile,
        diskSubtitleName,
        handleForcedSessionToggle
    } = useSubtitleManager({ title, tmdbId, imdbId, seasonNumber, episodeNumber, videoRef });

    // HLS audio tracks — snapshotted when the settings menu opens (live
    // streams occasionally expose more than one language).
    const [audioTracks, setAudioTracks] = useState<{ id: number; label: string; active: boolean }[]>([]);
    useEffect(() => {
        if (!showSettings) return;
        const hls = hlsRef.current;
        if (!hls || !hls.audioTracks || hls.audioTracks.length === 0) {
            setAudioTracks([]);
            return;
        }
        setAudioTracks(hls.audioTracks.map((track, i) => ({
            id: i,
            label: track.name || track.lang || `Áudio ${i + 1}`,
            active: i === hls.audioTrack
        })));
    }, [showSettings, hlsRef, audioTracksVersion]);

    const handleSelectAudioTrack = (id: number) => {
        const hls = hlsRef.current;
        if (!hls) return;
        hls.audioTrack = id;
        const escolhida = hls.audioTracks?.[id];
        const chave = audioPrefKeyRef.current;
        const idioma = (escolhida?.lang || escolhida?.name || '').toLowerCase();
        if (chave && idioma) {
            gravarTrackPref(trackPrefsStorageKey(profileService.getActiveProfile()?.id), chave, { audioLang: idioma });
        }
        setAudioTracks(tracks => tracks.map(tr => ({ ...tr, active: tr.id === id })));
    };
    const containerRef = useRef<HTMLDivElement>(null);
    const ambientColor = useAmbientLight(videoRef, cinemaMode);
    const progressRef = useRef<HTMLDivElement>(null);

    const hideControlsTimeoutRef = React.useRef<ReturnType<typeof setTimeout>>(undefined);

    const resetHideControlsTimer = useCallback(() => {
        setShowControls(true);
        if (hideControlsTimeoutRef.current) {
            clearTimeout(hideControlsTimeoutRef.current);
        }
        hideControlsTimeoutRef.current = setTimeout(() => {
            if (state.playing && !seeking) {
                setShowControls(false);
            }
        }, 3000);
    }, [state.playing, seeking]);

    // State for PiP resume time (if same content was in PiP)
    const [pipResumeTime, setPipResumeTime] = useState<number | null>(null);

    // Close PiP when VideoPlayer opens and get resume time if same content
    useEffect(() => {
        const closePipAndGetTime = async () => {
            if (!window.ipcRenderer) return;

            try {
                const state = await window.ipcRenderer.invoke('pip:close-and-get');
                if (state.isOpen && state.content) {
                    // Check if same content was in PiP
                    const isSameContent =
                        (contentId && state.content.contentId === contentId) ||
                        (src && state.content.src === src);

                    if (isSameContent && state.content.currentTime && state.content.currentTime > 0) {
                        setPipResumeTime(state.content.currentTime);
                    }
                }
            } catch (error) {
                console.error('[VideoPlayer] Error closing PiP:', error);
            }
        };

        closePipAndGetTime();
    }, [contentId, src]);

    // Apply PiP resume time when video is ready
    useEffect(() => {
        if (pipResumeTime !== null && videoRef.current && state.duration > 0) {
            videoRef.current.currentTime = pipResumeTime;
            setPipResumeTime(null); // Clear after applying
        }
    }, [pipResumeTime, state.duration, videoRef]);

    useEffect(() => {
        // Deferred: the reset shows the controls (setState) synchronously.
        queueMicrotask(resetHideControlsTimer);
        return () => {
            if (hideControlsTimeoutRef.current) {
                clearTimeout(hideControlsTimeoutRef.current);
            }
        };
    }, [resetHideControlsTimer, state.fullscreen]);

    // Handle auto-play (respects the shouldAutoPlayNextEpisode setting)
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;

        // Check if we should auto-play (either autoPlay prop or from episode transition)
        const shouldAutoPlay = localStorage.getItem('shouldAutoPlayNextEpisode');

        // Clear the flag after reading
        if (shouldAutoPlay !== null) {
            localStorage.removeItem('shouldAutoPlayNextEpisode');

            if (shouldAutoPlay === 'true') {
                video.play();
            } else {
                // Don't play, let user manually start
            }
        } else if (autoPlay) {
            // Normal autoPlay behavior for initial video load
            video.play();
        }
    }, [autoPlay, src, videoRef]);

    // Resume from saved time
    useEffect(() => {
        if (!resumeTime || !videoRef.current) return;

        const video = videoRef.current;

        const setResumeTime = () => {
            if (video && resumeTime) {
                // Only seek if not already at or past the resume point
                if (Math.abs(video.currentTime - resumeTime) > 5) {
                    video.currentTime = resumeTime;
                }
            }
        };

        // If metadata is already loaded, set time immediately
        if (video.readyState >= 2) {
            setResumeTime();
        } else {
            // Otherwise, wait for metadata to load (once only)
            video.addEventListener('loadedmetadata', setResumeTime, { once: true });
            video.addEventListener('canplay', setResumeTime, { once: true });
        }

        return () => {
            video.removeEventListener('loadedmetadata', setResumeTime);
            video.removeEventListener('canplay', setResumeTime);
        };
    }, [resumeTime, src, videoRef]);

    // Time update tracker
    useEffect(() => {
        if (!onTimeUpdate || !videoRef.current) return;

        const video = videoRef.current;

        const handleTimeUpdate = () => {
            onTimeUpdate(video.currentTime, video.duration || 0);
        };

        video.addEventListener('timeupdate', handleTimeUpdate);
        return () => video.removeEventListener('timeupdate', handleTimeUpdate);
    }, [onTimeUpdate, videoRef]);

    // Usage stats tracking - start session on play, end on pause/unmount
    useEffect(() => {
        if (!contentId || !title) return;

        const handlePlay = () => {
            usageStatsService.startSession(contentId, contentType, title, genre);
        };

        const handlePause = () => {
            usageStatsService.endSession();
        };

        const video = videoRef.current;
        if (video) {
            video.addEventListener('play', handlePlay);
            video.addEventListener('pause', handlePause);
            video.addEventListener('ended', handlePause);
        }

        return () => {
            // End session when component unmounts
            usageStatsService.endSession();
            if (video) {
                video.removeEventListener('play', handlePlay);
                video.removeEventListener('pause', handlePause);
                video.removeEventListener('ended', handlePause);
            }
        };
    }, [contentId, contentType, title, genre, videoRef]);

    // ⏰ Limite diário de tela / janela de horário do perfil. A regra mora no
    // `useKidsWatchGate` porque o PiP, o mosaico, o MPV e o cast precisam da
    // MESMA decisão — quando ela vivia aqui, todos eles passavam por fora.
    const kidsLimitReached = useKidsWatchGate(videoRef);


    // Live TV recording (DVR) — ffmpeg in the main process copies the stream.
    const [recording, setRecording] = useState<{ id: string; seconds: number } | null>(null);

    // ⏪ Item 15: liga/desliga o buffer local e troca a fonte do player.
    const toggleTimeshift = async () => {
        if (timeshiftBusy) return;
        if (timeshiftUrl) {
            // "AO VIVO": volta pro stream direto do provedor.
            setTimeshiftUrl(null);
            void window.ipcRenderer.invoke('timeshift:stop').catch(() => undefined);
            return;
        }
        setTimeshiftBusy(true);
        setRecToast(`⏪ ${t('player', 'timeshiftStarting')}`);
        const result = await window.ipcRenderer.invoke('timeshift:start', { url: src })
            .catch(() => null) as { success?: boolean; url?: string; error?: string } | null;
        setTimeshiftBusy(false);
        if (result?.success && result.url) {
            setTimeshiftUrl(result.url);
            setRecToast(`⏪ ${t('player', 'timeshiftOn')}`);
            setTimeout(() => setRecToast(null), 4000);
        } else {
            setRecToast(`${t('player', 'timeshiftFailed')}${result?.error ? `: ${result.error}` : ''}`);
            setTimeout(() => setRecToast(null), 5000);
        }
    };
    // Fonte nova = erro anterior não vale mais.
    useEffect(() => { queueMicrotask(() => setFatalStreamError(false)); }, [src]);

    // Zap/troca de fonte desliga o timeshift (o buffer é do canal anterior);
    // desmontar o player também derruba a sessão no main.
    useEffect(() => {
        queueMicrotask(() => setTimeshiftUrl(null));
        return () => {
            void window.ipcRenderer.invoke('timeshift:stop').catch(() => undefined);
        };
    }, [src]);
    const [recToast, setRecToast] = useState<string | null>(null);

    useEffect(() => {
        if (contentType !== 'live') return;
        const onProgress = (_e: unknown, data: { id: string; seconds: number }) => {
            setRecording(prev => (prev && prev.id === data.id ? { ...prev, seconds: data.seconds } : prev));
        };
        const onStopped = (_e: unknown, data: { id: string; file: string; error?: string }) => {
            setRecording(prev => (prev && prev.id === data.id ? null : prev));
            setRecToast(data.error ? t('player', 'recordingFailed') : `${t('player', 'recordingSaved')}: ${data.file}`);
            setTimeout(() => setRecToast(null), 6000);
        };
        window.ipcRenderer.on('dvr:progress', onProgress);
        window.ipcRenderer.on('dvr:stopped', onStopped);
        return () => {
            window.ipcRenderer.off('dvr:progress', onProgress);
            window.ipcRenderer.off('dvr:stopped', onStopped);
        };
    }, [contentType, t]);

    const toggleRecording = async () => {
        if (recording) {
            await window.ipcRenderer.invoke('dvr:stop', { id: recording.id });
            return;
        }
        // 💾 Estimativa pré-REC: espaço livre e horas aproximadas (~2 GB/h de TS).
        const free = await window.ipcRenderer.invoke('dvr:disk-free').catch(() => null) as { success?: boolean; freeBytes?: number } | null;
        if (free?.success && typeof free.freeBytes === 'number') {
            const gigabytes = free.freeBytes / 1e9;
            if (gigabytes < 1) {
                setRecToast(`💾 ${t('player', 'recNoSpace')}`);
                setTimeout(() => setRecToast(null), 5000);
                return;
            }
            setRecToast(`💾 ${gigabytes.toFixed(1)} GB · ~${Math.max(1, Math.floor(gigabytes / 2))}h`);
            setTimeout(() => setRecToast(null), 4000);
        }
        const result = await window.ipcRenderer.invoke('dvr:start', { url: src, channelName: title || 'canal' });
        if (result?.success) {
            setRecording({ id: result.id, seconds: 0 });
        } else {
            setRecToast(`${t('player', 'recordingFailed')}${result?.error ? `: ${result.error}` : ''}`);
            setTimeout(() => setRecToast(null), 5000);
        }
    };

    // Live TV zapping: channel list overlay + PageUp/PageDown channel hop.
    const [showChannelList, setShowChannelList] = useState(false);
    const zapEnabled = contentType === 'live' && !!channelList?.length && !!onSwitchChannel;

    // TV-style digit jump: type the channel number, it switches after a beat.
    const [digitBuffer, setDigitBuffer] = useState('');
    const digitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        if (!zapEnabled) return;
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
            if (!/^[0-9]$/.test(e.key)) return;
            e.preventDefault();
            setDigitBuffer(prev => {
                const next = (prev + e.key).slice(0, 4);
                if (digitTimerRef.current) clearTimeout(digitTimerRef.current);
                digitTimerRef.current = setTimeout(() => {
                    setDigitBuffer('');
                    const num = Number(next);
                    const hit = channelList!.find(c => c.num === num);
                    if (hit && String(hit.id) !== String(contentId)) onSwitchChannel!(hit.id);
                }, 1400);
                return next;
            });
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            if (digitTimerRef.current) clearTimeout(digitTimerRef.current);
        };
    }, [zapEnabled, channelList, contentId, onSwitchChannel]);

    useEffect(() => {
        if (!zapEnabled) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'PageUp' && e.key !== 'PageDown') return;
            e.preventDefault();
            const list = channelList!;
            const idx = list.findIndex(c => String(c.id) === String(contentId));
            if (idx === -1) return;
            // PageUp = previous channel in the list, PageDown = next (TV-style CH±).
            // Wraps around at both ends, like the tray / phone next-previous in
            // LiveTV, the mini player and the PiP (#D029): at the last channel
            // PgDn used to do nothing while the tray went back to the first.
            const delta = e.key === 'PageDown' ? 1 : -1;
            const next = list[(idx + delta + list.length) % list.length];
            // One-channel list: the neighbour is the channel itself — don't reload it.
            if (next && String(next.id) !== String(contentId)) onSwitchChannel!(next.id);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [zapEnabled, channelList, contentId, onSwitchChannel]);

    // Next-episode countdown when the video ends (cancelable, Netflix-style).
    const [nextEpCountdown, setNextEpCountdown] = useState<number | null>(null);
    const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const clearNextEpCountdown = useCallback(() => {
        if (countdownTimerRef.current) {
            clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
        }
        setNextEpCountdown(null);
    }, []);

    const goToNextEpisode = useCallback((autoPlay: boolean) => {
        clearNextEpCountdown();
        localStorage.setItem('shouldAutoPlayNextEpisode', autoPlay ? 'true' : 'false');
        onNextEpisode?.();
    }, [clearNextEpCountdown, onNextEpisode]);

    useEffect(() => {
        if (!videoRef.current || !onNextEpisode || !canGoNext) return;

        const video = videoRef.current;

        const handleEnded = async () => {
            const { playbackService } = await import('../../services/playbackService');
            const config = playbackService.getConfig();

            if (!config.autoPlayNextEpisode) {
                // Autoplay off: offer the next episode, don't count down.
                setNextEpCountdown(-1);
                return;
            }

            // Count down from 5, then advance (the 0-watcher effect below fires it).
            setNextEpCountdown(5);
            countdownTimerRef.current = setInterval(() => {
                setNextEpCountdown(prev => (prev === null ? null : prev - 1));
            }, 1000);
        };

        video.addEventListener('ended', handleEnded);
        return () => {
            video.removeEventListener('ended', handleEnded);
        };
    }, [onNextEpisode, canGoNext, videoRef]);

    // Countdown reached zero → advance (deferred; advancing sets state).
    useEffect(() => {
        if (nextEpCountdown === 0) queueMicrotask(() => goToNextEpisode(true));
    }, [nextEpCountdown, goToNextEpisode]);

    // Drop any pending countdown when the source changes or on unmount.
    useEffect(() => clearNextEpCountdown, [src, clearNextEpCountdown]);

    // Add mousemove listener - works both in and out of fullscreen
    useEffect(() => {
        const handleMouseMove = () => {
            setShowControls(true);

            if (hideControlsTimeoutRef.current) {
                clearTimeout(hideControlsTimeoutRef.current);
            }

            hideControlsTimeoutRef.current = setTimeout(() => {
                if (state.playing && !seeking) {
                    setShowControls(false);
                }
            }, 3000);
        };

        // Always add listener to document for better coverage
        document.addEventListener('mousemove', handleMouseMove);

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            if (hideControlsTimeoutRef.current) {
                clearTimeout(hideControlsTimeoutRef.current);
            }
        };
    }, [state.playing, seeking]);

    // Note: SubtitleOverlay component handles its own timeupdate/seeked events

    // Keyboard shortcuts (Space/K/arrows/M/F/C/Escape) — single stable document listener.
    useKeyboardShortcuts({
        showDeviceSelector,
        controls,
        currentTime: state.currentTime,
        lerTempoAtual: () => videoRef.current?.currentTime ?? state.currentTime,
        duration: state.duration,
        volume: state.volume,
        containerRef,
        vttContent,
        setSubtitlesEnabled,
        onClose,
        onFrameStep: stepFrame,
        onToggleStats: () => setShowStats(v => !v),
        onAddBookmark: addBookmark,
        onToggleBookmarks: toggleBookmarkPanel,
        onCycleAbLoop: contentType !== 'live'
            ? () => setAbLoop(prev => cycleAbState(prev, videoRef.current?.currentTime ?? 0))
            : undefined,
        onScreenshot: () => { void captureFrame(); },
        onCycleVideoFilter: cycleVideoFilter,
        onToggleNormalize: toggleNormalize,
        // Esc fecha o que estiver na frente antes de pensar em fechar o filme.
        sobreposicoes: {
            ajustes: showSettings,
            marcadores: bookmarkPanel !== null,
            qr: showHandoffQr,
            fechar: alvo => {
                if (alvo === 'ajustes') setShowSettings(false);
                else if (alvo === 'marcadores') setBookmarkPanel(null);
                else setShowHandoffQr(false);
            }
        }
    });

    // Progress bar hover preview
    const handleProgressHover = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!progressRef.current) return;
        const rect = progressRef.current.getBoundingClientRect();
        const position = (e.clientX - rect.left) / rect.width;
        setHoverPosition(e.clientX - rect.left);
        setHoverTime(position * state.duration);
    };

    const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const clickPosition = (e.clientX - rect.left) / rect.width;
        controls.seek(clickPosition * state.duration);
    };

    const handleProgressMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
        setSeeking(true);
        handleProgressBarClick(e);
    };

    const handleProgressMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
        if (seeking) {
            handleProgressBarClick(e);
        }
    };

    const handleProgressMouseUp = () => {
        setSeeking(false);
    };

    // Barra como slider para teclado e leitor de tela. Com a barra em foco as
    // setas buscam 5 s AQUI e a tecla nao segue para o atalho global do player
    // (que busca 10 s): sem o stopPropagation a busca seria dupla.
    const handleProgressKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        // Shift+seta (30 s) e outras combinacoes sao do atalho global.
        if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
        const alvo = tempoPorTeclaNaBarra(e.key, videoRef.current?.currentTime ?? state.currentTime, state.duration);
        if (alvo === null) return;
        e.preventDefault();
        e.stopPropagation();
        controls.seek(alvo);
    };
    const barraEhSlider = barraTemDuracao(state.duration);

    const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        controls.setVolume(parseFloat(e.target.value));
    };

    const currentTimePercent = percentage(state.currentTime, state.duration);
    const bufferedPercent = percentage(state.buffered, state.duration);

    return (
        <div ref={containerRef} className="video-player-container" onMouseMove={resetHideControlsTimer}>
            {onClose && showControls && (
                <button className="video-player-close" onClick={onClose}>✕</button>
            )}

            {/* 🗔 Maximizar/restaurar a janela (só no desktop e fora do fullscreen real). */}
            {showControls && hasWindowControls && !state.fullscreen && (
                <button
                    className="video-player-winbtn"
                    onClick={toggleWindowMaximize}
                    title={windowMaximized ? t('player', 'restoreWindow') : t('player', 'maximizeWindow')}
                    aria-label={windowMaximized ? t('player', 'restoreWindow') : t('player', 'maximizeWindow')}
                >
                    {windowMaximized ? <Minimize2 size={18} /> : <Maximize size={18} />}
                </button>
            )}


            {title && showControls && (
                <div className="video-player-title">{title}</div>
            )}

            {/* 🔁 A-B loop badge (B key). */}
            {abLoop.a != null && (
                <div style={{
                    position: 'absolute', top: 18, right: 70, zIndex: 1100,
                    display: 'flex', alignItems: 'center', gap: 8,
                    background: 'rgba(var(--ns-accent-rgb), 0.25)',
                    border: '1px solid rgba(var(--ns-accent-rgb), 0.5)',
                    borderRadius: 8, padding: '4px 10px',
                    fontSize: 12, fontWeight: 700, color: 'var(--ns-accent-light)'
                }}>
                    🔁 A{abLoop.b != null ? '–B' : '…'}
                    {abLoop.b != null && contentType !== 'live' && (
                        <button
                            onClick={exportClip}
                            disabled={clipStatus === 'busy'}
                            title={t('player', 'exportClip')}
                            style={{ border: 'none', background: 'transparent', cursor: clipStatus === 'busy' ? 'wait' : 'pointer', fontSize: 13, padding: 0 }}
                        >
                            {clipStatus === 'busy' ? '⏳' : clipStatus === 'ok' ? '✅' : clipStatus === 'fail' ? '⚠️' : '✂️'}
                        </button>
                    )}
                </div>
            )}

            {/* 🎬 Visto sincronizado no Trakt. */}
            {traktToast && (
                <div style={{
                    position: 'absolute', top: 94, right: 70, zIndex: 1100,
                    background: 'rgba(237, 28, 36, 0.85)', borderRadius: 8,
                    padding: '4px 10px', fontSize: 12, fontWeight: 700, color: 'white'
                }}>
                    {t('player', 'traktWatched')}
                </div>
            )}

            {/* 🔖 Flash de marcador adicionado (X). */}
            {bookmarkFlash && (
                <div style={{
                    position: 'absolute', top: 56, right: 70, zIndex: 1100,
                    background: 'rgba(0,0,0,0.7)', borderRadius: 8, padding: '4px 10px',
                    fontSize: 12, fontWeight: 700, color: 'white'
                }}>
                    {t('player', 'bookmarkAdded')}
                </div>
            )}

            {/* 🔖 Painel de marcadores (Shift+X). */}
            {bookmarkPanel !== null && (
                <div style={{
                    position: 'absolute', top: 56, right: 18, zIndex: 1100, width: 240,
                    maxHeight: 'calc(55 * var(--ns-vh))', overflowY: 'auto',
                    background: 'rgba(10, 10, 25, 0.94)',
                    border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
                    borderRadius: 10, padding: 10
                }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'white', marginBottom: 8 }}>
                        🔖 {t('player', 'bookmarks')} <span style={{ opacity: 0.5, fontWeight: 400 }}>{t('player', 'bookmarksHint')}</span>
                    </div>
                    {bookmarkPanel.length === 0 && (
                        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)' }}>{t('player', 'bookmarksEmpty')}</div>
                    )}
                    {bookmarkPanel.map(bookmark => (
                        <div key={bookmark.time} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                            <button
                                onClick={() => controls.seek(bookmark.time)}
                                style={{ flex: 1, textAlign: 'left', border: 'none', background: 'rgba(255,255,255,0.07)', color: 'white', fontSize: 12, padding: '6px 8px', borderRadius: 6, cursor: 'pointer' }}
                            >
                                ⏱ {formatTime(bookmark.time)}
                            </button>
                            <button
                                onClick={() => {
                                    if (!contentId) return;
                                    setBookmarkPanel(bookmarkService.remove(contentId, bookmark.time));
                                }}
                                title={t('player', 'removeBookmark')}
                                style={{ border: 'none', background: 'transparent', color: 'rgba(255,255,255,0.55)', cursor: 'pointer', fontSize: 12 }}
                            >
                                ✕
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {/* 📊 Nerd stats overlay (I key). */}
            {showStats && stats && (
                <div className="nerd-stats" style={{
                    position: 'absolute', top: 18, left: 18, zIndex: 1100,
                    background: 'rgba(2, 6, 23, 0.85)',
                    border: '1px solid rgba(255,255,255,0.15)',
                    borderRadius: 8, padding: '10px 14px',
                    fontFamily: 'monospace', fontSize: 12, color: '#a5f3fc',
                    lineHeight: 1.7, pointerEvents: 'none'
                }}>
                    <div>{t('player', 'statsResolution')}: {stats.width}×{stats.height}</div>
                    {stats.bitrateKbps != null && (
                        <div>{t('player', 'statsBitrate')}: {stats.bitrateKbps} kbps</div>
                    )}
                    <div>{t('player', 'statsBuffer')}: {stats.bufferAheadSec.toFixed(1)}s</div>
                    <div>{t('player', 'statsDropped')}: {stats.dropped}/{stats.total}</div>
                    <div>{t('player', 'statsSpeed')}: {state.playbackRate}x · vol {Math.round(volumeBoost * 100)}%{audioNormalize ? ' · 🎚️ norm' : ''}{videoFilter !== 'normal' ? ` · 🎨 ${videoFilter}` : ''}</div>
                </div>
            )}

            {/* Live mini-EPG: what's on now / next, right under the title */}
            {contentType === 'live' && liveEpg && showControls && (
                <div className="live-epg-bar">
                    <div className="live-epg-now">
                        <span className="live-epg-dot" />
                        <span className="live-epg-now-title">{liveEpg.nowTitle}</span>
                        {liveEpg.timeRange && <span className="live-epg-time">{liveEpg.timeRange}</span>}
                    </div>
                    {typeof liveEpg.progressPct === 'number' && (
                        <div className="live-epg-progress">
                            <div className="live-epg-progress-fill" style={{ width: `${Math.min(100, Math.max(0, liveEpg.progressPct))}%` }} />
                        </div>
                    )}
                    {liveEpg.nextTitle && (
                        <div className="live-epg-next">
                            {t('player', 'epgNext')}: {liveEpg.nextTitle}
                        </div>
                    )}
                </div>
            )}

            <div
                style={{
                    position: 'absolute',
                    inset: 0,
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: '#000'
                }}
                onMouseMove={resetHideControlsTimer}
            >
                <video
                    ref={videoRef}
                    className="video-fullwidth"
                    style={{ ...aspectStyle, filter: filterCssOf(videoFilter) }}
                    poster={poster}
                    onClick={controls.togglePlay}
                    crossOrigin="anonymous"
                />

                {/* 🎬 Modo cinema: vinheta com a luz ambiente da cor do frame. */}
                {cinemaMode && (
                    <div
                        style={{
                            position: 'absolute',
                            inset: 0,
                            pointerEvents: 'none',
                            boxShadow: `inset 0 0 140px 40px ${ambientColor ?? 'rgba(0,0,0,0.85)'}`,
                            transition: 'box-shadow 0.8s ease',
                        }}
                    />
                )}

                {/* 📱 Item 39: QR pro celular continuar este conteúdo do ponto atual. */}
                {showHandoffQr && mobileHandoff && (
                    <div
                        onClick={() => setShowHandoffQr(false)}
                        style={{
                            position: 'absolute', inset: 0, zIndex: 60,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            background: 'rgba(0,0,0,0.75)', cursor: 'pointer',
                        }}
                    >
                        <div
                            onClick={(e) => e.stopPropagation()}
                            style={{
                                background: 'white', borderRadius: 16, padding: 18,
                                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
                                cursor: 'default',
                            }}
                        >
                            {(() => {
                                // Blindagem: um link grande demais faria o qrToSvg lançar e
                                // derrubar a tela (ErrorBoundary). Cai num aviso curto.
                                try {
                                    const svg = qrToSvg(buildHandoffLink(mobileHandoff, state.currentTime), 4);
                                    return (
                                        <div
                                            style={{ width: 220, height: 220 }}
                                            dangerouslySetInnerHTML={{ __html: svg }}
                                        />
                                    );
                                } catch {
                                    return (
                                        <div style={{ width: 220, minHeight: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', color: '#666', fontSize: 12, padding: 16 }}>
                                            {t('player', 'qrHandoffFailed')}
                                        </div>
                                    );
                                }
                            })()}
                            <div style={{ color: '#111', fontSize: 13, fontWeight: 600, maxWidth: 230, textAlign: 'center' }}>
                                {t('player', 'qrHandoffHint')}
                            </div>
                            <button
                                onClick={() => setShowHandoffQr(false)}
                                style={{ padding: '6px 18px', borderRadius: 8, border: 'none', background: '#111', color: 'white', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                            >
                                {t('player', 'qrHandoffClose')}
                            </button>
                        </div>
                    </div>
                )}

                {/* Custom Subtitle Overlay - replaces native <track> for better HLS sync */}
                <SubtitleOverlay
                    vttContent={vttContent}
                    videoRef={videoRef}
                    enabled={subtitlesEnabled}
                    offsetSeconds={subtitleOffset}
                    styleConfig={subtitleStyle}
                />

                {/* 📻 Modo rádio: overlay preto por cima de tudo (clique volta) */}
                {radioMode && (
                    <div
                        onClick={() => setRadioMode(false)}
                        style={{ position: 'absolute', inset: 0, background: '#000', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                    >
                        <span style={{ color: 'rgba(255,255,255,0.25)', fontSize: 14 }}>📻 {t('player', 'radioModeHint')}</span>
                    </div>
                )}

                {/* ⏰ Kids limit reached: blocking overlay */}
                {kidsLimitReached && (
                    <div style={{
                        position: 'absolute',
                        inset: 0,
                        zIndex: 1200,
                        background: 'rgba(2, 6, 23, 0.95)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '14px',
                        textAlign: 'center',
                        padding: '24px'
                    }}>
                        <span style={{ fontSize: '56px' }}>⏰</span>
                        <h2 style={{ color: 'white', margin: 0, fontSize: '24px' }}>{t('player', 'kidsLimitTitle')}</h2>
                        <p style={{ color: 'rgba(255,255,255,0.7)', margin: 0, fontSize: '15px' }}>{t('player', 'kidsLimitText')}</p>
                        {onClose && (
                            <button
                                onClick={onClose}
                                style={{
                                    marginTop: '10px',
                                    padding: '12px 32px',
                                    borderRadius: '12px',
                                    border: 'none',
                                    background: 'linear-gradient(135deg, #3b82f6, #2563eb)',
                                    color: 'white',
                                    fontWeight: 700,
                                    cursor: 'pointer'
                                }}
                            >
                                OK
                            </button>
                        )}
                    </div>
                )}

                {/* Subtitle Warning Toast */}
                {subtitleWarning && (
                    <div
                        style={{
                            position: 'absolute',
                            top: '80px',
                            left: '50%',
                            transform: 'translateX(-50%)',
                            padding: '10px 20px',
                            backgroundColor: 'rgba(245, 158, 11, 0.9)',
                            borderRadius: '8px',
                            color: 'white',
                            fontSize: '0.9rem',
                            fontWeight: 500,
                            zIndex: 1000,
                            animation: 'fadeIn 0.3s ease-in-out',
                            boxShadow: '0 4px 12px rgba(0,0,0,0.3)'
                        }}
                    >
                        ⚠️ {subtitleWarning}
                    </div>
                )}

                {/* Sleep timer countdown chip (discreet, top-right; always visible
                    in the final minute even with controls hidden) */}
                {sleepTimer.active && (showControls || sleepTimer.remainingSeconds <= 60) && (
                    <div className="sleep-timer-chip" title={t('player', 'sleepTimer')}>
                        🌙 {formatSleepCountdown(sleepTimer.remainingSeconds)}
                    </div>
                )}

                {/* Stream Fallback Toast */}
                {streamErrorToast && (
                    <div
                        style={{
                            position: 'absolute',
                            top: '80px',
                            left: '50%',
                            transform: 'translateX(-50%)',
                            padding: '12px 24px',
                            // Só mensagens de progresso passam por aqui (fallback de
                            // qualidade, timeshift, clipe): o erro terminal virou tela
                            // própria (fatalStreamError), não toast.
                            background: 'linear-gradient(135deg, #3b82f6, #2563eb)',
                            borderRadius: '10px',
                            color: 'white',
                            fontSize: '0.95rem',
                            fontWeight: 600,
                            zIndex: 1000,
                            animation: 'fadeIn 0.3s ease-in-out',
                            boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px'
                        }}
                    >
                        🔄 {streamErrorToast}
                    </div>
                )}

                {/* Recording saved/failed toast */}
                {recToast && (
                    <div
                        style={{
                            position: 'absolute',
                            top: '130px',
                            left: '50%',
                            transform: 'translateX(-50%)',
                            padding: '12px 24px',
                            background: recToast.startsWith(t('player', 'recordingFailed'))
                                ? 'linear-gradient(135deg, #ef4444, #dc2626)'
                                : 'linear-gradient(135deg, #10b981, #059669)',
                            borderRadius: '10px',
                            color: 'white',
                            fontSize: '0.9rem',
                            fontWeight: 600,
                            zIndex: 1000,
                            maxWidth: '80%',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            boxShadow: '0 4px 20px rgba(0,0,0,0.4)'
                        }}
                    >
                        ⏺ {recToast}
                    </div>
                )}

                {/* Digit-jump OSD (typing a channel number) */}
                {digitBuffer && (
                    <div style={{
                        position: 'absolute',
                        top: 24,
                        right: 32,
                        zIndex: 1003,
                        padding: '10px 22px',
                        borderRadius: 12,
                        background: 'rgba(0, 0, 0, 0.75)',
                        border: '1px solid rgba(var(--ns-accent-rgb), 0.5)',
                        color: 'white',
                        fontSize: 30,
                        fontWeight: 700,
                        letterSpacing: 4,
                        fontVariantNumeric: 'tabular-nums'
                    }}>
                        {digitBuffer}
                    </div>
                )}

                {/* Live TV zapping overlay */}
                {zapEnabled && (
                    <ChannelZapOverlay
                        channels={channelList!}
                        currentId={contentId}
                        visible={showChannelList}
                        onSelect={(id) => {
                            setShowChannelList(false);
                            if (String(id) !== String(contentId)) onSwitchChannel!(id);
                        }}
                        onClose={() => setShowChannelList(false)}
                    />
                )}

                {/* Next-episode countdown card (video ended, series with a next ep) */}
                {nextEpCountdown !== null && (
                    <div
                        style={{
                            position: 'absolute',
                            right: 32,
                            bottom: 110,
                            zIndex: 1001,
                            padding: '18px 22px',
                            borderRadius: 14,
                            background: 'rgba(10, 10, 25, 0.92)',
                            border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
                            boxShadow: '0 12px 40px rgba(0, 0, 0, 0.6)',
                            animation: 'fadeIn 0.25s ease-in-out',
                            minWidth: 260
                        }}
                    >
                        <div style={{ color: 'white', fontSize: 15, fontWeight: 600, marginBottom: 12 }}>
                            {nextEpCountdown > 0
                                ? `${nextCountdownLabel ?? t('player', 'nextEpisodeIn')} ${nextEpCountdown}s`
                                : (nextActionLabel ?? t('player', 'nextEpisode'))}
                        </div>
                        <div style={{ display: 'flex', gap: 10 }}>
                            <button
                                onClick={() => goToNextEpisode(true)}
                                style={{
                                    flex: 1,
                                    padding: '10px 16px',
                                    borderRadius: 10,
                                    border: 'none',
                                    background: 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))',
                                    color: 'white',
                                    fontSize: 14,
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                }}
                            >
                                ▶ {t('player', 'watchNow')}
                            </button>
                            <button
                                onClick={clearNextEpCountdown}
                                style={{
                                    padding: '10px 16px',
                                    borderRadius: 10,
                                    border: '1px solid rgba(255, 255, 255, 0.3)',
                                    background: 'transparent',
                                    color: 'white',
                                    fontSize: 14,
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                }}
                            >
                                {t('player', 'cancelAutoplay')}
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Central Play Button - Shows when paused */}
            {!state.playing && !state.loading && !state.error && (
                <div className="central-play-button" onClick={controls.togglePlay}>
                    <div className="central-play-icon">
                        <Play size="1em" />
                    </div>
                </div>
            )}

            {/* ⛔ Falha terminal do stream: o hls.js foi destruído e não há
                variante pra cair. Substitui o spinner eterno por um estado
                acionável (tentar de novo / fechar). */}
            {fatalStreamError && (
                <div className="video-player-error" style={{ zIndex: 70 }}>
                    <p>⚠️ {t('player', 'streamUnavailable')}</p>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                        <button onClick={retryStream}>{t('player', 'streamRetry')}</button>
                        {onClose && (
                            <button
                                onClick={onClose}
                                style={{ background: 'transparent', color: 'white', border: '1px solid rgba(255,255,255,0.4)' }}
                            >
                                {t('player', 'close')}
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* Modern Loading Spinner */}
            {!fatalStreamError && state.loading && (
                <div className="video-player-loading">
                    <div className="modern-spinner">
                        <div className="spinner-ring"></div>
                        <div className="spinner-ring"></div>
                        <div className="spinner-ring"></div>
                    </div>
                    <span className="loading-text">{t('common', 'loading')}</span>
                </div>
            )}

            {state.error && (
                <div className="video-player-error">
                    <p>⚠️ {t('player', 'errorTitle')}</p>
                    {/* O useVideoPlayer só grava um texto fixo em state.error (o
                        evento 'error' do <video> não diz a causa), então o antigo
                        ramo "HTTP2 / ERR_" nunca acendia: fica uma dica só. */}
                    <p style={{ fontSize: '12px', marginTop: '8px' }}>
                        {t('player', 'errorHint')}
                    </p>
                    {onClose && <button onClick={onClose}>{t('player', 'close')}</button>}
                </div>
            )}

            <div className={`video-player-controls ${showControls ? 'visible' : 'hidden'}`}>
                {/* Progress bar - hide for live TV */}
                {contentType !== 'live' && (
                    <div
                        ref={progressRef}
                        className="progress-container"
                        {...(barraEhSlider ? {
                            role: 'slider',
                            tabIndex: 0,
                            'aria-label': t('player', 'seekLabel'),
                            'aria-valuemin': 0,
                            'aria-valuemax': Math.floor(state.duration),
                            'aria-valuenow': Math.floor(state.currentTime),
                            'aria-valuetext': `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`,
                            onKeyDown: handleProgressKeyDown,
                        } : {})}
                        onClick={handleProgressBarClick}
                        onMouseDown={handleProgressMouseDown}
                        onMouseMove={(e) => {
                            handleProgressMouseMove(e);
                            handleProgressHover(e);
                        }}
                        onMouseUp={handleProgressMouseUp}
                        onMouseLeave={() => {
                            handleProgressMouseUp();
                            setHoverTime(null);
                        }}
                    >
                        {/* 🖼️ Item 31: miniatura do ponto sob o mouse (a barra só existe fora do live) */}
                        <SeekPreviewThumb
                            src={src}
                            timeSec={hoverTime ?? -1}
                            visible={hoverTime !== null}
                            x={hoverPosition}
                        />
                        {/* Time Preview Tooltip */}
                        {hoverTime !== null && (
                            <div
                                className="time-preview-tooltip"
                                style={{ left: `${hoverPosition}px` }}
                            >
                                {formatTime(hoverTime)}
                            </div>
                        )}
                        <div className="progress-bar">
                            <div className="progress-buffered" style={{ width: `${bufferedPercent}%` }} />
                            <div className="progress-played" style={{ width: `${currentTimePercent}%` }} />
                            <div className="progress-handle" style={{ left: `${currentTimePercent}%` }} />
                        </div>
                    </div>
                )}

                <div className="controls-row">
                    <div className="controls-left">
                        <button
                            className="control-btn"
                            onClick={controls.togglePlay}
                            title={state.playing ? t('player', 'pause') : t('player', 'play')}
                            aria-label={state.playing ? t('player', 'pause') : t('player', 'play')}
                        >
                            {state.playing ? <Pause size="1em" /> : <Play size="1em" />}
                        </button>

                        <div
                            className="volume-control"
                            onMouseEnter={() => setShowVolumeSlider(true)}
                            onMouseLeave={() => setShowVolumeSlider(false)}
                        >
                            <button
                                className="control-btn volume-btn"
                                onClick={controls.toggleMute}
                                title={state.muted || state.volume === 0 ? t('player', 'unmute') : t('player', 'mute')}
                                aria-label={state.muted || state.volume === 0 ? t('player', 'unmute') : t('player', 'mute')}
                            >
                                {state.muted || state.volume === 0 ? (
                                    <VolumeX size="1em" />
                                ) : state.volume < 0.33 ? (
                                    <Volume size="1em" />
                                ) : state.volume < 0.66 ? (
                                    <Volume1 size="1em" />
                                ) : (
                                    <Volume2 size="1em" />
                                )}
                            </button>
                            {showVolumeSlider && (
                                <input
                                    type="range"
                                    className="volume-slider"
                                    min="0"
                                    max="1"
                                    step="0.01"
                                    value={state.muted ? 0 : state.volume}
                                    onChange={handleVolumeChange}
                                    aria-label={t('player', 'volume')}
                                />
                            )}
                        </div>

                        {contentType === 'live' ? (
                            <span
                                className="live-badge"
                                onClick={() => {
                                    // Seek to live edge (end of buffer)
                                    if (videoRef.current) {
                                        const video = videoRef.current;
                                        // For HLS live streams, seek to the end
                                        if (video.duration && isFinite(video.duration)) {
                                            video.currentTime = video.duration - 0.5;
                                        } else if (video.seekable && video.seekable.length > 0) {
                                            // Use seekable range for live streams
                                            video.currentTime = video.seekable.end(video.seekable.length - 1) - 0.5;
                                        }
                                    }
                                }}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '4px 12px',
                                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                                    borderRadius: '4px',
                                    fontSize: '12px',
                                    fontWeight: 700,
                                    color: 'white',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.5px',
                                    boxShadow: '0 2px 8px rgba(239, 68, 68, 0.4)',
                                    cursor: 'pointer',
                                    transition: 'transform 0.2s ease, box-shadow 0.2s ease'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.transform = 'scale(1.05)';
                                    e.currentTarget.style.boxShadow = '0 4px 16px rgba(239, 68, 68, 0.6)';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.transform = 'scale(1)';
                                    e.currentTarget.style.boxShadow = '0 2px 8px rgba(239, 68, 68, 0.4)';
                                }}
                                title={t('liveTV', 'watchNow')}
                            >
                                <span style={{
                                    width: '8px',
                                    height: '8px',
                                    borderRadius: '50%',
                                    backgroundColor: 'white',
                                    animation: 'pulse 1.5s ease-in-out infinite'
                                }} />
                                {t('liveTV', 'live')}
                            </span>
                        ) : (
                            <span className="time-display">
                                {formatTime(state.currentTime)} / {formatTime(state.duration)}
                            </span>
                        )}
                    </div>

                    <div className="controls-right">
                        {/* Settings/Quality gear menu (movie versions / live quality / speed) */}
                        <PlayerSettingsMenu
                            contentType={contentType}
                            movieVersions={movieVersions}
                            currentMovieId={currentMovieId}
                            onSwitchVersion={onSwitchVersion}
                            currentTime={state.currentTime}
                            playbackRate={state.playbackRate}
                            onSetPlaybackRate={controls.setPlaybackRate}
                            showSettings={showSettings}
                            setShowSettings={setShowSettings}
                            subtitlesEnabled={subtitlesEnabled}
                            subtitleLanguage={subtitleLanguage}
                            onSelectSubtitleLanguage={handleSubtitleLanguageSelect}
                            onDisableSubtitles={handleSubtitlesOff}
                            onOpenSubtitleFile={hasWindowControls ? handleOpenSubtitleFile : undefined}
                            diskSubtitleName={diskSubtitleName}
                            audioTracks={audioTracks}
                            onSelectAudioTrack={handleSelectAudioTrack}
                            aspectMode={aspectMode}
                            onSetAspectMode={chooseAspectMode}
                            subtitleOffset={contentType !== 'live' && subtitlesEnabled ? subtitleOffset : undefined}
                            onAdjustSubtitleOffset={ajustarSincronia}
                            sleepTimerMinutes={sleepTimer.selectedMinutes}
                            onSetSleepTimer={(minutes) => minutes ? sleepTimer.start(minutes) : sleepTimer.cancel()}
                            volumeBoost={volumeBoost}
                            onSetVolumeBoost={applyVolumeBoost}
                            subtitleStyle={subtitleStyle}
                            onSetSubtitleStyle={applySubtitleStyle}
                            onEnterRadioMode={() => setRadioMode(true)}
                            cinemaMode={cinemaMode}
                            onToggleCinemaMode={toggleCinemaMode}
                            onShowMobileQr={mobileHandoff ? () => setShowHandoffQr(true) : undefined}
                        />

                        {/* Channel list toggle (live TV zapping) */}
                        {zapEnabled && (
                            <button
                                className="control-btn"
                                onClick={() => setShowChannelList(v => !v)}
                                title={t('player', 'channelList')}
                                style={{ fontSize: 16 }}
                            >
                                📺
                            </button>
                        )}

                        {/* Record toggle (live TV DVR) */}
                        {contentType === 'live' && (
                            <button
                                className="control-btn"
                                onClick={toggleRecording}
                                title={recording ? t('player', 'stopRecording') : t('player', 'record')}
                                style={{
                                    fontSize: 14,
                                    color: recording ? '#ef4444' : 'white',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6
                                }}
                            >
                                <span>⏺</span>
                                {recording && <span style={{ fontSize: 12, fontWeight: 700 }}>{formatTime(recording.seconds)}</span>}
                            </button>
                        )}

                        {/* ⏪ Timeshift (item 15) — pause real na TV ao vivo */}
                        {contentType === 'live' && (
                            <button
                                className="control-btn"
                                onClick={toggleTimeshift}
                                title={timeshiftUrl ? t('player', 'timeshiftBackLive') : t('player', 'timeshift')}
                                style={{
                                    fontSize: 14,
                                    color: timeshiftUrl ? 'var(--ns-accent)' : 'white',
                                    opacity: timeshiftBusy ? 0.5 : 1,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6
                                }}
                            >
                                <span>⏪</span>
                                {timeshiftUrl && <span style={{ fontSize: 11, fontWeight: 700 }}>{t('player', 'timeshiftBadge')}</span>}
                            </button>
                        )}

                        {/* Episode Navigation - Only show for series */}
                        {(onNextEpisode || onPreviousEpisode) && (
                            <>
                                {canGoPrevious && onPreviousEpisode && (
                                    <button className="control-btn" onClick={onPreviousEpisode} title={t('player', 'previousEpisode')}>
                                        <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
                                            <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" />
                                        </svg>
                                    </button>
                                )}
                                {canGoNext && onNextEpisode && (
                                    <button className="control-btn" onClick={onNextEpisode} title={t('player', 'nextEpisode')}>
                                        <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
                                            <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
                                        </svg>
                                    </button>
                                )}
                            </>
                        )}

                        {/* Subtitles toggle - only show for dubbed movies (not already subtitled) and not live */}
                        {!isSubtitled && contentType !== 'live' && (
                            <button
                                className="control-btn"
                                onClick={handleSubtitleToggle}
                                title={subtitleLoading ? t('player', 'fetchingSubtitles') : (subtitlesEnabled ? `${t('player', 'disableSubtitles')} (${subtitleLanguage || 'PT'})` : t('player', 'enableSubtitles'))}
                                style={{
                                    color: subtitlesEnabled && !isForcedSubtitle ? '#10b981' : (subtitleLoading ? '#f59e0b' : 'white'),
                                    opacity: subtitleLoading ? 0.7 : 1
                                }}
                                disabled={subtitleLoading}
                            >
                                {subtitleLoading ? (
                                    <span style={{ fontSize: '10px', fontWeight: 600 }}>...</span>
                                ) : (
                                    <Captions size="1em" />
                                )}
                            </button>
                        )}

                        {/* Forced Subtitles Button - Only show for non-[L] content and not live */}
                        {title && !title.includes('[L]') && contentType !== 'live' && (
                            <ForcedSubtitlesMenu
                                forcedEnabledForSession={forcedEnabledForSession}
                                onToggleForcedSession={handleForcedSessionToggle}
                            />
                        )}

                        {/* Picture-in-Picture */}
                        <button
                            className="control-btn"
                            onClick={() => {
                                if (src && title) {
                                    try {
                                        const miniPlayer = window.__miniPlayerContext;
                                        if (miniPlayer) {
                                            miniPlayer.startMiniPlayer({
                                                src,
                                                title: title || 'Video',
                                                poster,
                                                contentId,
                                                contentType,
                                                currentTime: state.currentTime,
                                                seasonNumber,
                                                episodeNumber,
                                                channelList: contentType === 'live'
                                                    ? channelList?.map(c => ({ id: c.id, name: c.name, directUrl: c.directUrl }))
                                                    : undefined,
                                                onExpand: (time: number) => {
                                                    if (videoRef.current) {
                                                        videoRef.current.currentTime = time;
                                                        videoRef.current.play();
                                                    }
                                                }
                                            });
                                            if (onClose) onClose();
                                        }
                                    } catch {
                                        // Fallback to native PiP if available
                                        if (videoRef.current && document.pictureInPictureEnabled) {
                                            videoRef.current.requestPictureInPicture();
                                        }
                                    }
                                }
                            }}
                            title={t('player', 'pictureInPicture')}
                        >
                            <PictureInPicture2 size={18} />
                        </button>

                        {/* In-app floating mini-player */}
                        <button
                            className="control-btn"
                            onClick={() => {
                                if (!src || !title) return;
                                const miniPlayer = window.__miniPlayerContext;
                                if (!miniPlayer?.startInAppMiniPlayer) return;
                                miniPlayer.startInAppMiniPlayer({
                                    src,
                                    title: title || 'Video',
                                    poster,
                                    contentId,
                                    contentType,
                                    currentTime: state.currentTime,
                                    seasonNumber,
                                    episodeNumber,
                                    onExpand: (time: number) => {
                                        if (videoRef.current) {
                                            videoRef.current.currentTime = time;
                                            videoRef.current.play();
                                        }
                                    }
                                });
                                if (onClose) onClose();
                            }}
                            title={t('player', 'miniPlayer')}
                        >
                            <Minimize2 size={18} />
                        </button>

                        <button
                            className="control-btn"
                            onClick={() => setShowDeviceSelector(true)}
                            title={t('player', 'castToDevice')}
                            style={{
                                color: castingDevice ? '#2563eb' : 'white',
                                opacity: 1
                            }}
                        >
                            <Cast size="1em" />
                        </button>

                        <button
                            className="control-btn"
                            onClick={() => {
                                if (!document.fullscreenElement) {
                                    containerRef.current?.requestFullscreen();
                                } else {
                                    document.exitFullscreen();
                                }
                            }}
                            title={state.fullscreen ? t('player', 'exitFullscreen') : t('player', 'fullscreen')}
                            aria-label={state.fullscreen ? t('player', 'exitFullscreen') : t('player', 'fullscreen')}
                        >
                            {state.fullscreen ? <Minimize size="1em" /> : <Maximize size="1em" />}
                        </button>
                    </div>
                </div>
            </div>

            {/* Device Selector Modal */}
            {
                showDeviceSelector && (
                    <CastDeviceSelector
                        videoUrl={src}
                        videoTitle={title || 'Video'}
                        subtitleVtt={legendaNaTela}
                        tmdbId={tmdbId}
                        imdbId={imdbId}
                        contentId={contentId}
                        contentType={contentType}
                        seasonNumber={seasonNumber}
                        episodeNumber={episodeNumber}
                        // Continue from where the local player is (or the saved resume point).
                        startPosition={state.currentTime || resumeTime || 0}
                        onClose={() => setShowDeviceSelector(false)}
                        onDeviceSelected={(device) => {
                            // Os tres tipos entram: o AirPlay ficava de fora e o
                            // filme seguia tocando no PC junto com a TV.
                            setCastingDevice({ id: device.id, name: device.name, type: device.type });
                            // Pause local playback — the TV took over.
                            if (state.playing) controls.togglePlay();
                        }}
                    />
                )
            }

            {/* Mini remote while a DLNA cast session is active. Chromecast is
                NOT mounted here: its remote lives at the app root
                (GlobalCastIndicator), so it survives closing this player,
                navigating and playing something else locally. */}
            {
                castingDevice && castingDevice.type === 'dlna' && (
                    <CastControls
                        deviceId={castingDevice.id}
                        deviceName={castingDevice.name}
                        deviceType={castingDevice.type}
                        onSessionEnded={() => setCastingDevice(null)}
                    />
                )
            }
        </div >
    );
}

// Memoize while preserving the generic signature via cast.
export const VideoPlayer = memo(VideoPlayerImpl) as typeof VideoPlayerImpl;
