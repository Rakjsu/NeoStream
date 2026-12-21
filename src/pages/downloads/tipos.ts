import type { DownloadItem } from '../../services/downloadService';

// Type for grouped series
export type SeriesGroup = {
    seriesName: string;
    seriesId?: string;
    cover: string;
    localCover?: string;
    plot?: string;
    rating?: string;
    year?: string;
    genres?: string[];
    seasons: {
        season: number;
        episodes: DownloadItem[]
    }[]
};

/** 🧹 O que a auto-faxina desta sessão fez (D182). */
export interface ResultadoFaxina { apagadas: number; falhas: number; dias: number; erro: string }

// Live TV recordings (DVR files on disk)
export interface RecordingFile { name: string; path: string; sizeBytes: number; mtimeMs: number; recording: boolean }

// ⏺ Item 16: gravações ATIVAS (2+ canais em paralelo) com progresso ao vivo.
export interface ActiveRec { id: string; channelName: string; seconds: number; startedAt: number; sizeBytes: number }

/** Tradutor devolvido por useLanguage(). */
export type Traduz = (section: string, key: string) => string;
