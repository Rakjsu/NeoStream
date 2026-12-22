import { useEffect, useRef } from 'react';
import Hls from 'hls.js';
import { playbackService } from '../services/playbackService';
import { cargaDeFonteDireta } from './cargaDeFonteDireta';
import { indicesParaRemover } from './codecPreferido';
import { indiceDaFaixaHlsPreferida } from '../utils/mpvTrackPrefs';

interface UseHlsOptions {
    src: string;
    videoRef: React.RefObject<HTMLVideoElement | null>;
    onStreamError?: () => void; // Called when stream fails fatally (for fallback logic)
    /** Bump para reinicializar a MESMA fonte (botão "Tentar novamente"). */
    reloadToken?: number;
    /**
     * Informar a banda medida pelo hls.js ao playbackService.
     *
     * Opt-in de propósito: o mosaico de favoritos troca de canal a cada 5 s e o
     * mini-player toca em segundo plano. Deixar os dois reportarem faria a
     * banda de uma miniatura definir o buffer da próxima reprodução de verdade.
     */
    reportBandwidth?: boolean;
    /**
     * Idioma de áudio lembrado para este conteúdo (lido no momento do evento,
     * então vale também depois de a fonte ser recriada). Quando o manifesto traz
     * as faixas, a que casa com ele vira a ativa; sem preferência ou sem faixa
     * correspondente, o hls.js segue com a padrão.
     */
    audioLangPreferido?: () => string | null;
    /** Avisa que as faixas de áudio mudaram (manifesto novo ou troca), para a UI reler. */
    onAudioTracksChange?: () => void;
}

// Lock por ELEMENTO de vídeo (não por src) — evita o double-init do Strict
// Mode por 500ms. Chavear por src quebrava quando dois <video> distintos
// tocam a MESMA fonte (o player principal + o <video> oculto do preview de
// miniatura): o que inicializava por último via o lock e era PULADO, ficando
// sem fonte. Como os efeitos dos filhos rodam antes do pai, o preview vencia
// e o player principal nunca recebia o stream (o filme "não iniciava").
// Guarda também a FONTE: o double-invoke repete a MESMA fonte; uma fonte
// diferente é troca de verdade e nunca pode ser pulada (N024).
const srcInitTimes = new WeakMap<HTMLVideoElement, { src: string; t: number }>();

// Track retry attempts per source to trigger fallback after max retries
const retryAttempts = new Map<string, number>();
const MAX_RETRY_ATTEMPTS = 2; // Reduced from 3 for faster fallback
const STREAM_TIMEOUT_MS = 10000; // 10 seconds timeout

export function useHls({ src, videoRef, onStreamError, reloadToken = 0, reportBandwidth = false, audioLangPreferido, onAudioTracksChange }: UseHlsOptions) {
    const hlsRef = useRef<Hls | null>(null);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hasStartedPlaying = useRef(false);
    // Último `reloadToken` que este efeito já aplicou. É o que separa "o
    // usuário pediu de novo" de "o efeito re-rodou por outro motivo" — ver
    // cargaDeFonteDireta.ts.
    const tokenAplicado = useRef(reloadToken);
    // Use ref for callback to avoid re-running useEffect when callback changes
    const onStreamErrorRef = useRef(onStreamError);

    useEffect(() => {
        onStreamErrorRef.current = onStreamError;
    }, [onStreamError]);

    // Mesmo arranjo do onStreamError: o efeito principal não pode re-rodar (e
    // recriar o hls) só porque o pai trocou a função.
    const audioLangRef = useRef(audioLangPreferido);
    const onAudioTracksRef = useRef(onAudioTracksChange);
    useEffect(() => {
        audioLangRef.current = audioLangPreferido;
        onAudioTracksRef.current = onAudioTracksChange;
    }, [audioLangPreferido, onAudioTracksChange]);

    useEffect(() => {
        const video = videoRef.current;
        if (!video || !src) return;

        // Check if THIS video element was initialized recently (within 500ms
        // = Strict Mode double-invoke on the same element).
        const ultima = srcInitTimes.get(video);
        const timeSinceLastInit = Date.now() - (ultima?.t ?? 0);

        if (ultima && ultima.src === src && timeSinceLastInit < 500) {
            return; // Don't cleanup on skip, just return without doing anything
        }

        // Mark this element as being initialized NOW
        srcInitTimes.set(video, { src, t: Date.now() });
        hasStartedPlaying.current = false;
        const tokenMudou = reloadToken !== tokenAplicado.current;
        tokenAplicado.current = reloadToken;

        const config = playbackService.getConfig();
        // A regra do buffer (inteligente → medida recente ou 15 s; fixo → o
        // número escolhido) mora só no playbackService. Aqui havia uma cópia
        // dela e ainda uma chamada "pré-aquecendo" um teste de velocidade que
        // saiu no #409 — uma Promise descartada que não fazia nada (D010).
        const bufferSeconds = playbackService.getBufferSeconds();


        // Clean up any existing HLS instance first
        if (hlsRef.current) {
            hlsRef.current.destroy();
            hlsRef.current = null;
        }

        // Clear any previous timeout
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
        }

        const isHls = src.includes('.m3u8');

        if (isHls && Hls.isSupported()) {

            const hls = new Hls({
                enableWorker: true,
                lowLatencyMode: false,
                backBufferLength: bufferSeconds * 2,
                maxBufferLength: bufferSeconds,
                maxMaxBufferLength: bufferSeconds * 20,
                maxBufferHole: 0.5,
                // Network/Bandwidth settings - remove limitations
                abrEwmaDefaultEstimate: 5000000, // Start assuming 5Mbps (higher = better quality initially)
                abrEwmaFastLive: 3, // Fast adaptation for live
                abrEwmaSlowLive: 9,
                abrEwmaFastVoD: 3,
                abrEwmaSlowVoD: 9,
                abrBandWidthFactor: 0.95, // Use 95% of estimated bandwidth (was implicit 0.8)
                abrBandWidthUpFactor: 0.7, // Be more aggressive switching to higher quality
                startLevel: -1, // Auto-select best quality based on bandwidth
                // Loader settings - faster failure detection
                fragLoadingTimeOut: 8000, // 8s timeout for fragments (reduced from 20s)
                fragLoadingMaxRetry: 2, // Reduced from 6 for faster fallback
                manifestLoadingTimeOut: 8000, // 8s timeout (reduced from 10s)
                levelLoadingTimeOut: 8000, // 8s timeout (reduced from 10s)
            });

            hls.loadSource(src);
            hls.attachMedia(video);

            // Set timeout for fallback - if stream doesn't start playing in 10 seconds, trigger fallback
            timeoutRef.current = setTimeout(() => {
                if (!hasStartedPlaying.current && onStreamErrorRef.current) {
                    console.warn(`[HLS] Stream timeout after ${STREAM_TIMEOUT_MS / 1000}s, triggering fallback`);
                    hls.destroy();
                    hlsRef.current = null;
                    onStreamErrorRef.current();
                }
            }, STREAM_TIMEOUT_MS);

            // Listen for successful playback to clear timeout
            const handlePlaying = () => {
                hasStartedPlaying.current = true;
                if (timeoutRef.current) {
                    clearTimeout(timeoutRef.current);
                    timeoutRef.current = null;
                }
                retryAttempts.delete(src); // Reset retry counter on success
            };
            video.addEventListener('playing', handlePlaying);

            if (reportBandwidth) {
                hls.on(Hls.Events.FRAG_BUFFERED, (_event, data) => {
                    // Os mesmos descartes que o ABR do hls.js aplica: sem eles
                    // o primeiro FRAG_BUFFERED de um HLS fMP4 (o initSegment)
                    // passaria antes de existir qualquer amostra.
                    if (data.frag.sn === 'initSegment' || data.frag.type !== 'main') return;
                    if (data.frag.stats?.aborted) return;

                    const estimativa = hls.bandwidthEstimate;
                    // `bandwidthEstimate` devolve o abrEwmaDefaultEstimate (a
                    // constante logo abaixo, 5 Mbps) enquanto o estimador não
                    // tiver amostra própria. Gravar isso seria trocar um número
                    // inventado por outro, agora com cara de medição.
                    if (!Number.isFinite(estimativa) || estimativa === hls.abrEwmaDefaultEstimate) return;
                    playbackService.reportMeasuredBandwidth(estimativa / 1_000_000);
                });
            }

            // 🔊 Idioma de áudio lembrado: o manifesto traz as faixas aqui, e
            // este listener é do `hls` DESTA inicialização — fonte nova, retry
            // e próximo episódio recriam o hls e ganham o listener de novo.
            hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
                const preferido = audioLangRef.current?.() ?? null;
                const indice = indiceDaFaixaHlsPreferida(hls.audioTracks, preferido);
                if (indice >= 0 && indice !== hls.audioTrack) hls.audioTrack = indice;
                onAudioTracksRef.current?.();
            });
            hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => onAudioTracksRef.current?.());

            hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {

                // Preferência de codec: tira da lista os níveis dos outros
                // codecs e deixa o ABR escolher entre os que sobram. Antes era
                // `hls.currentLevel = ...`, que fixa o nível e desliga o ABR (N040).
                for (const indice of indicesParaRemover(data.levels, config.videoCodec)) {
                    hls.removeLevel(indice);
                }
            });

            hls.on(Hls.Events.ERROR, (_event, data) => {
                if (data.fatal) {
                    console.error('HLS fatal error:', data);
                    const currentAttempts = (retryAttempts.get(src) || 0) + 1;
                    retryAttempts.set(src, currentAttempts);

                    // If we've exceeded max retries, trigger fallback
                    if (currentAttempts >= MAX_RETRY_ATTEMPTS) {
                        console.warn(`[HLS] Max retry attempts (${MAX_RETRY_ATTEMPTS}) reached, triggering fallback`);
                        retryAttempts.delete(src); // Reset for next attempt
                        if (timeoutRef.current) {
                            clearTimeout(timeoutRef.current);
                            timeoutRef.current = null;
                        }
                        hls.destroy();
                        if (onStreamErrorRef.current) {
                            onStreamErrorRef.current();
                        }
                        return;
                    }

                    switch (data.type) {
                        case Hls.ErrorTypes.NETWORK_ERROR:
                            console.warn(`[HLS] Network error, retry attempt ${currentAttempts}/${MAX_RETRY_ATTEMPTS}`);
                            hls.startLoad();
                            break;
                        case Hls.ErrorTypes.MEDIA_ERROR:
                            console.warn(`[HLS] Media error, attempting recovery ${currentAttempts}/${MAX_RETRY_ATTEMPTS}`);
                            hls.recoverMediaError();
                            break;
                        default:
                            // Unrecoverable error - trigger fallback immediately
                            console.error('[HLS] Unrecoverable error type:', data.type);
                            retryAttempts.delete(src);
                            if (timeoutRef.current) {
                                clearTimeout(timeoutRef.current);
                                timeoutRef.current = null;
                            }
                            hls.destroy();
                            if (onStreamErrorRef.current) {
                                onStreamErrorRef.current();
                            }
                            break;
                    }
                }
            });

            hlsRef.current = hls;

            return () => {
                video.removeEventListener('playing', handlePlaying);
                if (timeoutRef.current) {
                    clearTimeout(timeoutRef.current);
                    timeoutRef.current = null;
                }
                // Allow re-initialization after 1 second (for genuine source changes)
                const marca = srcInitTimes.get(video);
                setTimeout(() => { if (srcInitTimes.get(video) === marca) srcInitTimes.delete(video); }, 1000);
                hls.destroy();
                hlsRef.current = null;
            };
        } else if (isHls && video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = src;
        } else {
            // Fonte direta (o VOD comum). Trocar o src já carrega; com a MESMA
            // fonte, só `load()` refaz o pedido — sem ele o botão "Tentar
            // novamente" não fazia absolutamente nada aqui.
            const acao = cargaDeFonteDireta({
                srcAtual: video.src,
                srcNovo: src,
                tokenMudou,
                temErro: video.error !== null
            });
            if (acao === 'trocar') {
                video.src = src;
            } else if (acao === 'recarregar') {
                video.load();
            }
        }

        // ⏱️ Watchdog do caminho NÃO-HLS (mp4/mkv com src direto — o VOD Xtream
        // comum). O ramo HLS já tinha o seu; aqui não havia nada, então uma
        // conexão que aceita e não manda dado (provedor sobrecarregado, conta
        // sem slot) nunca dispara 'error' nem 'canplay' e o player ficava no
        // spinner pra sempre. Qualquer sinal de vida cancela o timer.
        const alive = () => {
            hasStartedPlaying.current = true;
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
                timeoutRef.current = null;
            }
        };
        video.addEventListener('loadeddata', alive);
        video.addEventListener('playing', alive);
        video.addEventListener('progress', alive);
        timeoutRef.current = setTimeout(() => {
            if (!hasStartedPlaying.current && onStreamErrorRef.current) {
                console.warn(`[Player] Sem dados após ${STREAM_TIMEOUT_MS / 1000}s na fonte direta — reportando falha`);
                onStreamErrorRef.current();
            }
        }, STREAM_TIMEOUT_MS);

        return () => {
            video.removeEventListener('loadeddata', alive);
            video.removeEventListener('playing', alive);
            video.removeEventListener('progress', alive);
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
                timeoutRef.current = null;
            }
            // Allow re-initialization after 1 second
            const marca = srcInitTimes.get(video);
            setTimeout(() => { if (srcInitTimes.get(video) === marca) srcInitTimes.delete(video); }, 1000);
            // DON'T clear video.src - this causes AbortError
        };
    }, [src, videoRef, reloadToken, reportBandwidth]); // Removed onStreamError - using ref instead

    return hlsRef;
}

