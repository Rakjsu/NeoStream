// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * N109: durante um cast o progresso era gravado por DOIS lugares (o
 * GlobalCastIndicator a cada 2 s e o historyPoll do WebRemoteBridge a cada
 * 5 s). Agora o dono e o GlobalCastIndicator, com piso de 5 s
 * (shouldSampleProgress). Para o cast iniciado pelo CELULAR continuar
 * gravando, o bridge manda o `meta` do conteudo no cast:play, e o main o
 * devolve no cast:get-status.
 */
vi.mock('../services/tmdbKey', () => ({ espelharChaveTmdbNoMain: vi.fn() }));
vi.mock('./CastControls', () => ({ CastControls: () => null }));

const salvarFilme = vi.hoisted(() => vi.fn());
const salvarEpisodio = vi.hoisted(() => vi.fn());
vi.mock('../services/movieProgressService', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/movieProgressService')>();
    return { ...real, movieProgressService: { ...real.movieProgressService, saveMovieTime: salvarFilme } };
});
vi.mock('../services/watchProgressService', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/watchProgressService')>();
    return { ...real, watchProgressService: { ...real.watchProgressService, saveVideoTime: salvarEpisodio } };
});

import { GlobalCastIndicator } from './GlobalCastIndicator';
import { WebRemoteBridge } from './WebRemoteBridge';

type Handler = (e: unknown, action: string, arg?: unknown, target?: unknown) => void;

let container: HTMLDivElement;
let root: Root;
let invoke: ReturnType<typeof vi.fn>;
let ouvintes: Map<string, Handler>;
let status: () => unknown;

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    salvarFilme.mockClear();
    salvarEpisodio.mockClear();
    localStorage.clear();
    sessionStorage.clear();
    ouvintes = new Map();
    status = () => ({ success: true, active: false });
    invoke = vi.fn(async (canal: string) => {
        if (canal === 'cast:get-status') return status();
        if (canal === 'streams:get-vod') return { success: true, data: [{ stream_id: 42, name: 'Matrix', category_id: '1', container_extension: 'mkv' }] };
        if (canal === 'streams:get-vod-url') return { success: true, url: 'http://x/m.mkv' };
        if (canal === 'cast:discover') return { success: true, devices: [{ id: 'cc1', name: 'Sala' }] };
        if (canal === 'series:get-info') return { success: true, info: { episodes: { '2': [{ id: 900, episode_num: 3, title: 'Ep', container_extension: 'mp4' }] } } };
        if (canal === 'streams:get-series-url') return { success: true, url: 'http://x/e.mp4' };
        if (canal === 'cast:play') return { success: true };
        return { success: false };
    });
    (window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke,
        on: vi.fn((canal: string, fn: Handler) => { ouvintes.set(canal, fn); }),
        off: vi.fn(),
        send: vi.fn(),
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    vi.useRealTimers();
});

const filmeNoStatus = (cur: number) => ({
    success: true, active: true, deviceName: 'Sala', currentTime: cur, duration: 7200,
    meta: { contentId: '42', contentType: 'movie', title: 'Matrix' },
});

describe('progresso do cast tem um dono so (N109)', () => {
    it('GlobalCastIndicator grava no maximo a cada 5 s, mesmo pollando a cada 2 s', async () => {
        await act(async () => { root.render(<GlobalCastIndicator />); });
        const posicoes = [100, 102, 104, 106, 108, 110, 112];
        for (const cur of posicoes) {
            status = () => filmeNoStatus(cur);
            await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
        }
        // 100 grava; 102 e 104 nao; 106 grava (>= 5 s); 108 e 110 nao; 112 grava.
        const gravados = salvarFilme.mock.calls.map(c => c[2]);
        expect(gravados.length).toBeLessThanOrEqual(4);
        expect(gravados.length).toBeGreaterThanOrEqual(2);
        for (let i = 1; i < gravados.length; i++) expect(gravados[i] - gravados[i - 1]).toBeGreaterThanOrEqual(5);
    });

    it('o bridge NAO grava mais por conta propria (sem historyPoll duplicado)', async () => {
        await act(async () => { root.render(<WebRemoteBridge />); });
        const handler = ouvintes.get('media:control') as Handler;
        await act(async () => { handler(null, 'requestCatalog', ''); });
        await act(async () => { handler(null, 'castMovie', '42'); });
        status = () => filmeNoStatus(500);
        await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });

        expect(salvarFilme).not.toHaveBeenCalled();
        expect(invoke.mock.calls.filter(c => c[0] === 'cast:get-status')).toHaveLength(0);
    });

    it('cast iniciado pelo celular leva o meta do filme (e por isso o dono grava)', async () => {
        await act(async () => { root.render(<WebRemoteBridge />); });
        const handler = ouvintes.get('media:control') as Handler;
        await act(async () => { handler(null, 'requestCatalog', ''); });
        await act(async () => { handler(null, 'castMovie', '42'); });

        const play = invoke.mock.calls.find(c => c[0] === 'cast:play');
        expect(play, 'o bridge mandou cast:play').toBeTruthy();
        expect(play![1]).toMatchObject({
            title: 'Matrix',
            meta: { contentId: '42', contentType: 'movie', title: 'Matrix' },
        });
    });

    it('episodio lancado pelo celular leva o meta da serie, temporada e episodio', async () => {
        await act(async () => { root.render(<WebRemoteBridge />); });
        const handler = ouvintes.get('media:control') as Handler;
        await act(async () => { handler(null, 'requestSeriesInfo', '7'); });
        await act(async () => { handler(null, 'castEpisode', '900'); });

        const play = invoke.mock.calls.find(c => c[0] === 'cast:play');
        expect(play, 'o bridge mandou cast:play').toBeTruthy();
        expect(play![1]).toMatchObject({
            meta: { contentId: '7', contentType: 'series', season: 2, episode: 3 },
        });
    });

    it('com alvo Chromecast escolhido no celular o meta tambem vai', async () => {
        await act(async () => { root.render(<WebRemoteBridge />); });
        const handler = ouvintes.get('media:control') as Handler;
        await act(async () => { handler(null, 'requestCatalog', ''); });
        await act(async () => { handler(null, 'castMovie', '42', { deviceId: 'cc1', deviceType: 'chromecast' }); });

        const play = invoke.mock.calls.find(c => c[0] === 'cast:play');
        expect(play![1]).toMatchObject({ deviceId: 'cc1', meta: { contentId: '42', contentType: 'movie' } });
    });
});
