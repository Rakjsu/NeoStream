// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useEffect, useMemo } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * N042: as classificações em cache (e ocultos/categorias bloqueadas) chegam do
 * IndexedDB/IPC DEPOIS da lista. A grade filtra num useMemo; se esses três
 * valores não estiverem nas deps, o filme que a classificação bloqueia fica
 * na tela até algo mais mexer na lista. Aqui a grade usa as deps como as
 * páginas de Filmes/Séries: a classificação chega depois e o item tem que sumir.
 */
let classificacoes = new Map<string, string | null>();
let liberarClassificacoes: () => void = () => undefined;

vi.mock('../services/indexedDBCache', () => ({
    indexedDBCache: {
        getHiddenItems: vi.fn(async () => [] as string[]),
        getAllCachedMovies: vi.fn(() => new Promise<Map<string, string | null>>(resolve => {
            liberarClassificacoes = () => resolve(classificacoes);
        })),
        getAllCachedSeries: vi.fn(async () => new Map<string, string | null>()),
    },
}));

vi.mock('../services/parentalService', () => ({
    parentalService: {
        getConfig: () => ({ enabled: true, blockAdultCategories: false }),
        isSessionUnlocked: () => false,
        isContentBlocked: (r: string) => r === '18',
    },
}));

import { useContentFiltering } from './useContentFiltering';

interface Filme { name: string }
const ITENS: Filme[] = [{ name: 'Filme Livre' }, { name: 'Filme Adulto' }];
let visiveis: string[] = [];

function Grade() {
    const { criarFiltroDeVisibilidade, hiddenItems, blockedCategoryIds, cachedRatings } = useContentFiltering<Filme>({
        contentType: 'movie',
        isKidsProfile: false,
        items: ITENS,
        getItemName: f => f.name,
        getItemCategoryIds: () => [],
        onAllowed: () => undefined,
    });
    const filtrados = useMemo(() => {
        const visivel = criarFiltroDeVisibilidade();
        return ITENS.filter(visivel);
    // mesmas deps das páginas VOD/Series
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hiddenItems, blockedCategoryIds, cachedRatings]);
    useEffect(() => { visiveis = filtrados.map(f => f.name); });
    return null;
}

describe('filtro da grade com dados assíncronos', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        Object.defineProperty(window, 'ipcRenderer', {
            configurable: true,
            writable: true,
            value: { invoke: vi.fn(async () => ({ success: false })), send: vi.fn() },
        });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => { root.unmount(); });
        container.remove();
    });

    it('classificação que chega depois da lista esconde o item bloqueado', async () => {
        classificacoes = new Map([['filme adulto', '18']]);
        await act(async () => { root.render(<Grade />); });
        expect(visiveis).toEqual(['Filme Livre', 'Filme Adulto']); // ainda sem classificação

        await act(async () => { liberarClassificacoes(); });

        expect(visiveis).toEqual(['Filme Livre']);
    });
});
