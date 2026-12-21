import { useEffect, useState } from 'react';
import { watchLaterService } from '../../services/watchLater';
import { findDepartures } from '../../services/catalogDeparturesService';
import type { MovieData, SeriesData } from './types';

/** 📉 Títulos do "Ver depois" que saíram do catálogo (com o catálogo carregado). */
export function useSaidasDoCatalogo(allMovies: MovieData[], allSeries: SeriesData[]) {
    const [departures, setDepartures] = useState<{ id: string; name: string }[]>([]);

    useEffect(() => {
        if (allMovies.length === 0 && allSeries.length === 0) return;
        const catalogIds = new Set<string>([
            ...allMovies.map(m => `movie:${m.stream_id}`),
            ...allSeries.map(s => `series:${s.series_id}`),
        ]);
        const tracked = watchLaterService.getAll().map(w => ({ id: `${w.type}:${w.id}`, name: w.name }));
        const found = findDepartures(catalogIds, tracked);
        queueMicrotask(() => setDepartures(found));
    }, [allMovies, allSeries]);

    return [departures, setDepartures] as const;
}
