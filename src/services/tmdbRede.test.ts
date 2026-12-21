import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchMovieTrailer, fetchCollection, tmdbFetch } from './tmdb'

const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });

describe('tmdb: falha de rede nao vira "sem trailer"', () => {
    beforeEach(() => { localStorage.setItem('neostream_tmdb_api_key', 'chave-de-teste'); });
    afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

    it('busca com 401 nao grava o negativo: a proxima tentativa acha o trailer', async () => {
        let ligado = false;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (!ligado) return json({}, 401);
            if (url.includes('/search/movie')) return json({ results: [{ id: 7 }] });
            return json({ results: [{ type: 'Trailer', site: 'YouTube', key: 'abc' }] });
        }));
        expect(await fetchMovieTrailer('Filme Rede Um')).toBeNull();
        ligado = true;
        expect(await fetchMovieTrailer('Filme Rede Um')).toBe('https://www.youtube.com/watch?v=abc');
    });

    it('videos com erro nao grava o negativo', async () => {
        let ligado = false;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/search/movie')) return json({ results: [{ id: 8 }] });
            if (!ligado) return json({}, 401);
            return json({ results: [{ type: 'Trailer', site: 'YouTube', key: 'xyz' }] });
        }));
        expect(await fetchMovieTrailer('Filme Rede Dois')).toBeNull();
        ligado = true;
        expect(await fetchMovieTrailer('Filme Rede Dois')).toBe('https://www.youtube.com/watch?v=xyz');
    });

    it('videos pt-BR com erro nao cai no en-US nem grava o negativo', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/search/movie')) return json({ results: [{ id: 9 }] });
            if (url.includes('language=pt-BR')) return json({}, 401);
            return json({ results: [{ type: 'Trailer', site: 'YouTube', key: 'en1' }] });
        }));
        expect(await fetchMovieTrailer('Filme Rede Quatro')).toBeNull();
    });

    it('videos en-US com erro (pt-BR vazio) nao grava o negativo', async () => {
        let ligado = false;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url.includes('/search/movie')) return json({ results: [{ id: 10 }] });
            if (url.includes('language=pt-BR')) return json({ results: [] });
            return ligado ? json({ results: [{ type: 'Trailer', site: 'YouTube', key: 'en2' }] }) : json({}, 401);
        }));
        expect(await fetchMovieTrailer('Filme Rede Cinco')).toBeNull();
        ligado = true;
        expect(await fetchMovieTrailer('Filme Rede Cinco')).toBe('https://www.youtube.com/watch?v=en2');
    });

    it('200 com results vazio continua gravando "sem trailer" (nao repete a busca)', async () => {
        const f = vi.fn(async () => json({ results: [] }));
        vi.stubGlobal('fetch', f);
        expect(await fetchMovieTrailer('Filme Rede Tres')).toBeNull();
        expect(await fetchMovieTrailer('Filme Rede Tres')).toBeNull();
        expect(f).toHaveBeenCalledTimes(1);
    });

    it('colecao com 500 nao fica negativa em cache', async () => {
        let ligado = false;
        vi.stubGlobal('fetch', vi.fn(async () => (ligado ? json({ id: 1, name: 'C', parts: [] }) : json({}, 401))));
        expect(await fetchCollection('99')).toBeNull();
        ligado = true;
        expect((await fetchCollection('99'))?.name).toBe('C');
    });
});

describe('tmdbFetch: timeout, repeticao e pedidos iguais', () => {
    beforeEach(() => { localStorage.setItem('neostream_tmdb_api_key', 'chave-de-teste'); });
    afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

    it('manda AbortSignal e a api_key sai de um lugar so', async () => {
        const f = vi.fn(async (...args: [string, RequestInit?]) => { void args; return json({}); });
        vi.stubGlobal('fetch', f);
        await tmdbFetch('https://api.themoviedb.org/3/movie/1?language=pt-BR');
        expect(f.mock.calls[0][0]).toBe('https://api.themoviedb.org/3/movie/1?language=pt-BR&api_key=chave-de-teste');
        expect(f.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it('429 repete uma vez e devolve a segunda resposta', async () => {
        const f = vi.fn()
            .mockResolvedValueOnce(json({}, 429))
            .mockResolvedValueOnce(json({ ok: 1 }));
        vi.stubGlobal('fetch', f);
        const r = await tmdbFetch('https://api.themoviedb.org/3/movie/2?x=1');
        expect(f).toHaveBeenCalledTimes(2);
        expect(r.status).toBe(200);
    });

    it('429 duas vezes devolve o 429 (so uma repeticao)', async () => {
        const f = vi.fn(async () => json({}, 429));
        vi.stubGlobal('fetch', f);
        const r = await tmdbFetch('https://api.themoviedb.org/3/movie/3?x=1');
        expect(f).toHaveBeenCalledTimes(2);
        expect(r.status).toBe(429);
    });

    it('pedidos iguais em voo viram um so e cada um le o proprio corpo', async () => {
        const f = vi.fn(async () => json({ a: 1 }));
        vi.stubGlobal('fetch', f);
        const [a, b] = await Promise.all([
            tmdbFetch('https://api.themoviedb.org/3/movie/4?x=1'),
            tmdbFetch('https://api.themoviedb.org/3/movie/4?x=1'),
        ]);
        expect(f).toHaveBeenCalledTimes(1);
        expect(await a.json()).toEqual({ a: 1 });
        expect(await b.json()).toEqual({ a: 1 });
    });

    it('503 tambem repete uma vez', async () => {
        const f = vi.fn().mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json({}));
        vi.stubGlobal('fetch', f);
        const r = await tmdbFetch('https://api.themoviedb.org/3/movie/5?x=1');
        expect(f).toHaveBeenCalledTimes(2);
        expect(r.status).toBe(200);
    });

    it('Retry-After enorme e limitado a 3 s', async () => {
        vi.useFakeTimers();
        try {
            const f = vi.fn()
                .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '60' } }))
                .mockResolvedValueOnce(json({}));
            vi.stubGlobal('fetch', f);
            const p = tmdbFetch('https://api.themoviedb.org/3/movie/6?x=1');
            await vi.advanceTimersByTimeAsync(3000);
            expect((await p).status).toBe(200);
        } finally { vi.useRealTimers(); }
    });
});
