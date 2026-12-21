import type { ContentCounts, MovieData, SeriesData } from './types';

// Simple in-memory cache for data
export const dataCache = {
    series: null as SeriesData[] | null,
    movies: null as MovieData[] | null,
    counts: null as ContentCounts | null,
    timestamp: 0,
    TTL: 5 * 60 * 1000 // 5 minutes
};

export const isCacheValid = () => Date.now() - dataCache.timestamp < dataCache.TTL;
