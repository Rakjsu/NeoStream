import { useState, useEffect, useMemo, useCallback } from 'react';
import { watchProgressService } from '../../services/watchProgressService';
import { downloadService } from '../../services/downloadService';
import { sortedSeasonKeys } from '../../utils/seriesEpisodes';
import type { SeriesInfo } from './fichaCompartilhado';

interface Parametros {
    contentId: string;
    contentType: 'series' | 'movie';
    contentName: string;
    onPlay: (season?: number, episode?: number, offlineUrl?: string) => void;
    /** Contador do modal que invalida o progresso por episódio (✓ manual, etc.). */
    refresh: number;
}

/**
 * Episódios da série, a temporada/episódio selecionados, a carga (com erro e
 * "tentar de novo"), o teclado (↑/↓/Enter) e o progresso de cada episódio.
 */
export function useTemporadasDaFicha({ contentId, contentType, contentName, onPlay, refresh }: Parametros) {
    const [seriesInfo, setSeriesInfo] = useState<SeriesInfo | null>(null);
    const [selectedSeason, setSelectedSeason] = useState(1);
    const [selectedEpisode, setSelectedEpisode] = useState(1);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);

    /**
     * Toca o que está selecionado, preferindo o arquivo já baixado.
     *
     * Fica numa função só porque há DUAS portas para a mesma ação — o botão
     * azul e o Enter do teclado — e só uma delas resolvia o arquivo local. A
     * outra tocava o stream do provedor com a ficha dizendo "Offline".
     */
    const tocarSelecionado = useCallback(() => {
        const localPath = contentType === 'movie'
            ? downloadService.getOfflineFilePath(contentName, 'movie')
            : downloadService.getOfflineEpisodePath(contentName, selectedSeason, selectedEpisode);
        onPlay(
            contentType === 'series' ? selectedSeason : undefined,
            contentType === 'series' ? selectedEpisode : undefined,
            localPath || undefined
        );
    }, [contentType, contentName, selectedSeason, selectedEpisode, onPlay]);

    useEffect(() => {
        if (contentType !== 'series') return;

        queueMicrotask(() => {
            setLoading(true);
            setLoadError(false);
        });
        // Episodes come via IPC: the main process proxies get_series_info for
        // Xtream and builds the same shape from the parsed list for M3U.
        window.ipcRenderer.invoke('series:get-info', { seriesId: contentId }).then(result => {
            if ((result as { success: boolean }).success) {
                Promise.resolve((result as { info: SeriesInfo }).info)
                    .then((data: SeriesInfo) => {
                        // 📺 O provedor responde "deu certo" sem nenhuma temporada:
                        // série não casada no parse da M3U (os `series_id` são
                        // posicionais, então uma série nova no meio desloca todo
                        // mundo e o id guardado em Favoritos/Assistir Depois cai
                        // no vazio), Stalker sem temporadas, ou painel que manda
                        // erro em HTTP 200. Sem isto a coluna fica em branco pra
                        // sempre: a lista pede `seasons.length > 0` e o aviso com
                        // "Tentar de novo" pede `loadError` — nenhum dos dois casa.
                        if (sortedSeasonKeys(data?.episodes).length === 0) {
                            setSeriesInfo(null);
                            setLoadError(true);
                            setLoading(false);
                            return;
                        }
                        setSeriesInfo(data);

                        // Check for existing progress
                        const lastWatched = watchProgressService.getLastWatchedEpisode(contentId);
                        if (lastWatched) {
                            const episodeProgress = watchProgressService.getEpisodeProgress(
                                contentId,
                                lastWatched.season,
                                lastWatched.episode
                            );

                            // Check if the last watched episode is complete (>90% or completed flag)
                            const isComplete = episodeProgress && (
                                episodeProgress.completed ||
                                (episodeProgress.duration > 0 && episodeProgress.currentTime / episodeProgress.duration > 0.9)
                            );

                            if (isComplete) {
                                // Auto-advance to next episode
                                const seasons = Object.keys(data.episodes || {}).map(Number).sort((a, b) => a - b);
                                const currentSeasonIndex = seasons.indexOf(lastWatched.season);
                                const currentSeasonEpisodes = data.episodes?.[lastWatched.season] || [];
                                const totalEpisodesInSeason = currentSeasonEpisodes.length;

                                if (lastWatched.episode < totalEpisodesInSeason) {
                                    // Next episode in same season
                                    setSelectedSeason(lastWatched.season);
                                    setSelectedEpisode(lastWatched.episode + 1);
                                } else if (currentSeasonIndex < seasons.length - 1) {
                                    // First episode of next season
                                    const nextSeason = seasons[currentSeasonIndex + 1];
                                    setSelectedSeason(nextSeason);
                                    setSelectedEpisode(1);
                                } else {
                                    // Last episode of last season - stay on it
                                    setSelectedSeason(lastWatched.season);
                                    setSelectedEpisode(lastWatched.episode);
                                }
                            } else {
                                // Not complete - select the episode to continue watching
                                setSelectedSeason(lastWatched.season);
                                setSelectedEpisode(lastWatched.episode);
                            }
                        } else {
                            setSelectedSeason(1);
                            setSelectedEpisode(1);
                        }
                        setLoading(false);
                    })
                    .catch(() => {
                        setSeriesInfo(null);
                        setLoadError(true);
                        setLoading(false);
                    });
            } else {
                setLoadError(true);
                setLoading(false);
            }
        }).catch(() => {
            // O `.catch` de cima pendura no `.then(data)` — só pega exceção do
            // corpo dele. Se o próprio `invoke` rejeitar, sem este a rejeição
            // fica solta e o "Carregando episódios..." não sai mais da coluna.
            setLoadError(true);
            setLoading(false);
        });
    }, [contentId, contentType, retryNonce]);

    // Keyboard: ↑/↓ move the selected episode, Enter plays it (series only).
    useEffect(() => {
        if (contentType !== 'series') return;
        const onKey = (e: KeyboardEvent) => {
            // 🏷️ A tecla é do campo onde a pessoa está digitando (a tag
            // pessoal, por exemplo): Enter ali salva a tag e as setas mexem no
            // cursor/sugestões — não tocam nem trocam o episódio. Mesmo
            // critério do atalho do player (VideoPlayer/useKeyboardShortcuts).
            const target = e.target as HTMLElement | null;
            if (target && (
                target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                target.tagName === 'SELECT' ||
                target.isContentEditable
            )) return;
            const eps = seriesInfo?.episodes?.[selectedSeason] || [];
            if (!eps.length) return;
            const idx = eps.findIndex(ep => Number(ep.episode_num) === selectedEpisode);
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                const nextEp = eps[Math.min(idx + 1, eps.length - 1)];
                if (nextEp) setSelectedEpisode(Number(nextEp.episode_num));
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prevEp = eps[Math.max(idx - 1, 0)];
                if (prevEp) setSelectedEpisode(Number(prevEp.episode_num));
            } else if (e.key === 'Enter') {
                tocarSelecionado();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [contentType, seriesInfo, selectedSeason, selectedEpisode, tocarSelecionado]);

    // Per-episode watch state for the selected season, computed once per
    // change instead of two service lookups per row per render.
    const episodeProgressMap = useMemo(() => {
        const map = new Map<number, { watched: boolean; pct: number }>();
        if (contentType !== 'series') return map;
        const eps = seriesInfo?.episodes?.[selectedSeason] || [];
        for (const ep of eps) {
            const epNum = Number(ep.episode_num);
            const watched = watchProgressService.isEpisodeWatched(contentId, selectedSeason, epNum);
            const prog = watched ? null : watchProgressService.getEpisodeProgress(contentId, selectedSeason, epNum);
            const pct = (prog && prog.duration > 0) ? Math.min(100, (prog.currentTime / prog.duration) * 100) : 0;
            map.set(epNum, { watched, pct });
        }
        return map;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `refresh` só invalida o cálculo: o progresso vem do serviço, não de estado do React
    }, [contentType, seriesInfo, selectedSeason, contentId, refresh]);

    const seasons = sortedSeasonKeys(seriesInfo?.episodes);
    const episodes = seriesInfo?.episodes?.[selectedSeason] || [];

    return {
        seriesInfo,
        selectedSeason,
        setSelectedSeason,
        selectedEpisode,
        setSelectedEpisode,
        loading,
        loadError,
        setRetryNonce,
        tocarSelecionado,
        episodeProgressMap,
        seasons,
        episodes,
    };
}
