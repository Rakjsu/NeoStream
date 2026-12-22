// Controles remotos (mini-remoto) dos tres caminhos de cast. A sessao ativa
// vive no processo principal; aqui so ha adaptadores IPC com a MESMA
// assinatura, e o CastControls escolhe um pelo tipo do aparelho (#N150).
import { SEM_SESSAO_DE_CAST, type CastCommandResult, type CastStatus } from '../types/cast';

interface CastStatusResult extends Partial<CastStatus> {
    success: boolean;
    error?: string;
}

// ===== Cast remote-control helpers (active session lives in the main process) =====

export const castControls = {
    pause: () => window.ipcRenderer.invoke('dlna:pause') as Promise<CastCommandResult>,
    resume: () => window.ipcRenderer.invoke('dlna:resume') as Promise<CastCommandResult>,
    seek: (seconds: number) => window.ipcRenderer.invoke('dlna:seek', { seconds }) as Promise<CastCommandResult>,
    setVolume: (volume: number) => window.ipcRenderer.invoke('dlna:set-volume', { volume }) as Promise<CastCommandResult>,
    stop: (deviceId: string) => window.ipcRenderer.invoke('dlna:stop', { deviceId }) as Promise<CastCommandResult>,
    getStatus: () => window.ipcRenderer.invoke('dlna:get-status') as Promise<CastStatusResult>,
    // DLNA has no queue nor mid-cast track editing — no-ops, kept for
    // signature parity with chromecastControls.
    queueJump: (): Promise<CastCommandResult> => Promise.resolve({ success: false }),
    queueSkip: (): Promise<CastCommandResult> => Promise.resolve({ success: false }),
    setSubtitleEnabled: (): Promise<CastCommandResult> => Promise.resolve({ success: false }),
    setAudioTrack: (): Promise<CastCommandResult> => Promise.resolve({ success: false }),
};

// ===== Item 25: transporte da sessão AirPlay no próprio desktop ==============

export interface AirplayStatusResult {
    success: boolean;
    active?: boolean;
    playing?: boolean;
    position?: number;
    duration?: number;
    title?: string;
    deviceId?: string;
    deviceName?: string;
}

/**
 * Mapeia a resposta do airplay:status pro shape que o CastControls consome
 * (mesmo contrato do DLNA/Chromecast). PURO — testado em useAirPlay.test.ts.
 */
export function mapAirplayStatus(result: AirplayStatusResult | null):
    Partial<CastStatus> & { success: boolean; error?: string } {
    if (!result?.success || !result.active) {
        return { success: false, error: SEM_SESSAO_DE_CAST };
    }
    return {
        success: true,
        state: result.playing ? 'PLAYING' : 'PAUSED_PLAYBACK',
        position: result.position ?? 0,
        duration: result.duration ?? 0,
        // O protocolo AirPlay de vídeo não tem volume (isso é o lado RAOP) —
        // null esconde o slider no mini-remoto.
        volume: null,
        title: result.title || '',
        deviceId: result.deviceId || 'airplay',
        queue: [],
        currentItemId: null,
        subtitleAvailable: false,
        audioTracks: [],
    };
}

// Mesma assinatura de castControls/chromecastControls — o CastControls troca
// de backend só pelo deviceType.
export const airplayControls = {
    pause: () => window.ipcRenderer.invoke('airplay:set-playing', { playing: false }) as Promise<{ success: boolean }>,
    resume: () => window.ipcRenderer.invoke('airplay:set-playing', { playing: true }) as Promise<{ success: boolean }>,
    seek: (seconds: number) => window.ipcRenderer.invoke('airplay:seek', { seconds }) as Promise<{ success: boolean }>,
    // Sem volume/fila/legenda/áudio neste protocolo — no-ops de paridade.
    setVolume: (): Promise<{ success: boolean }> => Promise.resolve({ success: false }),
    stop: (deviceId: string) => window.ipcRenderer.invoke('airplay:stop', { deviceId }) as Promise<{ success: boolean }>,
    getStatus: async () => mapAirplayStatus(await window.ipcRenderer.invoke('airplay:status') as AirplayStatusResult),
    queueJump: (): Promise<{ success: boolean }> => Promise.resolve({ success: false }),
    queueSkip: (): Promise<{ success: boolean }> => Promise.resolve({ success: false }),
    setSubtitleEnabled: (): Promise<{ success: boolean }> => Promise.resolve({ success: false }),
    setAudioTrack: (): Promise<{ success: boolean }> => Promise.resolve({ success: false }),
};

/** Mini-remote adapter for Chromecast sessions (mirrors useDLNA.castControls). */
export const chromecastControls = {
    pause: () => window.ipcRenderer.invoke('cast:pause') as Promise<{ success: boolean }>,
    resume: () => window.ipcRenderer.invoke('cast:resume') as Promise<{ success: boolean }>,
    seek: (seconds: number) => window.ipcRenderer.invoke('cast:seek', { seconds }) as Promise<{ success: boolean }>,
    setVolume: (volume: number) =>
        window.ipcRenderer.invoke('cast:set-volume', { level: volume / 100 }) as Promise<{ success: boolean }>,
    // deviceId kept for signature parity with castControls (session is global).
    stop: (deviceId: string) => {
        void deviceId;
        return window.ipcRenderer.invoke('cast:stop') as Promise<{ success: boolean }>;
    },
    getStatus: async () => {
        const result = await window.ipcRenderer.invoke('cast:get-status') as {
            success: boolean; active?: boolean; playing?: boolean; mediaState?: string | null;
            currentTime?: number | null; duration?: number | null; volume?: number | null; deviceName?: string;
            queue?: { itemId: number; title: string }[]; currentItemId?: number | null;
            meta?: { title?: string } | null;
            subtitleAvailable?: boolean; subtitleEnabled?: boolean;
            audioTracks?: { trackId: number; name: string; language: string }[];
            activeAudioTrackId?: number | null;
        };
        if (!result.success || !result.active) {
            return { success: false, error: SEM_SESSAO_DE_CAST };
        }
        const queue = Array.isArray(result.queue) ? result.queue : [];
        // What's playing: the current queue item's title (per-episode), else the
        // single-load meta title. Empty when neither is known (attach/reconnect).
        const currentItem = queue.find(item => item.itemId === result.currentItemId);
        return {
            success: true,
            state: result.mediaState ?? (result.playing ? 'PLAYING' : 'PAUSED'),
            position: result.currentTime ?? 0,
            duration: result.duration ?? 0,
            volume: typeof result.volume === 'number' ? Math.round(result.volume * 100) : null,
            title: currentItem?.title || result.meta?.title || '',
            deviceId: 'chromecast',
            queue,
            currentItemId: result.currentItemId ?? null,
            subtitleAvailable: result.subtitleAvailable === true,
            subtitleEnabled: result.subtitleEnabled !== false,
            audioTracks: Array.isArray(result.audioTracks) ? result.audioTracks : [],
            activeAudioTrackId: result.activeAudioTrackId ?? null,
        };
    },
    queueJump: (itemId: number) =>
        window.ipcRenderer.invoke('cast:queue-jump', { itemId }) as Promise<{ success: boolean }>,
    queueSkip: (direction: 'next' | 'prev') =>
        window.ipcRenderer.invoke('cast:queue-skip', { direction }) as Promise<{ success: boolean }>,
    setSubtitleEnabled: (enabled: boolean) =>
        window.ipcRenderer.invoke('cast:set-subtitle', { enabled }) as Promise<{ success: boolean }>,
    setAudioTrack: (trackId: number) =>
        window.ipcRenderer.invoke('cast:set-audio-track', { trackId }) as Promise<{ success: boolean }>,
};
