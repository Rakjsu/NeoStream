import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { esperar } from '../test/esperar';

/**
 * 🔒 Listas SALVAS (Favoritos, Ver depois, Fila, Histórico) no perfil infantil.
 *
 * Elas guardam só id, nome e capa; o que entrou antes de o filtro ligar
 * continuava listado, contado e tocando. As telas são montadas de verdade, com
 * o portão real (usePortaoDasListas) e o localStorage do jsdom. Dublês: só a
 * borda (IPC, IndexedDB, TMDB, ficha, player, Trakt, cast).
 *
 * Catálogo: Alfa (cat. Filmes), Beta (cat. Terror = bloqueada ao infantil),
 * Delta (cat. Filmes, mas classificada 18 no cache: só o clique pega).
 */

const castado: { fila: { title: string; url: string }[] | null } = { fila: null };
const urlsPedidas: string[] = [];

vi.mock('../components/ContentDetailModal', () => ({
    ContentDetailModal: (p: { contentData: { name: string } }) => <div data-testid="ficha">{p.contentData.name}</div>,
}));
vi.mock('../components/AsyncVideoPlayer', () => ({ default: () => null }));
vi.mock('../services/subtitleService', () => ({ autoFetchSubtitle: vi.fn(async () => null) }));
vi.mock('../services/castQueue', () => ({
    castResolvedQueue: vi.fn(async (fila: { title: string; url: string }[]) => {
        castado.fila = fila;
        return { status: 'ok', count: fila.length, deviceName: 'TV' };
    }),
}));
vi.mock('../services/traktService', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/traktService')>();
    return {
        ...real,
        fetchTraktWatchlist: vi.fn(async () => [
            { kind: 'movie', title: 'Alfa' },
            { kind: 'movie', title: 'Beta' },
        ]),
    };
});
vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>();
    return { ...real, searchMovieByName: vi.fn(async () => null), searchSeriesByName: vi.fn(async () => null) };
});
/** nome → classificação que o cache devolve no clique. */
const classificacao: Record<string, string> = {};
let segurarCatalogo: Promise<void> | null = null;
vi.mock('../services/indexedDBCache', () => ({
    indexedDBCache: {
        getHiddenItems: vi.fn(async () => [] as string[]),
        isItemHidden: vi.fn(async () => false),
        isItemLiberado: vi.fn(async () => false),
        getCachedMovie: vi.fn(async (name: string) =>
            name in classificacao ? { name, certification: classificacao[name], genres: [], cachedAt: 1 } : null),
        getCachedSeries: vi.fn(async (name: string) =>
            name in classificacao ? { name, certification: classificacao[name], genres: [], cachedAt: 1 } : null),
        setCacheMovie: vi.fn(async () => undefined),
        setCacheSeries: vi.fn(async () => undefined),
        hideItem: vi.fn(async () => undefined),
        getAllCachedMovies: vi.fn(async () => new Map()),
        getAllCachedSeries: vi.fn(async () => new Map()),
    },
}));

import { Favorites } from './Favorites';
import { WatchLater } from './WatchLater';
import { MyList } from './MyList';
import { History } from './History';
import { favoritesService } from '../services/favoritesService';
import { watchLaterService } from '../services/watchLater';
import { queueService } from '../services/queueService';
import { languageService } from '../services/languageService';
import { resetStorageJsonCache } from '../services/storageJsonCache';

const ALFA = '1', BETA = '2', DELTA = '3', FORA = '99';
const FILMES = [
    { stream_id: 1, name: 'Alfa', stream_icon: 'a.jpg', category_id: '1' },
    { stream_id: 2, name: 'Beta', stream_icon: 'b.jpg', category_id: '2' },
    { stream_id: 3, name: 'Delta', stream_icon: 'd.jpg', category_id: '1' },
];
const SERIES = [
    { series_id: 42, name: 'Serie Boa', cover: 's.jpg', category_id: '1' },
    { series_id: 43, name: 'Serie Terror', cover: 't.jpg', category_id: '2' },
];
const CATEGORIAS = [
    { category_id: '1', category_name: 'Filmes' },
    { category_id: '2', category_name: 'Terror' },
];
const PLAYLIST = 'pl1';

let container: HTMLDivElement;
let root: Root;

function perfil(infantil: boolean) {
    localStorage.setItem('neostream_active_playlist_id', PLAYLIST);
    localStorage.setItem('neostream_profiles', JSON.stringify({
        profiles: [{ id: 'p', name: 'P', avatar: '🙂', isKids: infantil, createdAt: 0 }],
        activeProfileId: 'p',
    }));
    resetStorageJsonCache();
}
const filme = (id: string, nome: string) => ({ id, type: 'movie' as const, title: nome, name: nome, poster: 'x.jpg', cover: 'x.jpg' });
function semear() {
    for (const [id, nome] of [[ALFA, 'Alfa'], [BETA, 'Beta'], [DELTA, 'Delta'], [FORA, 'Sumiu']]) {
        favoritesService.add(filme(id, nome));
        watchLaterService.add(filme(id, nome));
        queueService.add({ id, name: nome, cover: 'x.jpg' });
    }
}
const idsSalvos = {
    favoritos: () => favoritesService.getAll().map(f => f.id),
    verDepois: () => watchLaterService.getAll().map(f => f.id),
    fila: () => queueService.getAll().map(f => f.id),
};

async function montar(tela: React.ReactElement) {
    await act(async () => { root.render(<MemoryRouter>{tela}</MemoryRouter>); });
}
const texto = () => container.textContent ?? '';
const botao = (trecho: string) => {
    const achado = Array.from(container.querySelectorAll('button')).find(b => (b.textContent ?? '').includes(trecho) || (b.getAttribute('title') ?? '') === trecho);
    if (!achado) throw new Error(`sem botão "${trecho}": ${Array.from(container.querySelectorAll('button')).map(b => b.textContent).join('|')}`);
    return achado as HTMLButtonElement;
};
const clicar = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const aviso = () => container.querySelector('.kids-block-toast')?.textContent ?? '';
const ficha = () => container.querySelector('[data-testid="ficha"]')?.textContent ?? null;

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('__APP_VERSION__', '0.0.0-teste');
    localStorage.clear();
    sessionStorage.clear();
    languageService.setLanguage('pt');
    castado.fila = null;
    urlsPedidas.length = 0;
    segurarCatalogo = null;
    for (const k of Object.keys(classificacao)) delete classificacao[k];
    Object.assign(classificacao, { Alfa: 'L', Beta: 'L', Delta: '18' });
    Object.defineProperty(window, 'ipcRenderer', {
        configurable: true, writable: true,
        value: {
            invoke: vi.fn(async (canal: string, arg?: { streamId?: string }) => {
                if (canal === 'streams:get-vod') { if (segurarCatalogo) await segurarCatalogo; return { success: true, data: FILMES }; }
                if (canal === 'streams:get-series') return { success: true, data: SERIES };
                if (canal === 'categories:get-vod' || canal === 'categories:get-series') return { success: true, data: CATEGORIAS };
                if (canal === 'streams:get-vod-url') { urlsPedidas.push(String(arg?.streamId)); return { success: true, url: `http://x/${arg?.streamId}.mp4` }; }
                return { success: false };
            }),
            send: vi.fn(), on: vi.fn(), off: vi.fn(), removeListener: vi.fn(),
        },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
    localStorage.clear();
    resetStorageJsonCache();
});

describe('Favoritos', () => {
    it('infantil: só lista, conta e abre o que o perfil pode ver; limpar não leva o escondido', async () => {
        perfil(true); semear();
        await montar(<Favorites />);
        await esperar(() => texto().includes('Alfa'), 'a lista aparecer');
        expect(texto()).not.toContain('Beta');
        expect(texto()).not.toContain('Sumiu'); // fora do catálogo: não dá para julgar
        expect(texto()).toContain('Delta'); // visível na lista (cat. liberada); só o clique barra
        expect(container.querySelectorAll('.card').length).toBe(2);

        const delta = Array.from(container.querySelectorAll('.card')).find(c => (c.textContent ?? '').includes('Delta'))!;
        await clicar(delta);
        await esperar(() => aviso().includes('Delta'), 'o aviso do Delta');
        expect(ficha()).toBeNull();

        await clicar(container.querySelector('.card')!); // Alfa
        await esperar(() => ficha() === 'Alfa', 'a ficha de Alfa abrir');

        await clicar(botao('Limpar'));
        await clicar(Array.from(container.querySelectorAll('[role="dialog"] button')).pop()!);
        // O Delta saiu da tela no clique (julgado 18); Beta e Sumiu nunca foram vistos.
        expect(idsSalvos.favoritos()).toEqual([BETA, DELTA, FORA]);
    });

    it('enquanto o portão carrega não pisca o escondido nem diz "lista vazia"', async () => {
        perfil(true); semear();
        let soltar = () => undefined as void;
        segurarCatalogo = new Promise<void>(r => { soltar = () => r(); });
        await montar(<Favorites />);
        expect(texto()).not.toContain('Beta');
        expect(container.querySelector('.empty-state .empty-title')).toBeNull();
        expect(container.querySelector('.card')).toBeNull();
        await act(async () => { soltar(); });
        await esperar(() => texto().includes('Alfa'), 'a lista aparecer');
        expect(texto()).not.toContain('Beta');
    });

    it('adulto sem filtro: tudo aparece (até o que não está no catálogo) e o clique abre na hora', async () => {
        perfil(false); semear();
        await montar(<Favorites />);
        expect(container.querySelectorAll('.card').length).toBe(4);
        expect(texto()).toContain('Sumiu');
        await clicar(container.querySelector('.card')!);
        expect(ficha()).toBe('Alfa');
        expect((window.ipcRenderer.invoke as ReturnType<typeof vi.fn>).mock.calls.filter(c => c[0] === 'streams:get-vod').length).toBe(0);
    });
});

describe('Ver depois', () => {
    it('infantil: arrastar move pela posição REAL e não mexe no escondido', async () => {
        perfil(true); semear();
        await montar(<WatchLater />);
        await esperar(() => texto().includes('Alfa'), 'a lista aparecer');
        expect(texto()).not.toContain('Beta');
        const cartoes = Array.from(container.querySelectorAll('.item-card'));
        expect(cartoes.length).toBe(2); // Alfa e Delta
        await act(async () => { cartoes[1].dispatchEvent(new Event('dragstart', { bubbles: true })); });
        await act(async () => { cartoes[0].dispatchEvent(new Event('drop', { bubbles: true })); });
        // Delta (3) foi para antes de Alfa (1); o Beta escondido não saiu do lugar relativo.
        expect(idsSalvos.verDepois()).toEqual([DELTA, ALFA, BETA, FORA]);
    });

    it('infantil: a Trakt só acrescenta o que o perfil pode ver', async () => {
        perfil(true);
        watchLaterService.add(filme(DELTA, 'Delta'));
        await montar(<WatchLater />);
        await esperar(() => texto().includes('Delta'), 'a lista aparecer');
        const importar = Array.from(container.querySelectorAll('button')).find(b => (b.textContent ?? '').toLowerCase().includes('trakt'));
        expect(importar).toBeDefined();
        await clicar(importar!);
        await esperar(() => idsSalvos.verDepois().length > 0, 'a importação');
        expect(idsSalvos.verDepois()).toEqual([DELTA, ALFA]);
    });

    it('infantil: a TV só recebe o que a tela abriria', async () => {
        perfil(true); semear();
        await montar(<WatchLater />);
        await esperar(() => texto().includes('Alfa'), 'a lista aparecer');
        await clicar(botao('📡'));
        await esperar(() => castado.fila !== null, 'a fila ir para a TV');
        // Beta (categoria bloqueada) e Sumiu nem aparecem; Delta (18) é barrado pela checagem do clique.
        expect(castado.fila!.map(i => i.title)).toEqual(['Alfa']);
        expect(urlsPedidas).toEqual([ALFA]);
    });

    it('adulto sem filtro: a TV recebe todos, sem checagem', async () => {
        perfil(false); semear();
        await montar(<WatchLater />);
        await clicar(botao('📡'));
        await esperar(() => castado.fila !== null, 'a fila ir para a TV');
        expect(castado.fila!.map(i => i.title)).toEqual(['Alfa', 'Beta', 'Delta', 'Sumiu']);
    });
});

describe('Fila', () => {
    it('infantil: só mostra o que pode ver; mover pula o escondido e remover não o leva', async () => {
        perfil(true); semear();
        await montar(<MyList />);
        await clicar(botao('🎞️'));
        await esperar(() => texto().includes('Alfa') && container.querySelector('button[title="↑"]') !== null, 'a fila aparecer');
        expect(texto()).not.toContain('Beta');
        const nomes = () => Array.from(container.querySelectorAll('span')).map(s => s.textContent).filter(n => ['Alfa', 'Delta'].includes(n ?? ''));
        expect(nomes()).toEqual(['Alfa', 'Delta']);
        await clicar(container.querySelectorAll('button[title="↑"]')[1]); // Delta sobe
        expect(nomes()).toEqual(['Delta', 'Alfa']);
        expect(idsSalvos.fila()).toContain(BETA);
        await clicar(container.querySelectorAll('button[title="✕"]')[0]); // remove Delta
        expect(idsSalvos.fila()).toContain(BETA);
        expect(idsSalvos.fila()).not.toContain(DELTA);
    });

    it('adulto sem filtro: a fila inteira, na hora', async () => {
        perfil(false); semear();
        await montar(<MyList />);
        await clicar(botao('🎞️'));
        expect(container.querySelectorAll('button[title="✕"]').length).toBe(4);
    });
});

describe('Histórico', () => {
    function semearHistorico() {
        const H = 3600_000, agora = Date.now();
        localStorage.setItem(`movie_watch_progress_p__pl_${PLAYLIST}`, JSON.stringify([
            { movieId: '1', movieName: 'Alfa', profileId: 'p', currentTime: 60, duration: 600, progress: 10, watchedAt: agora - H, completed: false },
            { movieId: '2', movieName: 'Beta', profileId: 'p', currentTime: 60, duration: 600, progress: 10, watchedAt: agora - 2 * H, completed: false },
        ]));
        localStorage.setItem(`series_watch_progress_p__pl_${PLAYLIST}`, JSON.stringify([
            { seriesId: '42', seasonNumber: 1, episodeNumber: 1, profileId: 'p', watchedAt: agora - 3 * H, completed: true },
            { seriesId: '43', seasonNumber: 1, episodeNumber: 1, profileId: 'p', watchedAt: agora - 4 * H, completed: true },
        ]));
        resetStorageJsonCache();
    }
    const titulos = () => Array.from(container.querySelectorAll('.history-row-title')).map(l => (l.textContent ?? '').trim());

    it('infantil: só as linhas do que passa no portão; limpar tudo não apaga o escondido', async () => {
        perfil(true); semearHistorico();
        await montar(<History />);
        await esperar(() => titulos().length > 0, 'as linhas aparecerem');
        expect(titulos().filter(t => t.includes('Alfa') || t.includes('Serie Boa')).length).toBe(2);
        expect(titulos().some(t => t.includes('Beta') || t.includes('Terror'))).toBe(false);
        expect(titulos().length).toBe(2);

        await clicar(botao('Limpar Tudo'));
        await clicar(Array.from(container.querySelectorAll('[role="dialog"] button')).pop()!);
        const filmes = JSON.parse(localStorage.getItem(`movie_watch_progress_p__pl_${PLAYLIST}`) ?? '[]') as { movieId: string }[];
        const eps = JSON.parse(localStorage.getItem(`series_watch_progress_p__pl_${PLAYLIST}`) ?? '[]') as { seriesId: string }[];
        expect(filmes.map(f => f.movieId)).toEqual(['2']);
        expect(eps.map(e => e.seriesId)).toEqual(['43']);
    });

    it('adulto sem filtro: tudo, na primeira pintura', async () => {
        perfil(false); semearHistorico();
        await montar(<History />);
        expect(titulos().length).toBe(4);
    });
});
