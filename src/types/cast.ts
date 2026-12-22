// Tipos compartilhados dos tres caminhos de cast (DLNA, Chromecast, AirPlay).
// Ficam fora dos hooks para um hook nao importar de outro (#N150).

/** Texto que o main devolve e o mini-remoto reconhece como "sessao acabou". */
export const SEM_SESSAO_DE_CAST = 'No active cast session';

export interface CastCommandResult {
    success: boolean;
    error?: string;
}

export interface CastQueueEntry {
    itemId: number;
    title: string;
}

export interface CastStatus {
    state: string;
    position: number;
    duration: number;
    volume: number | null;
    title: string;
    deviceId: string;
    /** Present only for a Chromecast queue (QUEUE_LOAD); empty otherwise. */
    queue?: CastQueueEntry[];
    currentItemId?: number | null;
    /** Chromecast only: the current media carries a WebVTT track (💬 toggle). */
    subtitleAvailable?: boolean;
    subtitleEnabled?: boolean;
    /** Chromecast only: switchable audio renditions (HLS multi-audio). */
    audioTracks?: { trackId: number; name: string; language: string }[];
    activeAudioTrackId?: number | null;
}

/** Forma comum devolvida pelos tres hooks de cast (#N107). */
export interface CastHookBase<D> {
    devices: D[];
    isCasting: boolean;
    discoverDevices: () => Promise<void>;
    castToDevice: (device: D) => Promise<boolean>;
    stopCasting: () => Promise<void>;
    /** Cada hook acrescenta o que e so dele (currentDevice, reconnect, erro...). */
    [extra: string]: unknown;
}
