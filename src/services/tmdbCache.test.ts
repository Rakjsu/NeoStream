import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveMovieDetails, flushTmdbCacheWrites, TMDB_CACHE_MAX_ENTRIES } from './tmdb';

/** Cache do TMDB: gravacao agrupada (debounce + flush) e teto de entradas. */
describe('tmdb cache: gravacao agrupada e teto', () => {
    beforeEach(() => {
        localStorage.setItem('neostream_tmdb_api_key', 'chave-de-teste');
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/search/movie')) return new Response(JSON.stringify({ results: [{ id: 1 }] }), { status: 200 });
            return new Response('{}', { status: 404 });
        }));
    });

    afterEach(() => {
        flushTmdbCacheWrites();
        vi.unstubAllGlobals();
        localStorage.clear();
    });

    it('a entrada nova so chega ao disco no flush, nao a cada gravacao', async () => {
        flushTmdbCacheWrites();
        localStorage.removeItem('tmdb_movie_search');
        await resolveMovieDetails(undefined, 'aaa filme debounce');
        expect(localStorage.getItem('tmdb_movie_search')).toBeNull();
        flushTmdbCacheWrites();
        expect(localStorage.getItem('tmdb_movie_search')).toContain('aaa filme debounce');
    });

    it('passou do teto, as entradas mais antigas saem', async () => {
        for (let i = 0; i < TMDB_CACHE_MAX_ENTRIES + 20; i++) {
            await resolveMovieDetails(undefined, `filme teto numero ${String(i).padStart(4, 'x')}${i}`);
        }
        flushTmdbCacheWrites();
        const gravado = JSON.parse(localStorage.getItem('tmdb_movie_search') ?? '{}') as Record<string, unknown>;
        expect(Object.keys(gravado).length).toBeLessThanOrEqual(TMDB_CACHE_MAX_ENTRIES);
        // Saem as mais antigas, nao as novas.
        const texto = JSON.stringify(gravado);
        expect(texto).toContain('numero x419419');
        expect(texto).not.toContain('numero xxx00"');
    });

    it('entradas vencidas no disco nao sobem para a memoria nem voltam ao disco', async () => {
        const antigo = Date.now() - 25 * 60 * 60 * 1000;
        localStorage.setItem('tmdb_movie_search', JSON.stringify({
            'vencido filme': { data: '99', timestamp: antigo },
            'vivo filme': { data: '77', timestamp: Date.now() },
        }));
        vi.resetModules();
        const mod = await import('./tmdb');
        await mod.resolveMovieDetails(undefined, 'outro filme novo');
        mod.flushTmdbCacheWrites();
        const gravado = localStorage.getItem('tmdb_movie_search') ?? '';
        expect(gravado).not.toContain('vencido filme');
        expect(gravado).toContain('vivo filme');
    });
});
