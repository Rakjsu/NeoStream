// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * N152: as classificacoes em cache eram relidas do IndexedDB INTEIRO a cada
 * troca da lista de itens. Agora o hook recarrega quando a VERSAO do cache
 * muda (alguma gravacao), nao quando a lista muda. Um efeito velho (de antes
 * da troca de perfil) tambem nao pode sobrescrever o mais novo.
 */
const leituras = vi.hoisted(() => ({ filmes: vi.fn(async () => new Map<string, string | null>()) }));

vi.mock('../services/indexedDBCache', () => ({
    indexedDBCache: {
        getHiddenItems: vi.fn(async () => [] as string[]),
        getAllCachedMovies: leituras.filmes,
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
import { avisarMudancaNoCache } from '../services/versaoDoCacheDeClassificacao';

interface Filme { name: string }
let ratingsVistos: Map<string, string | null> = new Map();

function Grade({ itens, kids = false }: { itens: Filme[]; kids?: boolean }) {
    const { cachedRatings } = useContentFiltering<Filme>({
        contentType: 'movie',
        isKidsProfile: kids,
        items: itens,
        getItemName: f => f.name,
        getItemCategoryIds: () => [],
        onAllowed: () => undefined,
    });
    useEffect(() => { ratingsVistos = cachedRatings; }, [cachedRatings]);
    return null;
}

describe('classificacoes em cache seguem a versao do cache (N152)', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        Object.defineProperty(window, 'ipcRenderer', {
            configurable: true,
            writable: true,
            value: { invoke: vi.fn(async () => ({ success: false })), send: vi.fn() },
        });
        leituras.filmes.mockClear();
        leituras.filmes.mockImplementation(async () => new Map<string, string | null>());
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => { root.unmount(); });
        container.remove();
    });

    it('trocar a lista de itens NAO relê o cache', async () => {
        await act(async () => { root.render(<Grade itens={[{ name: 'A' }]} />); });
        expect(leituras.filmes).toHaveBeenCalledTimes(1);

        await act(async () => { root.render(<Grade itens={[{ name: 'A' }, { name: 'B' }]} />); });
        await act(async () => { root.render(<Grade itens={[{ name: 'C' }]} />); });
        expect(leituras.filmes).toHaveBeenCalledTimes(1);
    });

    it('uma gravacao no cache (versao nova) relê e traz a classificacao', async () => {
        await act(async () => { root.render(<Grade itens={[{ name: 'A' }]} />); });
        expect(ratingsVistos.size).toBe(0);

        leituras.filmes.mockImplementation(async () => new Map<string, string | null>([['a', '18']]));
        await act(async () => { avisarMudancaNoCache(); });

        expect(leituras.filmes).toHaveBeenCalledTimes(2);
        expect(ratingsVistos.get('a')).toBe('18');
    });

    it('leitura velha que termina depois nao sobrescreve a mais nova', async () => {
        let soltarVelha: () => void = () => undefined;
        leituras.filmes.mockImplementationOnce(() => new Promise<Map<string, string | null>>(resolve => {
            soltarVelha = () => resolve(new Map([['a', 'L']]));
        }));
        await act(async () => { root.render(<Grade itens={[{ name: 'A' }]} />); });

        leituras.filmes.mockImplementation(async () => new Map<string, string | null>([['a', '18']]));
        await act(async () => { avisarMudancaNoCache(); });
        expect(ratingsVistos.get('a')).toBe('18');

        await act(async () => { soltarVelha(); });
        expect(ratingsVistos.get('a')).toBe('18');
    });
});
