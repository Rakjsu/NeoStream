/**
 * MPV playback engine (pseudo-embedded, stable since v4.8).
 *
 * The mpv window is borderless/always-on-top and glued by the main process
 * over the app window's client area, except for a bottom strip of
 * CONTROLS_HEIGHT px reserved for this component's themed controls bar
 * (must match MPV_CONTROLS_HEIGHT in electron/mpvProtocol.ts).
 *
 * Responsibilities:
 *   - launch mpv on mount (with --start for resume), stop it on unmount
 *   - poll mpv:status every 500ms → play/pause state, seek bar, volume, fs
 *   - persist watch progress: movies via movieProgressService, series
 *     episodes via watchProgressService (same write APIs as VideoPlayer)
 *   - count watch time in usageStatsService with the SAME identity as the
 *     internal player (Stats screen, profile daily limit, Wrapped)
 *   - keyboard shortcuts while the app window is focused
 *   - fall back to the internal player when mpv is missing/fails
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { mpvService } from '../services/mpvService';
import { playbackService } from '../services/playbackService';
import { movieProgressService } from '../services/movieProgressService';
import { watchProgressService } from '../services/watchProgressService';
import { useLanguage } from '../services/languageService';
import { profileService } from '../services/profileService';
import { usageStatsService } from '../services/usageStatsService';
import { trackPrefKey, trackLang, choosePreferredTracks, type TrackPref } from '../utils/mpvTrackPrefs';
import { subtitleSyncPrefs, subtitleSyncKey } from '../utils/subtitleSyncPrefs';
import { autoFetchSubtitle, cleanupSubtitleUrl, motivoDeNaoTerLegenda, openSubtitleFileFromDisk, SUBTITLE_LANGUAGE_OPTIONS } from '../services/subtitleService';
import { chaveDaMensagem } from '../services/motivoDeLegenda';

/** Must match MPV_CONTROLS_HEIGHT in electron/mpvProtocol.ts. */
const CONTROLS_HEIGHT = 96;
const STATUS_POLL_INTERVAL_MS = 500;
const PROGRESS_SAVE_INTERVAL_MS = 15000;
const SEEK_STEP_SECONDS = 10;
const VOLUME_STEP = 5;

interface MpvPlayerViewProps {
    streamUrl: string;
    title: string;
    startSeconds?: number | null;
    /** Persist movie progress (Continue Assistindo) — omit for live/series. */
    movieId?: string;
    movieName?: string;
    /** Persist episode progress — all three required for series. */
    seriesId?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    isLive: boolean;
    /**
     * Fim do arquivo com próximo disponível: o mpv não sabe o que é "próximo
     * episódio" (nem "próximo filme da fila") — quem troca é o pai, que muda o
     * episódio e faz o AsyncVideoPlayer remontar esta view com a nova URL.
     * Sem estas duas props a série simplesmente PARA quando o motor externo
     * está ligado.
     */
    onNextEpisode?: () => void;
    canGoNext?: boolean;
    /** User stopped playback (or mpv exited) — close the player UI. */
    onClose: () => void;
    /** mpv unavailable / failed to launch — caller falls back to the internal player. */
    onFallback: (reason: string) => void;
    /**
     * Identidade nas Estatisticas. Vem pronta do AsyncVideoPlayer, que monta a
     * MESMA para os dois motores: se o mpv usasse outra chave, o mesmo titulo
     * viraria duas linhas na Retrospectiva e o "mais assistido" repartiria o
     * tempo entre as duas.
     */
    contentId?: string;
    contentType: 'movie' | 'series' | 'live';
    /** Genero para as Estatisticas (mesma origem do player interno). */
    genre?: string;
}

function formatTime(seconds: number | null): string {
    if (seconds === null || !isFinite(seconds) || seconds < 0) return '--:--';
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function MpvPlayerView({
    streamUrl,
    title,
    startSeconds,
    movieId,
    movieName,
    seriesId,
    seasonNumber,
    episodeNumber,
    isLive,
    onNextEpisode,
    canGoNext,
    onClose,
    onFallback,
    contentId,
    contentType,
    genre
}: MpvPlayerViewProps) {
    const { t } = useLanguage();
    const [phase, setPhase] = useState<'starting' | 'playing'>('starting');
    const [timePos, setTimePos] = useState<number | null>(null);
    const [duration, setDuration] = useState<number | null>(null);
    const [paused, setPaused] = useState(false);
    const [volume, setVolume] = useState<number | null>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const [tracks, setTracks] = useState<import('../services/mpvService').MpvTrack[]>([]);
    const [audioTrackId, setAudioTrackId] = useState<number | null>(null);
    const [subtitleTrackId, setSubtitleTrackId] = useState<number | null>(null);
    /**
     * O main desistiu do pipe de IPC (D019): o mpv toca, mas nada do que a
     * faixa manda chega nele. O ref e o que atalhos e controle remoto leem —
     * sem ele o ⏸ trocava de icone sem o mpv pausar.
     */
    const [semControle, setSemControle] = useState(false);
    const semControleRef = useRef(false);
    /** While the user drags the seek slider, show the drag value instead of polled time. */
    const [seekDrag, setSeekDrag] = useState<number | null>(null);
    // Subtitle sync offset (display only; mpv holds the real sub-delay).
    //
    // Lembrado por conteudo, no MESMO espaco de chaves do player interno
    // (utils/subtitleSyncPrefs): pra serie os dois recebem o mesmo seriesId do
    // AsyncVideoPlayer, entao o ajuste feito num vale no outro. Pra filme os
    // ids podem vir de fontes diferentes e a chave pode nao bater — nesse caso
    // cada player lembra o seu, que ainda e melhor que esquecer.
    const [subDelay, setSubDelay] = useState(0);
    const subSyncKey = subtitleSyncKey(seriesId ? 'series' : 'movie', seriesId ?? movieId);
    const nudgeSubDelay = useCallback((delta: number) => {
        setSubDelay(prev => {
            const proximo = Math.round((prev + delta) * 2) / 2;
            subtitleSyncPrefs.set(subSyncKey, proximo);
            return proximo;
        });
        void mpvService.adjustSubtitleDelay(delta);
    }, [subSyncKey]);

    // Aspect override cycle: source → 16:9 → 4:3 → source…
    const ASPECTS: Array<{ value: -1 | '16:9' | '4:3'; label: string }> = [
        { value: -1, label: 'Auto' },
        { value: '16:9', label: '16:9' },
        { value: '4:3', label: '4:3' }
    ];
    const [aspectIndex, setAspectIndex] = useState(0);
    const cycleAspect = useCallback(() => {
        setAspectIndex(prev => {
            const next = (prev + 1) % ASPECTS.length;
            void mpvService.setAspect(ASPECTS[next].value);
            return next;
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ASPECTS is a render-stable literal
    }, []);

    // External subtitle search (OpenSubtitles → temp .vtt → mpv sub-add)
    const [showSubSearch, setShowSubSearch] = useState(false);
    const [subSearchBusy, setSubSearchBusy] = useState(false);
    const [subSearchMsg, setSubSearchMsg] = useState<string | null>(null);

    const closedRef = useRef(false);
    const lastProgressSaveRef = useRef(0);
    const lastVolumeBeforeMuteRef = useRef(100);
    const latestRef = useRef<{ timePos: number | null; duration: number | null; paused: boolean; volume: number | null; fullscreen: boolean }>({
        timePos: null,
        duration: null,
        paused: false,
        volume: null,
        fullscreen: false,
    });

    /**
     * O efeito do polling é de montagem única (uma view == um mpv), então ele
     * congelaria o `canGoNext` do PRIMEIRO render — e no Home.tsx esse valor
     * nasce falso e só vira verdadeiro quando a lista de episódios termina de
     * carregar. Por isso o fim do arquivo consulta um ref, não a closure.
     */
    const proximoRef = useRef<{ avancar?: () => void; pode: boolean }>({ avancar: onNextEpisode, pode: canGoNext === true });
    useEffect(() => {
        proximoRef.current = { avancar: onNextEpisode, pode: canGoNext === true };
    });

    const isSeries = Boolean(seriesId) && seasonNumber !== undefined && episodeNumber !== undefined;

    const persistProgress = useCallback((time: number | null, total: number | null, force = false) => {
        if (isLive || time === null || !total || total <= 0) return;
        const now = Date.now();
        if (!force && now - lastProgressSaveRef.current < PROGRESS_SAVE_INTERVAL_MS) return;
        lastProgressSaveRef.current = now;

        if (isSeries && seriesId && seasonNumber !== undefined && episodeNumber !== undefined) {
            watchProgressService.saveVideoTime(seriesId, seasonNumber, episodeNumber, time, total);
        } else if (movieId) {
            movieProgressService.saveMovieTime(movieId, movieName || title, time, total);
        }
    }, [isLive, isSeries, seriesId, seasonNumber, episodeNumber, movieId, movieName, title]);

    const stopPlayback = useCallback(() => {
        if (closedRef.current) return;
        closedRef.current = true;
        const latest = latestRef.current;
        persistProgress(latest.timePos, latest.duration, true);
        mpvService.stop();
        onClose();
    }, [persistProgress, onClose]);

    /**
     * Sem pipe nao ha posicao pra salvar (o tempo nunca chegou). Para o mpv —
     * o stop nao depende do pipe, mata o processo — e so ENTAO devolve ao
     * player interno: com o mpv ainda de pe, o player interno abriria uma
     * segunda conexao na mesma fonte, e ha provedor que so aceita uma.
     */
    const usarPlayerInterno = useCallback(async () => {
        if (closedRef.current) return;
        closedRef.current = true;
        await mpvService.stop();
        onFallback('ipc-failed');
    }, [onFallback]);

    // Launch mpv once on mount; poll status while it runs.
    useEffect(() => {
        let cancelled = false;
        let pollTimer: ReturnType<typeof setInterval> | null = null;

        const startPolling = () => {
            pollTimer = setInterval(async () => {
                const status = await mpvService.getStatus();
                if (cancelled) return;

                if (!status || !status.running || status.eofReached) {
                    // mpv exited / playback finished — close the in-app view too.
                    if (!closedRef.current) {
                        closedRef.current = true;
                        const latest = latestRef.current;
                        if (status?.eofReached) {
                            // Finished: save the end position so it's marked completed.
                            persistProgress(latest.duration, latest.duration, true);
                        } else {
                            persistProgress(latest.timePos, latest.duration, true);
                        }
                        // Terminou de verdade e há próximo: avança em vez de
                        // fechar, no mesmo portão do player interno (a
                        // preferência `autoPlayNextEpisode` do perfil).
                        //
                        // "Terminou" NÃO pode ser o `eofReached`: (a) o main
                        // descarta a sessão no 'exit' do processo
                        // (teardownSession zera `session`, e o snapshot volta a
                        // `createInitialStatus(false)`), então o flag só chega
                        // se o poll de 500 ms cair na fresta entre o end-file e
                        // a saída do mpv — avançar só ali seria sorteio; e (b)
                        // o main marca `eofReached` em QUALQUER end-file, que
                        // o mpv também emite quando o usuário fecha a janela ou
                        // quando o stream cai, e aí avançar pularia o episódio
                        // no meio. O critério é o mesmo que o
                        // watchProgressService usa pra dar o episódio por
                        // concluído: 90% do arquivo.
                        const chegouAoFim = latest.duration !== null && latest.duration > 0
                            && latest.timePos !== null && latest.timePos >= latest.duration * 0.9;
                        const { avancar, pode } = proximoRef.current;
                        if (chegouAoFim && pode && avancar && playbackService.getConfig().autoPlayNextEpisode) {
                            avancar();
                            return;
                        }
                        onClose();
                    }
                    return;
                }

                latestRef.current = {
                    timePos: status.timePos,
                    duration: status.duration,
                    paused: status.paused,
                    volume: status.volume,
                    fullscreen: status.fullscreen,
                };
                setTimePos(status.timePos);
                setDuration(status.duration);
                setPaused(status.paused);
                setVolume(status.volume);
                setFullscreen(status.fullscreen);
                setTracks(status.tracks ?? []);
                setAudioTrackId(status.audioTrackId ?? null);
                setSubtitleTrackId(status.subtitleTrackId ?? null);
                const pipeFalhou = status.ipcFailed === true;
                semControleRef.current = pipeFalhou;
                setSemControle(pipeFalhou);
                persistProgress(status.timePos, status.duration);
            }, STATUS_POLL_INTERVAL_MS);
        };

        mpvService.play(streamUrl, title, startSeconds ?? undefined).then((result) => {
            if (cancelled) return;
            if (!result.success) {
                console.warn(`[MPV] indisponível (${result.reason}) — usando o player interno.`);
                onFallback(result.reason || 'unknown');
                return;
            }
            setPhase('playing');
            // Volume remembered across sessions (mpv starts each launch at 100).
            // Sem a chave (perfil novo, primeira vez com o MPV) o getItem devolve
            // null, e Number(null) === 0: o mpv abria MUDO. Ausência é "nada
            // salvo", não volume zero — um 0 gravado de propósito segue valendo.
            try {
                const raw = localStorage.getItem('neostream_mpv_volume');
                const saved = raw === null || raw.trim() === '' ? NaN : Number(raw);
                if (Number.isFinite(saved) && saved >= 0 && saved <= 100 && saved !== 100) {
                    latestRef.current.volume = saved;
                    setVolume(saved);
                    mpvService.setVolume(saved);
                }
            } catch { /* volume memory is best-effort */ }
            startPolling();
        });

        return () => {
            cancelled = true;
            if (pollTimer) clearInterval(pollTimer);
            // Leaving the view always stops the external player so no orphan
            // mpv window keeps streaming in the background.
            if (!closedRef.current) {
                closedRef.current = true;
                const latest = latestRef.current;
                persistProgress(latest.timePos, latest.duration, true);
                mpvService.stop();
            }
        };
        // Intentionally mount-only: one view instance == one mpv launch.
        // eslint-disable-next-line react-hooks/exhaustive-deps -- só na montagem: uma instância da tela = uma abertura do mpv
    }, []);

    // Estatisticas: o mpv e um player como o interno, e sem esta sessao quem
    // liga o motor MPV some da tela de Estatisticas, da meta diaria do perfil
    // (ela le o total do DIA) e da Retrospectiva. So conta enquanto esta de
    // fato tocando: antes de o mpv subir o filme ainda pode cair no player
    // interno pelo fallback, e tempo parado no pause nao e tempo assistido —
    // o player interno ja encerra a sessao no evento 'pause'.
    const contandoTempo = phase === 'playing' && !paused;
    useEffect(() => {
        if (!contandoTempo || !contentId || !title) return;
        usageStatsService.startSession(contentId, contentType, title, genre);
        return () => { usageStatsService.endSession(); };
    }, [contandoTempo, contentId, contentType, title, genre]);

    const togglePause = useCallback(() => {
        if (semControleRef.current) return;
        const next = !latestRef.current.paused;
        latestRef.current.paused = next;
        setPaused(next);
        if (next) {
            mpvService.pause();
        } else {
            mpvService.resume();
        }
    }, []);

    const seekBy = useCallback((deltaSeconds: number) => {
        const { timePos: time, duration: total } = latestRef.current;
        if (time === null) return;
        const target = Math.max(0, total !== null ? Math.min(total, time + deltaSeconds) : time + deltaSeconds);
        latestRef.current.timePos = target;
        setTimePos(target);
        mpvService.seek(target);
    }, []);

    const changeVolume = useCallback((value: number) => {
        if (semControleRef.current) return;
        const clamped = Math.round(Math.min(100, Math.max(0, value)));
        if (clamped > 0) lastVolumeBeforeMuteRef.current = clamped;
        latestRef.current.volume = clamped;
        setVolume(clamped);
        mpvService.setVolume(clamped);
        try { localStorage.setItem('neostream_mpv_volume', String(clamped)); } catch { /* best-effort */ }
    }, []);

    // Cycle buttons (the mpv window covers everything above the controls
    // strip, so dropdown menus can't render — cycling fits the 96px bar).
    const trackLabel = (track: import('../services/mpvService').MpvTrack | undefined, fallback: string) =>
        track ? (track.lang?.toUpperCase() || track.title || `#${track.id}`) : fallback;

    const audioTracks = tracks.filter(tr => tr.type === 'audio');
    const subTracks = tracks.filter(tr => tr.type === 'sub');

    // Track choice remembered per content (movie/series), per profile — keyed
    // by LANGUAGE so it carries across episodes of the same series.
    const prefsStorageKey = () => `neostream_mpv_tracks_${profileService.getActiveProfile()?.id ?? 'default'}`;
    const contentKey = trackPrefKey(movieId, seriesId);

    const savePref = useCallback((patch: Partial<TrackPref>) => {
        if (!contentKey) return;
        try {
            const key = prefsStorageKey();
            const all = JSON.parse(localStorage.getItem(key) || '{}');
            all[contentKey] = { audioLang: null, subLang: null, ...all[contentKey], ...patch };
            localStorage.setItem(key, JSON.stringify(all));
        } catch { /* best-effort */ }
    }, [contentKey]);

    /**
     * Reaplica a sincronia lembrada. O gatilho e `tracks.length > 0`, nao a
     * fase de reproducao: fase e estado local do React e fica "playing" antes
     * de o pipe do mpv ter entregue qualquer coisa — o delay iria pro vazio.
     * Ter faixas na mao PROVA que o IPC ja respondeu.
     *
     * `adjustSubtitleDelay` e relativo, e o mpv nasce em zero a cada arquivo:
     * mandar o valor salvo de uma vez chega no absoluto certo.
     */
    const syncAplicadaRef = useRef(false);
    useEffect(() => {
        if (syncAplicadaRef.current || tracks.length === 0 || !subSyncKey) return;
        const salvo = subtitleSyncPrefs.get(subSyncKey);
        syncAplicadaRef.current = true;
        if (salvo === 0) return;
        queueMicrotask(() => {
            setSubDelay(salvo);
            void mpvService.adjustSubtitleDelay(salvo);
        });
    }, [tracks.length, subSyncKey]);

    // Re-apply the remembered choice once the file's tracks show up.
    const prefsAppliedRef = useRef(false);
    useEffect(() => {
        if (prefsAppliedRef.current || tracks.length === 0 || !contentKey) return;
        prefsAppliedRef.current = true;
        // Deferred: applying the saved pick sets state; keep it off the
        // effect's synchronous path.
        queueMicrotask(() => {
            try {
                const all = JSON.parse(localStorage.getItem(prefsStorageKey()) || '{}');
                const chosen = choosePreferredTracks(tracks, all[contentKey]);
                if (chosen.audioId !== undefined) {
                    setAudioTrackId(chosen.audioId);
                    mpvService.setAudioTrack(chosen.audioId);
                }
                if (chosen.subtitleId !== undefined) {
                    setSubtitleTrackId(chosen.subtitleId);
                    mpvService.setSubtitleTrack(chosen.subtitleId);
                }
            } catch { /* best-effort */ }
        });
    }, [tracks, contentKey]);

    const cycleAudioTrack = useCallback(() => {
        const list = tracks.filter(tr => tr.type === 'audio');
        if (list.length < 2) return;
        const idx = list.findIndex(tr => tr.id === audioTrackId);
        const next = list[(idx + 1) % list.length];
        setAudioTrackId(next.id);
        mpvService.setAudioTrack(next.id);
        savePref({ audioLang: trackLang(next) });
    }, [tracks, audioTrackId, savePref]);

    const cycleSubtitleTrack = useCallback(() => {
        const list = tracks.filter(tr => tr.type === 'sub');
        if (list.length === 0) return;
        const idx = subtitleTrackId === null ? -1 : list.findIndex(tr => tr.id === subtitleTrackId);
        // off → 1 → 2 → ... → off
        const next = idx + 1 < list.length ? list[idx + 1] : null;
        setSubtitleTrackId(next ? next.id : null);
        mpvService.setSubtitleTrack(next ? next.id : null);
        savePref({ subLang: next ? trackLang(next) : 'off' });
    }, [tracks, subtitleTrackId, savePref]);

    /**
     * Legenda de um arquivo do computador, direto pro mpv.
     *
     * Sem restringir extensão e sem converter nada: aqui o mpv desenha .ass
     * com estilo e resolve o codepage sozinho — só o caminho viaja.
     */
    const openSubtitleFromDisk = useCallback(async () => {
        setShowSubSearch(false);
        setSubSearchBusy(true);
        try {
            const arquivo = await openSubtitleFileFromDisk([], false);
            if (!arquivo) return; // cancelou o diálogo: nada muda
            const ok = await mpvService.addSubtitleFile(arquivo.path, arquivo.name);
            setSubSearchMsg(ok ? `💬 ${arquivo.name}` : t('player', 'subtitleFileError'));
        } catch {
            setSubSearchMsg(t('player', 'subtitleFileError'));
        } finally {
            setSubSearchBusy(false);
            setTimeout(() => setSubSearchMsg(null), 4000);
        }
    }, [t]);

    // Search an external subtitle for this content and hand it to mpv.
    const searchExternalSubtitle = useCallback(async (language: string, label: string) => {
        setShowSubSearch(false);
        setSubSearchBusy(true);
        setSubSearchMsg(t('player', 'fetchingSubtitles'));
        try {
            const result = await autoFetchSubtitle({
                title,
                season: seasonNumber,
                episode: episodeNumber,
                language
            });
            if (result?.vttContent) {
                const ok = await mpvService.addSubtitle(result.vttContent, label, result.language);
                setSubSearchMsg(ok ? `💬 ${label}` : t('player', 'errorLoadingSubtitles'));
                cleanupSubtitleUrl(result.url);
            } else {
                // Mesmo motivo do player interno: sem chave, nada foi buscado.
                setSubSearchMsg(t('player', chaveDaMensagem(await motivoDeNaoTerLegenda())));
            }
        } catch {
            setSubSearchMsg(t('player', 'errorLoadingSubtitles'));
        } finally {
            setSubSearchBusy(false);
            setTimeout(() => setSubSearchMsg(null), 4000);
        }
    }, [title, seasonNumber, episodeNumber, t]);

    const toggleMute = useCallback(() => {
        if (semControleRef.current) return;
        const current = latestRef.current.volume ?? 100;
        if (current > 0) {
            lastVolumeBeforeMuteRef.current = current;
            latestRef.current.volume = 0;
            setVolume(0);
            mpvService.setVolume(0);
        } else {
            changeVolume(lastVolumeBeforeMuteRef.current || 100);
        }
    }, [changeVolume]);

    const toggleFullscreen = useCallback(() => {
        if (semControleRef.current) return;
        const next = !latestRef.current.fullscreen;
        latestRef.current.fullscreen = next;
        setFullscreen(next);
        mpvService.setFullscreen(next);
    }, []);

    // Keyboard shortcuts (active while the app window is focused — when the
    // mpv window itself has focus, mpv's own default bindings apply).
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

            switch (event.code) {
                case 'Space':
                    event.preventDefault();
                    togglePause();
                    break;
                case 'ArrowLeft':
                    if (!isLive) {
                        event.preventDefault();
                        seekBy(-SEEK_STEP_SECONDS);
                    }
                    break;
                case 'ArrowRight':
                    if (!isLive) {
                        event.preventDefault();
                        seekBy(SEEK_STEP_SECONDS);
                    }
                    break;
                case 'ArrowUp':
                    event.preventDefault();
                    changeVolume((latestRef.current.volume ?? 100) + VOLUME_STEP);
                    break;
                case 'ArrowDown':
                    event.preventDefault();
                    changeVolume((latestRef.current.volume ?? 100) - VOLUME_STEP);
                    break;
                case 'KeyF':
                    event.preventDefault();
                    toggleFullscreen();
                    break;
                case 'KeyM':
                    event.preventDefault();
                    toggleMute();
                    break;
                case 'Escape':
                    event.preventDefault();
                    stopPlayback();
                    break;
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [togglePause, seekBy, changeVolume, toggleFullscreen, toggleMute, stopPlayback, isLive]);

    // Tray + phone web-remote commands (media:control) — MPV was deaf to this
    // channel; now it responds like the HTML5 player does.
    useEffect(() => {
        if (!window.ipcRenderer) return;
        const handler = (_event: unknown, action: unknown, arg?: unknown) => {
            if (action === 'togglePlay') togglePause();
            else if (action === 'stop') stopPlayback();
            else if (action === 'mute') toggleMute();
            else if (action === 'volumeUp') changeVolume((latestRef.current.volume ?? 100) + VOLUME_STEP);
            else if (action === 'volumeDown') changeVolume((latestRef.current.volume ?? 100) - VOLUME_STEP);
            else if (action === 'seek' && typeof arg === 'number' && !isLive) seekBy(arg);
            // 'next'/'previous' are list-level; ignored here on purpose: live
            // zap is LiveTV's, episode/queue skip is AsyncVideoPlayer's.
            // Handling them here too would skip twice.
        };
        window.ipcRenderer.on('media:control', handler);
        return () => { window.ipcRenderer?.off('media:control', handler); };
    }, [togglePause, stopPlayback, toggleMute, changeVolume, seekBy, isLive]);

    const shownTime = seekDrag ?? timePos;
    const seekMax = duration && duration > 0 ? duration : 0;
    const seekPercent = seekMax > 0 && shownTime !== null ? Math.min(100, (shownTime / seekMax) * 100) : 0;
    const volumeValue = volume ?? 100;

    const commitSeek = () => {
        if (seekDrag === null) return;
        latestRef.current.timePos = seekDrag;
        setTimePos(seekDrag);
        mpvService.seek(seekDrag);
        setSeekDrag(null);
    };

    return (
        <>
            <style>{viewStyles}</style>
            <div className="mpv-view-backdrop">
                {/* Everything above the controls bar is covered by the mpv
                    window once playback starts; this area is only visible
                    while mpv is starting (or if it loses its position). */}
                <div className="mpv-view-stage">
                    {phase === 'starting' && (
                        <div className="mpv-view-loading">
                            <div className="mpv-view-badge">MPV</div>
                            <div className="mpv-view-loading-icon">🎞️</div>
                            <p>{t('playback', 'mpvStarting')}</p>
                        </div>
                    )}
                </div>

                <div className="mpv-view-controls" style={{ height: CONTROLS_HEIGHT }}>
                    {!isLive && (
                        <input
                            className="mpv-view-seek"
                            type="range"
                            min={0}
                            max={seekMax || 1}
                            step={1}
                            value={shownTime ?? 0}
                            disabled={seekMax <= 0}
                            aria-label={t('player', 'seekLabel')}
                            aria-valuetext={`${formatTime(shownTime)} / ${formatTime(duration ?? null)}`}
                            style={{
                                background: `linear-gradient(to right, var(--ns-accent) 0%, var(--ns-accent-grad-to, var(--ns-accent)) ${seekPercent}%, rgba(255, 255, 255, 0.15) ${seekPercent}%)`
                            }}
                            onChange={(e) => setSeekDrag(Number(e.target.value))}
                            onPointerUp={commitSeek}
                            onKeyUp={commitSeek}
                        />
                    )}

                    <div className="mpv-view-controls-row">
                        <div className="mpv-view-controls-left">
                            <button
                                className="mpv-view-btn mpv-view-btn-play"
                                onClick={togglePause}
                                disabled={semControle}
                                title={paused ? t('playback', 'mpvPlay') : t('playback', 'mpvPause')}
                            >
                                {paused ? '▶' : '⏸'}
                            </button>
                            {isLive ? (
                                <span className="mpv-view-live-badge">● {t('playback', 'mpvLive')}</span>
                            ) : (
                                <span className="mpv-view-time">
                                    {formatTime(shownTime)} / {formatTime(duration)}
                                </span>
                            )}
                        </div>

                        {/* O aviso da busca de legenda ocupa o lugar do título
                            enquanto dura (4 s): é o único espaço livre DENTRO
                            da faixa. Acima dela é a janela --ontop do mpv, e
                            mais acima a barra de título do app. */}
                        <div className="mpv-view-title" title={title}>
                            {semControle ? (
                                // D019: o main esgotou as tentativas do pipe. O
                                // video segue, mas so o Parar ainda age nele.
                                <span className="mpv-view-sem-controle" role="alert">
                                    <span className="mpv-view-subsearch-msg" title={t('playback', 'mpvNoControl')}>
                                        {t('playback', 'mpvNoControl')}
                                    </span>
                                    <button className="mpv-view-btn" onClick={() => void usarPlayerInterno()}>
                                        {t('playback', 'mpvUseInternalPlayer')}
                                    </button>
                                </span>
                            ) : subSearchMsg
                                ? <span className="mpv-view-subsearch-msg" title={subSearchMsg}>{subSearchMsg}</span>
                                : title}
                        </div>

                        <div className="mpv-view-controls-right">
                            {audioTracks.length > 1 && (
                                <button
                                    className="mpv-view-btn"
                                    onClick={cycleAudioTrack}
                                    title={`${t('player', 'audioTrack')} (${audioTracks.length})`}
                                >
                                    🎧 {trackLabel(audioTracks.find(tr => tr.id === audioTrackId), '—')}
                                </button>
                            )}
                            {!isLive && (
                                <div style={{ position: 'relative' }}>
                                    <button
                                        className="mpv-view-btn"
                                        onClick={() => setShowSubSearch(v => !v)}
                                        disabled={subSearchBusy || semControle}
                                        title={t('player', 'subtitleLanguage')}
                                    >
                                        {subSearchBusy ? '⏳' : '🔍'}💬
                                    </button>
                                    {showSubSearch && (
                                        <div className="mpv-view-subsearch">
                                            {/* Só o ícone: o painel é uma LINHA dentro da faixa de
                                                96px e o rótulo inteiro o fazia passar da borda
                                                esquerda da janela (medido: 1200px de janela, com os
                                                botões de sync visíveis). O texto vive no title. */}
                                            <button
                                                className="mpv-view-subsearch-option"
                                                onClick={() => void openSubtitleFromDisk()}
                                                title={t('player', 'openSubtitleFile')}
                                            >
                                                📂
                                            </button>
                                            {SUBTITLE_LANGUAGE_OPTIONS.map(opt => (
                                                <button
                                                    key={opt.code}
                                                    className="mpv-view-subsearch-option"
                                                    onClick={() => void searchExternalSubtitle(opt.code, opt.label)}
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                            <button
                                className="mpv-view-btn"
                                onClick={cycleAspect}
                                disabled={semControle}
                                title={`${t('player', 'aspectRatio')}: ${ASPECTS[aspectIndex].label}`}
                            >
                                📐 {ASPECTS[aspectIndex].label}
                            </button>
                            {!isLive && (subTracks.length > 0 || subDelay !== 0) && (
                                <>
                                    <button
                                        className="mpv-view-btn"
                                        onClick={() => nudgeSubDelay(-0.5)}
                                        title={`${t('player', 'subtitleSync')} −0,5s`}
                                    >
                                        💬−
                                    </button>
                                    {subDelay !== 0 && (
                                        <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', fontVariantNumeric: 'tabular-nums' }}>
                                            {subDelay > 0 ? '+' : ''}{subDelay.toFixed(1)}s
                                        </span>
                                    )}
                                    <button
                                        className="mpv-view-btn"
                                        onClick={() => nudgeSubDelay(0.5)}
                                        title={`${t('player', 'subtitleSync')} +0,5s`}
                                    >
                                        💬+
                                    </button>
                                </>
                            )}
                            {subTracks.length > 0 && (
                                <button
                                    className="mpv-view-btn"
                                    onClick={cycleSubtitleTrack}
                                    title={`${t('player', 'subtitleLanguage')} (${subTracks.length})`}
                                >
                                    💬 {subtitleTrackId === null ? t('player', 'subtitlesOff') : trackLabel(subTracks.find(tr => tr.id === subtitleTrackId), '—')}
                                </button>
                            )}
                            <button
                                className="mpv-view-btn"
                                onClick={toggleMute}
                                disabled={semControle}
                                title={t('playback', 'mpvVolume')}
                            >
                                {volumeValue <= 0 ? '🔇' : volumeValue < 50 ? '🔉' : '🔊'}
                            </button>
                            <input
                                className="mpv-view-volume"
                                type="range"
                                min={0}
                                max={100}
                                step={1}
                                value={volumeValue}
                                aria-label={t('playback', 'mpvVolume')}
                                style={{
                                    background: `linear-gradient(to right, var(--ns-accent) ${volumeValue}%, rgba(255, 255, 255, 0.15) ${volumeValue}%)`
                                }}
                                disabled={semControle}
                                onChange={(e) => changeVolume(Number(e.target.value))}
                            />
                            <button
                                className="mpv-view-btn"
                                onClick={toggleFullscreen}
                                disabled={semControle}
                                title={t('playback', 'mpvFullscreen')}
                            >
                                {fullscreen ? '🗗' : '⛶'}
                            </button>
                            <button
                                className="mpv-view-btn mpv-view-btn-stop"
                                onClick={stopPlayback}
                                title={t('playback', 'mpvStop')}
                            >
                                ⏹ {t('playback', 'mpvStop')}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
}

const viewStyles = `
    /* A janela do mpv é --ontop e cobre TUDO acima da faixa de controles, então
       este painel não pode subir: ele abre na horizontal, ao lado do botão,
       dentro dos 96px — mesmo princípio dos botões de ciclo (linha 272). */
    .mpv-view-subsearch {
        position: absolute;
        right: calc(100% + 8px);
        bottom: 50%;
        transform: translateY(50%);
        display: flex;
        align-items: center;
        gap: 2px;
        background: rgba(10, 10, 14, 0.95);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 10px;
        padding: 6px;
        z-index: 10;
    }

    .mpv-view-subsearch-option {
        background: transparent;
        border: none;
        color: rgba(255, 255, 255, 0.85);
        font-size: 13px;
        text-align: left;
        white-space: nowrap;
        padding: 7px 10px;
        border-radius: 6px;
        cursor: pointer;
    }

    .mpv-view-subsearch-option:hover {
        background: rgba(var(--ns-accent-rgb), 0.25);
        color: white;
    }

    /* Mora no lugar do título, no fluxo da faixa de 96px: sem position. Já foi
       absolute com top negativo e, sem contentor posicionado, ia parar dentro
       da barra de título, sobre os botões da janela (D015). */
    .mpv-view-subsearch-msg {
        display: inline-block;
        max-width: 100%;
        box-sizing: border-box;
        vertical-align: middle;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        background: rgba(10, 10, 14, 0.9);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 8px;
        padding: 5px 12px;
        color: rgba(255, 255, 255, 0.9);
        font-size: 12px;
        font-weight: 600;
    }

    .mpv-view-backdrop {
        position: fixed;
        /* 36px: leaves the app's CustomTitleBar visible/clickable while mpv
           plays (drag, minimize, maximize, close). Must match
           MPV_TITLEBAR_HEIGHT in electron/mpvProtocol.ts and the height in
           CustomTitleBar.css. */
        inset: 36px 0 0 0;
        z-index: 99999;
        background: #000;
        display: flex;
        flex-direction: column;
    }

    .mpv-view-stage {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 0;
    }

    .mpv-view-loading {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 14px;
        color: rgba(255, 255, 255, 0.75);
        font-size: 15px;
    }

    .mpv-view-loading p {
        margin: 0;
    }

    .mpv-view-badge {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 1.5px;
        color: #fbbf24;
        border: 1px solid rgba(251, 191, 36, 0.4);
        border-radius: 999px;
        padding: 4px 12px;
    }

    .mpv-view-loading-icon {
        font-size: 44px;
    }

    .mpv-view-controls {
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 10px;
        padding: 0 20px;
        box-sizing: border-box;
        background: var(--ns-bg-secondary, #0f0f23);
        border-top: 1px solid rgba(255, 255, 255, 0.08);
    }

    .mpv-view-seek,
    .mpv-view-volume {
        -webkit-appearance: none;
        appearance: none;
        height: 5px;
        border-radius: 999px;
        outline: none;
        cursor: pointer;
    }

    .mpv-view-seek {
        width: 100%;
    }

    .mpv-view-seek:disabled {
        cursor: default;
        opacity: 0.4;
    }

    .mpv-view-volume {
        width: 90px;
    }

    .mpv-view-seek::-webkit-slider-thumb,
    .mpv-view-volume::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: var(--ns-accent, #6366f1);
        border: 2px solid #fff;
        cursor: pointer;
    }

    .mpv-view-controls-row {
        display: flex;
        align-items: center;
        gap: 16px;
    }

    .mpv-view-controls-left,
    .mpv-view-controls-right {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-shrink: 0;
    }

    .mpv-view-title {
        flex: 1;
        min-width: 0;
        text-align: center;
        color: rgba(255, 255, 255, 0.85);
        font-size: 14px;
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .mpv-view-time {
        color: rgba(255, 255, 255, 0.6);
        font-size: 13px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .mpv-view-live-badge {
        color: #ef4444;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 1px;
        white-space: nowrap;
    }

    .mpv-view-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 8px 12px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.06);
        color: #fff;
        font-size: 14px;
        cursor: pointer;
        transition: background 0.15s ease, transform 0.15s ease;
    }

    .mpv-view-btn:hover {
        background: rgba(255, 255, 255, 0.14);
    }

    /* D019: sem pipe, o que depende dele fica apagado (o Parar nao depende). */
    .mpv-view-btn:disabled,
    .mpv-view-volume:disabled {
        opacity: 0.4;
        cursor: default;
    }

    .mpv-view-sem-controle {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        max-width: 100%;
        vertical-align: middle;
    }

    .mpv-view-sem-controle .mpv-view-subsearch-msg {
        min-width: 0;
    }

    .mpv-view-sem-controle .mpv-view-btn {
        flex-shrink: 0;
        white-space: nowrap;
    }

    .mpv-view-btn-play {
        background: linear-gradient(135deg, var(--ns-accent, #6366f1), var(--ns-accent-grad-to, #8b5cf6));
        border: none;
        min-width: 44px;
        justify-content: center;
    }

    .mpv-view-btn-play:hover {
        transform: scale(1.05);
    }

    .mpv-view-btn-stop {
        border-color: rgba(239, 68, 68, 0.5);
        color: #fca5a5;
        font-weight: 600;
    }

    .mpv-view-btn-stop:hover {
        background: rgba(239, 68, 68, 0.2);
    }
`;

export default MpvPlayerView;
