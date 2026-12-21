import type { SeriesEpisode } from './types';

interface ConteudoParaTocar {
    id: string;
    type: 'series' | 'movie';
    season?: number;
    episode?: number;
}

export type GuardarEpisodios = (dados: { seriesId: string; episodes: { [season: string]: SeriesEpisode[] } }) => void;

/** URL de reprodução do filme/episódio (Xtream, M3U e Stalker, via IPC). */
export function criarBuildStreamUrl(setSeriesEpisodeData: GuardarEpisodios) {
    return async (content: ConteudoParaTocar): Promise<string> => {
        const result = await window.ipcRenderer.invoke('auth:get-credentials');
        if (result.success) {
                            if (content.type === 'series') {
                // Episodes + play URL via IPC (Xtream, M3U e Stalker).
                const infoResult = await window.ipcRenderer.invoke('series:get-info', { seriesId: content.id }) as {
                    success: boolean; info?: { episodes?: Record<string, SeriesEpisode[]> };
                };
                const seriesInfo = infoResult.info;

                // Store episode data for navigation
                if (seriesInfo?.episodes) {
                    setSeriesEpisodeData({
                        seriesId: content.id,
                        episodes: seriesInfo.episodes
                    });
                }

                const episodes = seriesInfo?.episodes?.[content.season || 1];
                const episode = episodes?.find((ep: SeriesEpisode) => Number(ep.episode_num) === (content.episode || 1));
                if (episode) {
                    const urlResult = await window.ipcRenderer.invoke('streams:get-series-url', {
                        streamId: episode.id,
                        container: episode.container_extension || 'mp4'
                    }) as { success: boolean; url?: string };
                    if (urlResult.success && urlResult.url) return urlResult.url;
                }
                throw new Error('Episode not found');
            } else {
                // Movie URL via IPC (Xtream, M3U e Stalker).
                const urlResult = await window.ipcRenderer.invoke('streams:get-vod-url', {
                    streamId: content.id,
                    container: 'mp4'
                }) as { success: boolean; url?: string };
                if (urlResult.success && urlResult.url) return urlResult.url;
                throw new Error('Movie not found');
            }
        }
        throw new Error('Credentials not found');
    };
}
