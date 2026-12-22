import { useEffect, useState } from 'react';
import { getHomeRecommendations, type RecommendationGroup } from '../../services/recommendationService';
import type { MovieData, SeriesData } from './types';

/**
 * Build personalized recommendations ("Porque você assistiu X") from local
 * watch history + genre/category/franchise scoring (recommendationService).
 */
export function useRecomendacoes(allMovies: MovieData[], allSeries: SeriesData[]) {
    const [recommendationGroups, setRecommendationGroups] = useState<RecommendationGroup[]>([]);

    useEffect(() => {
        if (allSeries.length === 0 && allMovies.length === 0) return;

        // Only run once when we have data
        if (recommendationGroups.length > 0) return;

        let cancelled = false;
        getHomeRecommendations(allMovies, allSeries)
            .then(groups => {
                if (!cancelled && groups.length > 0) setRecommendationGroups(groups);
            })
            .catch(error => console.error('Failed to build recommendations:', error));

        return () => { cancelled = true; };
    // This intentionally depends on list sizes only to avoid rebuilding recommendations
    // every time array identities change during the Home page refresh cycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- depende só do tamanho das listas, para não remontar as recomendações a cada troca de identidade do array
    }, [allSeries.length, allMovies.length]);

    return [recommendationGroups, setRecommendationGroups] as const;
}
