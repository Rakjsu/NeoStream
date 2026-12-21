import type { TMDBSeriesDetails, TMDBMovieDetails } from '../../services/tmdb';
import { episodeDisplayTitle } from '../../utils/seriesEpisodes';

/** Dados do título que quem abre a ficha entrega ao modal. */
export interface DadosDoConteudo {
    name: string;
    cover: string;
    rating?: string;
    plot?: string;
    genre?: string;
    cast?: string;
    director?: string;
    release_date?: string;
    container_extension?: string;
    youtube_trailer?: string;
    /** 🎯 id TMDB do provedor: abre a ficha certa em vez do results[0] da busca. */
    tmdb_id?: string;
}

export interface SeriesEpisode {
    id: number | string;
    episode_num: number | string;
    title?: string;
    container_extension?: string;
}

export interface SeriesInfo {
    episodes?: Record<string, SeriesEpisode[]>;
}

export interface TmdbGenre {
    name: string;
}

export type TmdbDetails = (TMDBSeriesDetails | TMDBMovieDetails) & {
    overview?: string;
    vote_average?: number;
    release_date?: string;
    genres?: TmdbGenre[];
}

export interface DownloadProgressItem {
    id: string;
    progress: number;
    status?: string;
}

/**
 * Estado do botão "Baixar" do FILME (D188). 'queued' = está na fila de
 * downloads (pendente, pausado ou baixando) mas NÃO terminou — antes isso
 * aparecia como "Baixado". A série não tem estado: o botão dela sempre abre
 * o seletor de episódios.
 */
export type EstadoDoBotaoBaixar = 'idle' | 'queued' | 'downloading' | 'completed';

/** Título limpo do episódio (sem "Episódio N" repetido). */
export const getEpisodeTitle = (ep: SeriesEpisode): string =>
    episodeDisplayTitle(ep.title, Number(ep.episode_num));
