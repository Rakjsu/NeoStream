import { useEffect, useState } from 'react';
import { watchProgressService } from '../../services/watchProgressService';
import { newEpisodesService } from '../../services/newEpisodesService';
import { newEpisodeNotifier } from '../../services/newEpisodeNotifier';
import { favoritesService } from '../../services/favoritesService';
import type { SeriesData, Traduzir } from './types';

/**
 * Followed series with new episodes (provider last_modified bumped since
 * the user last opened them) — feeds the "Novos episódios" row.
 *
 * `updatedSeriesIds` traz TODAS as séries seguidas com episódio novo (a fileira
 * mostra só as 20 mais recentes). É daí que o card do continuar lê o selo
 * "Novo Ep!" — o mesmo cálculo da fileira, sem o corte dela.
 */
export function useNovosEpisodios(allSeries: SeriesData[], refreshTrigger: number, t: Traduzir) {
    const [updatedSeries, setUpdatedSeries] = useState<SeriesData[]>([]);
    const [updatedSeriesIds, setUpdatedSeriesIds] = useState<Set<string>>(new Set());

    useEffect(() => {
        if (allSeries.length === 0) return;
        queueMicrotask(() => {
            const followed = new Set<string>([
                ...favoritesService.getAll().filter(f => f.type === 'series').map(f => f.id),
                ...watchProgressService.getContinueWatching().keys()
            ]);
            const allUpdated = newEpisodesService.getUpdatedSeries(allSeries, followed);
            const updated = allUpdated.slice(0, 20);
            setUpdatedSeries(updated);
            setUpdatedSeriesIds(new Set(allUpdated.map(u => String(u.series_id))));
            // Opt-in native notification (first computation only primes).
            newEpisodeNotifier.maybeNotify(
                updated.map(u => ({ id: String(u.series_id), name: u.name })),
                {
                    title: t('home', 'newEpisodes'),
                    one: t('home', 'newEpisodesNotifyOne'),
                    many: t('home', 'newEpisodesNotifyMany')
                }
            );
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- length-only dep, same rationale as the recommendations effect
    }, [allSeries.length, refreshTrigger]);

    return { updatedSeries, updatedSeriesIds };
}
