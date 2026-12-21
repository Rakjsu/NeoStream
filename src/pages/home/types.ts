import type { SeriesProgress } from '../../services/watchProgressService';
import type { useLanguage } from '../../services/languageService';

/** Tradutor devolvido por useLanguage(). */
export type Traduzir = ReturnType<typeof useLanguage>['t'];

export interface ContentCounts {
    live: number;
    vod: number;
    series: number;
}

export interface SeriesData {
    series_id: number;
    name: string;
    cover: string;
    rating?: string;
    category_id?: string;
    added?: string | number; // epoch (s/ms) ou data por extenso
    last_modified?: string | number; // data da série no provedor
}

export interface MovieData {
    stream_id: number;
    name: string;
    stream_icon: string;
    cover?: string;
    rating?: string;
    category_id?: string;
    added?: string | number; // epoch (s/ms) ou data por extenso
}

export interface ContinueWatchingItem {
    type: 'series' | 'movie';
    id: string;
    name: string;
    cover: string;
    progress?: SeriesProgress;
    // `watchedAt` é o epoch em ms da última vez que o filme rodou — o par do
    // `lastWatchedAt` da série. É o que ordena a fileira; `currentTime` é só
    // posição no vídeo e nunca serve de data.
    movieProgress?: { currentTime: number; duration: number; progress: number; watchedAt: number };
    // A categoria vem junto porque o ⏯️ é uma CÓPIA do item do catálogo: sem
    // ela o portão parental julga esta fileira de mãos vazias, e o filme
    // bloqueado volta à Home pela porta de "continuar assistindo".
    category_id?: string;
}

export interface SeriesEpisode {
    id: string | number;
    episode_num: string | number;
    container_extension?: string;
}

export type HomeContentItem = ContinueWatchingItem | SeriesData | MovieData;
