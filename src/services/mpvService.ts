/**
 * EXPERIMENTAL — MPV playback engine PoC.
 *
 * Thin renderer-side wrapper over the mpv:* IPC channels exposed by
 * electron/mpvPlayer.ts. Whether MPV is *used* is decided by the
 * `mpvEnabled` flag in playbackService (per-profile playback settings).
 */

import { isWatchBlockedNow } from './watchGateService';

export interface MpvTrack {
    id: number;
    type: 'audio' | 'sub';
    title: string | null;
    lang: string | null;
    isDefault: boolean;
}

export interface MpvStatus {
    running: boolean;
    timePos: number | null;
    duration: number | null;
    paused: boolean;
    eofReached: boolean;
    volume: number | null;
    fullscreen: boolean;
    tracks: MpvTrack[];
    audioTrackId: number | null;
    subtitleTrackId: number | null;
    /**
     * O main desistiu do pipe de IPC do mpv: o video toca, mas os comandos nao
     * chegam nele (so o stop, que mata o processo). Opcional: ausente = ok.
     */
    ipcFailed?: boolean;
}

export interface MpvAvailability {
    path: string | null;
    configuredPath: string | null;
    /**
     * O download automatico do mpv so existe pra Windows (o pacote e um .7z de
     * build Windows e o binario procurado e `mpv.exe`). O renderer nao tem
     * como saber a plataforma sozinho — vem do main junto com o resto.
     */
    downloadSupported: boolean;
}

export interface MpvPlayResult {
    success: boolean;
    reason?: string;
}

export interface MpvDownloadProgress {
    percent: number;
    transferredMB: number;
    totalMB: number;
}

export interface MpvDownloadResult {
    success: boolean;
    path?: string;
    version?: string;
    reason?: string;
}

/** Download em curso, como a tela precisa para retomar a barra (D014). */
export interface MpvDownloadEmCurso {
    /** Resolve com o resultado final (o mesmo para quem acompanha). */
    resultado: Promise<MpvDownloadResult>;
    /** Ultimo progresso conhecido (null antes do primeiro evento). */
    progresso: MpvDownloadProgress | null;
}

class MpvService {
    // D014 — o download (~31 MB) sobrevive a tela: quem sai das Configuracoes
    // e volta reencontra a barra, nao o botao "Baixar". O servico e singleton,
    // entao o download em curso mora aqui.
    private downloadEmCurso: Promise<MpvDownloadResult> | null = null;
    private ultimoProgresso: MpvDownloadProgress | null = null;

    /** Resolved mpv path (configured > PATH > common install dirs) or null. */
    async getAvailability(): Promise<MpvAvailability> {
        try {
            const result = await window.ipcRenderer.invoke('mpv:available');
            return {
                path: result?.path ?? null,
                configuredPath: result?.configuredPath ?? null,
                // `=== true` de proposito: main antigo (sem o campo) e falha de
                // IPC caem no lado seguro, que e esconder o botao de download.
                downloadSupported: result?.downloadSupported === true,
            };
        } catch (error) {
            console.warn('[MPV] availability check failed:', error);
            return { path: null, configuredPath: null, downloadSupported: false };
        }
    }

    /**
     * Launch mpv glued over the app window (pseudo-embedded, main-side
     * geometry follow). Never throws — inspect `success`/`reason`.
     */
    async play(url: string, title?: string, startSeconds?: number, hwdec: boolean = true): Promise<MpvPlayResult> {
        // ⏰ O MPV toca num processo FORA do DOM, então nenhum overlay do
        // renderer o alcança: a trava tem de ser aqui, na única porta de
        // entrada do `mpv:play`. Recusar devolve o controle ao
        // `MpvPlayerView`, que cai no player interno — e lá o overlay aparece.
        if (isWatchBlockedNow()) return { success: false, reason: 'kids-limit' };
        try {
            const result = await window.ipcRenderer.invoke('mpv:play', {
                url, title, start: startSeconds, hwdec,
                // As faixas que o mpv deixa livres ficam dentro do body com zoom.
                escala: Number(getComputedStyle(document.body).zoom) || 1,
            });
            return result ?? { success: false, reason: 'no-response' };
        } catch (error) {
            console.warn('[MPV] play failed:', error);
            return { success: false, reason: 'ipc-error' };
        }
    }

    async pause(): Promise<void> {
        await window.ipcRenderer.invoke('mpv:pause').catch(() => undefined);
    }

    async resume(): Promise<void> {
        await window.ipcRenderer.invoke('mpv:resume').catch(() => undefined);
    }

    async seek(seconds: number): Promise<void> {
        await window.ipcRenderer.invoke('mpv:seek', { seconds }).catch(() => undefined);
    }

    /** Set the player volume (0..100). */
    async setVolume(volume: number): Promise<void> {
        await window.ipcRenderer.invoke('mpv:set-volume', { volume }).catch(() => undefined);
    }

    /** Toggle the mpv window in/out of fullscreen. */
    async setFullscreen(fullscreen: boolean): Promise<void> {
        await window.ipcRenderer.invoke('mpv:set-fullscreen', { fullscreen }).catch(() => undefined);
    }

    async stop(): Promise<void> {
        await window.ipcRenderer.invoke('mpv:stop').catch(() => undefined);
    }

    /** Switch the audio track (MP4s often carry dub + original). */
    async setAudioTrack(id: number): Promise<void> {
        await window.ipcRenderer.invoke('mpv:set-audio-track', { id }).catch(() => undefined);
    }

    /** Switch the subtitle track; null turns subtitles off. */
    async setSubtitleTrack(id: number | null): Promise<void> {
        await window.ipcRenderer.invoke('mpv:set-subtitle-track', { id }).catch(() => undefined);
    }

    /** Override the display aspect: -1 = source, or "16:9" / "4:3". */
    async setAspect(aspect: -1 | '16:9' | '4:3'): Promise<void> {
        await window.ipcRenderer.invoke('mpv:set-aspect', { aspect }).catch(() => undefined);
    }

    /** Nudge subtitle timing by delta seconds (positive = subtitles later). */
    async adjustSubtitleDelay(delta: number): Promise<void> {
        await window.ipcRenderer.invoke('mpv:sub-delay', { delta }).catch(() => undefined);
    }

    /** Load an external subtitle (VTT text) and select it. */
    async addSubtitle(content: string, title: string, lang: string): Promise<boolean> {
        const result = await window.ipcRenderer.invoke('mpv:add-subtitle', { content, title, lang })
            .catch(() => ({ success: false })) as { success: boolean };
        return result.success === true;
    }

    /**
     * Legenda de um arquivo do disco. Manda o CAMINHO, não o texto: o mpv abre
     * .ass com estilo e resolve o codepage sozinho — qualquer conversão nossa
     * no meio só teria a perder.
     */
    async addSubtitleFile(filePath: string, title: string, lang = 'und'): Promise<boolean> {
        const result = await window.ipcRenderer
            .invoke('mpv:add-subtitle', { path: filePath, title, lang })
            .catch(() => ({ success: false })) as { success: boolean };
        return result.success === true;
    }

    /** Polled status snapshot ({ running:false, ... } when nothing is playing). */
    async getStatus(): Promise<MpvStatus | null> {
        try {
            const status = await window.ipcRenderer.invoke('mpv:status');
            return status ?? null;
        } catch {
            return null;
        }
    }

    /**
     * One-click MPV install: download the latest Windows build and persist
     * its path. Resolves with the final result (progress arrives via
     * onDownloadProgress). Never throws — inspect `success`/`reason`.
     * Com um download ja em curso, devolve o dele (nunca abre um segundo).
     */
    startDownload(): Promise<MpvDownloadResult> {
        // O `.finally` e sempre assincrono: libera a vaga DEPOIS da atribuicao,
        // mesmo que o pedido falhe antes do primeiro await.
        this.downloadEmCurso ??= this.pedirDownload().finally(() => {
            this.downloadEmCurso = null;
            this.ultimoProgresso = null;
        });
        return this.downloadEmCurso;
    }

    /** O download em curso (para a tela retomar a barra), ou null. */
    getDownloadEmCurso(): MpvDownloadEmCurso | null {
        if (!this.downloadEmCurso) return null;
        return { resultado: this.downloadEmCurso, progresso: this.ultimoProgresso };
    }

    private async pedirDownload(): Promise<MpvDownloadResult> {
        let pararDeOuvir = () => { };
        try {
            pararDeOuvir = this.onDownloadProgress((progress) => {
                this.ultimoProgresso = progress;
            });
            const result = await window.ipcRenderer.invoke('mpv:download-start');
            return result ?? { success: false, reason: 'no-response' };
        } catch (error) {
            console.warn('[MPV] download failed:', error);
            return { success: false, reason: 'ipc-error' };
        } finally {
            pararDeOuvir();
        }
    }

    /** Abort an in-flight download (startDownload resolves with reason 'cancelled'). */
    async cancelDownload(): Promise<void> {
        await window.ipcRenderer.invoke('mpv:download-cancel').catch(() => undefined);
    }

    /** Subscribe to download progress events. Returns the unsubscribe function. */
    onDownloadProgress(listener: (progress: MpvDownloadProgress) => void): () => void {
        const wrapped = (_event: unknown, progress: unknown) => {
            listener(progress as MpvDownloadProgress);
        };
        window.ipcRenderer.on('mpv:download-progress', wrapped);
        return () => window.ipcRenderer.off('mpv:download-progress', wrapped);
    }

    /** Persist a user-chosen mpv.exe path (empty clears it). Returns the re-resolved path. */
    async setPath(path: string): Promise<string | null> {
        try {
            const result = await window.ipcRenderer.invoke('mpv:set-path', { path });
            return result?.path ?? null;
        } catch (error) {
            console.warn('[MPV] set-path failed:', error);
            return null;
        }
    }
}

export const mpvService = new MpvService();
