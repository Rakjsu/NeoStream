import type { SeriesEpisode } from './types';

/** O que a Home precisa saber do conteúdo tocando e dos episódios da série. */
export interface EpisodioTocando {
    type: 'series' | 'movie';
    season?: number;
    episode?: number;
}

export interface DadosDosEpisodios {
    seriesId: string;
    episodes: { [season: string]: SeriesEpisode[] };
}

export interface AlvoDeEpisodio {
    season: number;
    episode: number;
}

/** Temporada atual, posição do episódio nela e temporadas em ordem — o que as quatro funções precisam. */
function posicaoAtual(playing: EpisodioTocando | null, dados: DadosDosEpisodios | null) {
    if (!playing || playing.type !== 'series' || !dados) return null;
    const { season, episode } = playing;
    if (!season || !episode) return null;

    const currentSeasonEpisodes = dados.episodes[season] || [];
    const currentEpIndex = currentSeasonEpisodes.findIndex((ep) => Number(ep.episode_num) === episode);
    const seasons = Object.keys(dados.episodes).map(Number).sort((a, b) => a - b);
    const currentSeasonIndex = seasons.indexOf(season);
    return { season, currentSeasonEpisodes, currentEpIndex, seasons, currentSeasonIndex };
}

/** Próximo episódio: o seguinte da temporada ou o primeiro da próxima temporada com episódios. */
export function proximoEpisodio(playing: EpisodioTocando | null, dados: DadosDosEpisodios | null): AlvoDeEpisodio | null {
    const pos = posicaoAtual(playing, dados);
    if (!pos || !dados) return null;
    const { season, currentSeasonEpisodes, currentEpIndex, seasons, currentSeasonIndex } = pos;

    if (currentEpIndex >= 0 && currentEpIndex < currentSeasonEpisodes.length - 1) {
        return { season, episode: Number(currentSeasonEpisodes[currentEpIndex + 1].episode_num) };
    }
    if (currentSeasonIndex >= 0 && currentSeasonIndex < seasons.length - 1) {
        const nextSeason = seasons[currentSeasonIndex + 1];
        const nextSeasonEpisodes = dados.episodes[nextSeason];
        if (nextSeasonEpisodes?.length > 0) {
            return { season: nextSeason, episode: Number(nextSeasonEpisodes[0].episode_num) };
        }
    }
    return null;
}

/** Episódio anterior: o anterior da temporada ou o último da temporada anterior com episódios. */
export function episodioAnterior(playing: EpisodioTocando | null, dados: DadosDosEpisodios | null): AlvoDeEpisodio | null {
    const pos = posicaoAtual(playing, dados);
    if (!pos || !dados) return null;
    const { season, currentSeasonEpisodes, currentEpIndex, seasons, currentSeasonIndex } = pos;

    if (currentEpIndex > 0) {
        return { season, episode: Number(currentSeasonEpisodes[currentEpIndex - 1].episode_num) };
    }
    if (currentSeasonIndex > 0) {
        const prevSeason = seasons[currentSeasonIndex - 1];
        const prevSeasonEpisodes = dados.episodes[prevSeason];
        if (prevSeasonEpisodes?.length > 0) {
            return { season: prevSeason, episode: Number(prevSeasonEpisodes[prevSeasonEpisodes.length - 1].episode_num) };
        }
    }
    return null;
}

export function canGoNextEpisode(playing: EpisodioTocando | null, dados: DadosDosEpisodios | null): boolean {
    return proximoEpisodio(playing, dados) !== null;
}

export function canGoPreviousEpisode(playing: EpisodioTocando | null, dados: DadosDosEpisodios | null): boolean {
    return episodioAnterior(playing, dados) !== null;
}
