// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

/**
 * A Home agendava a animação de entrada (100 ms) sem cancelar ao sair da tela, e
 * ainda criava o timer quando o catálogo chegava depois de ela já ter saído. No CI
 * isso virava "window is not defined" num teste alheio, de vez em quando.
 */

vi.mock('../components/ContentDetailModal', () => ({ ContentDetailModal: () => null }));
vi.mock('../components/AsyncVideoPlayer', () => ({ default: () => null }));
vi.mock('../components/NextEpisodes', () => ({ NextEpisodes: () => null }));
vi.mock('../components/ResumeModal', () => ({ ResumeModal: () => null }));
vi.mock('../components/ContinueFramePreview', () => ({ ContinueFramePreview: () => null }));
vi.mock('../services/recommendationService', () => ({ getHomeRecommendations: vi.fn(async () => []) }));
vi.mock('../services/traktBackfillService', () => ({ runTraktBackfill: vi.fn() }));

import { Home } from './Home';

type Timer = ReturnType<typeof setTimeout>;

let container: HTMLDivElement;
let root: Root;
let pendentes: Set<Timer>;
let criados: number;
let liberarFilmes: () => void;

const respirar = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

describe('Home: timer da animação de entrada', () => {
    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.stubGlobal('__APP_VERSION__', '0.0.0-teste');
        localStorage.clear();
        localStorage.setItem('neostream_resume_on_open', '0');
        const filmes = new Promise<void>(r => { liberarFilmes = r; });
        Object.defineProperty(window, 'ipcRenderer', {
            configurable: true,
            writable: true,
            value: {
                invoke: vi.fn(async (canal: string) => {
                    if (canal === 'content:get-counts') return { success: true, counts: { live: 0, vod: 1, series: 0 } };
                    if (canal === 'streams:get-series') return { success: true, data: [] };
                    if (canal === 'streams:get-vod') {
                        await filmes;
                        return { success: true, data: [{ stream_id: 7, name: 'Filme', stream_icon: 'capa.jpg' }] };
                    }
                    return { success: false };
                }),
                send: vi.fn(), on: vi.fn(), off: vi.fn(), removeListener: vi.fn(),
            },
        });
        // Só o timer que liga a animação de entrada interessa: os outros passam direto.
        pendentes = new Set();
        criados = 0;
        const criar = globalThis.setTimeout, limpar = globalThis.clearTimeout;
        vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...resto: unknown[]) => {
            const id = (criar as (...a: unknown[]) => Timer)(fn, ms, ...resto);
            if (ms === 100 && String(fn).includes('setIsVisible')) { criados++; pendentes.add(id); }
            return id;
        }) as typeof setTimeout);
        vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((id?: Timer) => {
            if (id !== undefined) pendentes.delete(id);
            limpar(id);
        }) as typeof clearTimeout);
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => { window.dispatchEvent(new Event('neostream-catalog-refresh')); root.unmount(); });
        container.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        localStorage.clear();
    });

    it('catálogo que chega depois de sair da tela não cria o timer', async () => {
        await act(async () => { root.render(<MemoryRouter><Home /></MemoryRouter>); });
        act(() => { root.unmount(); });
        liberarFilmes();
        await respirar();
        expect(criados).toBe(0);
        root = createRoot(container);
    });

    it('sair da tela antes dos 100 ms cancela o timer já criado', async () => {
        await act(async () => { root.render(<MemoryRouter><Home /></MemoryRouter>); });
        liberarFilmes();
        for (let i = 0; i < 20 && criados === 0; i++) await act(async () => { await Promise.resolve(); });
        expect(criados).toBeGreaterThan(0);
        act(() => { root.unmount(); });
        expect(pendentes.size).toBe(0);
        root = createRoot(container);
    });
});
