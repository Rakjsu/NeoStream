// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Filtro infantil/parental falha FECHADO (N022) e compara ids como TEXTO (N023).
 * Monta o hook de verdade (react-dom/client + act).
 */
const mocks = vi.hoisted(() => ({
    buscarFilme: vi.fn(),
}));

vi.mock('../services/indexedDBCache', () => ({
    indexedDBCache: {
        getHiddenItems: vi.fn(async () => [] as string[]),
        getAllCachedMovies: vi.fn(async () => new Map<string, string | null>()),
        getAllCachedSeries: vi.fn(async () => new Map<string, string | null>()),
        isItemHidden: vi.fn(async () => false),
        getCachedMovie: vi.fn(async () => null),
        getCachedSeries: vi.fn(async () => null),
        setCacheMovie: vi.fn(async () => undefined),
        setCacheSeries: vi.fn(async () => undefined),
        hideItem: vi.fn(async () => undefined),
    },
}));

vi.mock('../services/parentalService', () => ({
    parentalService: {
        getConfig: () => ({ enabled: false, blockAdultCategories: false }),
        isSessionUnlocked: () => false,
        isContentBlocked: () => false,
    },
}));

vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>();
    return { ...real, searchMovieByName: mocks.buscarFilme, searchSeriesByName: vi.fn(async () => null) };
});

import { useContentFiltering } from './useContentFiltering';

interface Filme { name: string; cat: string[] }
const FILME: Filme = { name: 'Filme Qualquer (2020)', cat: [] };
const FILME_ADULTO: Filme = { name: 'Filme Adulto (2020)', cat: ['66'] };
const ITENS: Filme[] = [FILME, FILME_ADULTO];

type Api = ReturnType<typeof useContentFiltering<Filme>>;
const vitrine: { api: Api | null } = { api: null };
let liberou = false;

function Grade() {
    const api = useContentFiltering<Filme>({
        contentType: 'movie',
        isKidsProfile: true,
        items: ITENS,
        getItemName: f => f.name,
        getItemCategoryIds: f => f.cat,
        onAllowed: () => { liberou = true; },
    });
    useEffect(() => { vitrine.api = api; });
    return null;
}

describe('filtro infantil: falha fechada e ids como texto', () => {
    let container: HTMLDivElement;
    let root: Root;
    const invoke = vi.fn();

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        liberou = false;
        invoke.mockReset();
        mocks.buscarFilme.mockReset();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        Object.defineProperty(window, 'ipcRenderer', {
            configurable: true, writable: true, value: { invoke, send: vi.fn() },
        });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => { root.unmount(); });
        container.remove();
        vitrine.api = null;
        vi.restoreAllMocks();
    });

    it('N023: category_id numerico vindo do provedor bloqueia o item da categoria adulta', async () => {
        invoke.mockResolvedValue({ success: true, data: [{ category_id: 66, category_name: 'Adultos XXX' }] });
        await act(async () => { root.render(<Grade />); });
        expect(vitrine.api!.isItemVisible(FILME_ADULTO)).toBe(false);
        expect(vitrine.api!.isItemVisible(FILME)).toBe(true);
    });

    it('N022: falha ao buscar categorias esconde a grade em vez de liberar', async () => {
        invoke.mockRejectedValue(new Error('provedor fora'));
        await act(async () => { root.render(<Grade />); });
        expect(vitrine.api!.isItemVisible(FILME)).toBe(false);
        expect(vitrine.api!.isItemVisible(FILME_ADULTO)).toBe(false);
        // A grade de Filmes/Series filtra pelo filtro montado uma vez (N027):
        // ele tambem tem de fechar.
        const visivel = vitrine.api!.criarFiltroDeVisibilidade();
        expect(visivel(FILME)).toBe(false);
        expect(visivel(FILME_ADULTO)).toBe(false);
        expect(vitrine.api!.categoriesFailed).toBe(true);
    });

    it('N022: resposta success=false tambem fecha a grade', async () => {
        invoke.mockResolvedValue({ success: false, data: [] });
        await act(async () => { root.render(<Grade />); });
        expect(vitrine.api!.isItemVisible(FILME)).toBe(false);
        expect(vitrine.api!.criarFiltroDeVisibilidade()(FILME)).toBe(false);
    });

    it('N022: TMDB lancando erro no clique do perfil infantil NAO abre o titulo', async () => {
        invoke.mockResolvedValue({ success: true, data: [] });
        mocks.buscarFilme.mockRejectedValue(new Error('tmdb fora'));
        await act(async () => { root.render(<Grade />); });
        await act(async () => { await vitrine.api!.handleItemClick(FILME); });
        expect(liberou).toBe(false);
        expect(vitrine.api!.blockMessage).toContain(FILME.name);
    });
});
