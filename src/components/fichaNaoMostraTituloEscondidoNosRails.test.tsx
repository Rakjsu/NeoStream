import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { resetStorageJsonCache } from '../services/storageJsonCache';
import { esperar } from '../test/esperar';

/**
 * 🔒 Parecidos, Filmografia e Franquia da ficha cruzam o TMDB com o catálogo
 * do app. O índice usado só conhecia título e id: um título que o filtro
 * infantil/parental esconde da grade aparecia ali como botão com capa. Agora o
 * índice só conhece o que o portão deixa este perfil ver; na franquia o título
 * escondido vira "fora do catálogo" (opaco, sem botão), como as partes ausentes.
 *
 * A ficha é montada DE VERDADE (react-dom/client + act); dublês: a TMDB, o IPC
 * do catálogo e o IndexedDB das classificações.
 */

vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>();
    return {
        ...real,
        resolveSeriesDetails: vi.fn(async () => null),
        resolveMovieDetails: vi.fn(async () => ({
            id: 10, title: 'Homem-Aranha', belongs_to_collection: { id: 99, name: 'Homem-Aranha: Coleção' },
        })),
        fetchMovieTrailer: vi.fn(async () => null),
        fetchSeriesTrailer: vi.fn(async () => null),
        fetchCollection: vi.fn(async () => ({
            id: 99, name: 'Homem-Aranha: Coleção',
            parts: [
                { id: 10, title: 'Homem-Aranha', poster_path: '/a.jpg', release_date: '2002-05-01' },
                { id: 11, title: 'Homem-Aranha 2', poster_path: '/b.jpg', release_date: '2004-06-30' },
                { id: 12, title: 'Homem-Aranha 3', poster_path: '/c.jpg', release_date: '2007-05-04' },
            ],
        })),
        fetchSimilarByTmdbId: vi.fn(async () => [
            { id: 21, title: 'Parecido Livre', poster_path: '/p1.jpg', release_date: '2010-01-01' },
            { id: 22, title: 'Parecido Adulto', poster_path: '/p2.jpg', release_date: '2011-01-01' },
        ]),
        fetchCastByTmdbId: vi.fn(async () => []),
    };
});

import { ContentDetailModal } from './ContentDetailModal';
import { resetCatalogTitleIndex } from '../services/catalogTitleIndex';
import { indexedDBCache } from '../services/indexedDBCache';
import { parentalService } from '../services/parentalService';

const CATEGORIAS = [
    { category_id: '1', category_name: 'Filmes' },
    { category_id: '2', category_name: 'Adulto +18' },
];
const FILMES = [
    { stream_id: 1, name: 'Homem-Aranha', category_id: '1' },
    { stream_id: 555, name: 'Homem-Aranha 2', category_id: '1' },
    { stream_id: 556, name: 'Homem-Aranha 3', category_id: '2' },
    { stream_id: 700, name: 'Parecido Livre', category_id: '1' },
    { stream_id: 701, name: 'Parecido Adulto', category_id: '2' },
];

let container: HTMLDivElement;
let root: Root;
let invoke: ReturnType<typeof vi.fn>;
let categoriasOk: boolean;

function semear(infantil: boolean) {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('neostream_active_playlist_id', 'pl1');
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{ id: 'p1', name: 'Perfil', avatar: '🙂', isKids: infantil, createdAt: 1 }],
    }));
    resetStorageJsonCache();
}

const parte = (titulo: string): HTMLElement | null => {
    const legenda = Array.from(container.querySelectorAll('p')).find(p => (p.textContent ?? '').startsWith(`${titulo} (`));
    return legenda?.parentElement ?? null;
};
const parecido = (titulo: string) => container.querySelector(`button[title="${titulo}"]`);
const apagada = (card: HTMLElement | null) => !!card && card.style.opacity !== '' && Number(card.style.opacity) < 1;

async function montar() {
    await act(async () => {
        root.render(
            <MemoryRouter>
                <ContentDetailModal
                    onClose={() => { }}
                    contentId="1"
                    contentType="movie"
                    contentData={{ name: 'Homem-Aranha (2002)', cover: 'https://exemplo.invalido/capa.jpg' }}
                    onPlay={() => { }}
                />
            </MemoryRouter>
        );
    });
    await esperar(() => !!container.textContent?.includes('Homem-Aranha 3 ('), 'rail da coleção na tela');
}

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    resetCatalogTitleIndex();
    categoriasOk = true;
    invoke = vi.fn((canal: string) => {
        if (canal === 'streams:get-vod') return Promise.resolve({ success: true, data: FILMES });
        if (canal === 'streams:get-series') return Promise.resolve({ success: true, data: [] });
        if (canal === 'categories:get-vod') {
            return Promise.resolve(categoriasOk ? { success: true, data: CATEGORIAS } : { success: false });
        }
        return Promise.resolve({ success: true, data: [] });
    });
    Object.defineProperty(window, 'ipcRenderer', {
        configurable: true, writable: true,
        value: { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn() },
    });
    vi.spyOn(indexedDBCache, 'getHiddenItems').mockImplementation(async () => []);
    vi.spyOn(indexedDBCache, 'getAllCachedMovies').mockImplementation(async () => new Map());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    parentalService.setConfig({ enabled: false });
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
});

describe('perfil infantil', () => {
    beforeEach(() => semear(true));

    it('Parecidos e Franquia: título de categoria bloqueada não vira botão; a franquia o marca fora do catálogo', async () => {
        await montar();
        await esperar(() => parte('Homem-Aranha 2')?.tagName === 'BUTTON', 'índice aplicado ao rail');
        await esperar(() => parecido('Parecido Livre') !== null, 'parecido liberado aparecer');

        const bloqueada = parte('Homem-Aranha 3');
        expect(bloqueada).not.toBeNull();
        expect(bloqueada!.tagName).not.toBe('BUTTON');
        expect(bloqueada!.querySelector('button')).toBeNull();
        expect(apagada(bloqueada)).toBe(true);
        expect(bloqueada!.title.includes('Não está no seu catálogo')).toBe(true);

        expect(parecido('Parecido Adulto')).toBeNull();
        expect(container.textContent).not.toContain('Parecido Adulto');
    });

    it('portão que não carrega fecha: nenhum rail abre título nenhum', async () => {
        categoriasOk = false;
        await montar();
        await act(async () => { await new Promise(r => setTimeout(r, 100)); });
        expect(parte('Homem-Aranha 2')?.tagName).not.toBe('BUTTON');
        expect(parecido('Parecido Livre')).toBeNull();
        expect(parecido('Parecido Adulto')).toBeNull();
    });
});

describe('sem filtro nenhum: nada muda', () => {
    beforeEach(() => semear(false));

    it('todos os rails abrem tudo e o portão nem é consultado', async () => {
        await montar();
        await esperar(() => parte('Homem-Aranha 3')?.tagName === 'BUTTON', 'índice aplicado ao rail');
        await esperar(() => parecido('Parecido Adulto') !== null, 'parecido aparecer');
        expect(parecido('Parecido Livre')).not.toBeNull();
        expect(invoke.mock.calls.filter(([c]) => c === 'categories:get-vod')).toHaveLength(0);
        expect(indexedDBCache.getHiddenItems).not.toHaveBeenCalled();
    });
});
