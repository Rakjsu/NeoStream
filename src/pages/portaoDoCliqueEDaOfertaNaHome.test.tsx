import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { esperar } from '../test/esperar';

/**
 * 🔒 Início: o clique no pôster e o "Retomar ao abrir" passam pelo MESMO portão
 * das grades.
 *
 * - Clique: no infantil o título sem classificação abria e a consulta que
 *   falhava abria; no parental o título recém-classificado acima do limite
 *   abria. Agora vale a `checarClique` (falha FECHA).
 * - Oferta de retomada: era o item mais recente da lista CRUA — nome e capa de
 *   título barrado na tela do perfil — e tocar não passava por checagem nenhuma.
 *
 * A Home é montada de verdade, com o portão real (useHomeContentGate). Dublês:
 * componentes pesados, IndexedDB em memória, IPC e a TMDB.
 */
const abertos: string[] = [];
const player: { nome: string | null } = { nome: null };

vi.mock('../components/ContentDetailModal', () => ({
    ContentDetailModal: (props: { contentData: { name: string } }) => {
        abertos.push(props.contentData.name);
        return null;
    },
}));
vi.mock('../components/AsyncVideoPlayer', () => ({
    default: (props: { movie: { name: string } }) => {
        player.nome = props.movie.name;
        return <div data-testid="player">{props.movie.name}</div>;
    },
}));
vi.mock('../components/NextEpisodes', () => ({ NextEpisodes: () => null }));
vi.mock('../components/ResumeModal', () => ({ ResumeModal: () => null }));
vi.mock('../components/ContinueFramePreview', () => ({ ContinueFramePreview: () => null }));
vi.mock('../services/recommendationService', () => ({ getHomeRecommendations: vi.fn(async () => []) }));
vi.mock('../services/traktBackfillService', () => ({ runTraktBackfill: vi.fn() }));

const classificacaoEmCache: Record<string, string> = {};
vi.mock('../services/indexedDBCache', () => ({
    indexedDBCache: {
        getHiddenItems: vi.fn(async () => [] as string[]),
        isItemHidden: vi.fn(async () => false),
        isItemLiberado: vi.fn(async () => false),
        getCachedMovie: vi.fn(async (name: string) =>
            name in classificacaoEmCache ? { name, certification: classificacaoEmCache[name], genres: [], cachedAt: 1 } : null),
        getCachedSeries: vi.fn(async () => null),
        setCacheMovie: vi.fn(async () => undefined),
        setCacheSeries: vi.fn(async () => undefined),
        hideItem: vi.fn(async () => undefined),
        getAllCachedMovies: vi.fn(async () => new Map()),
        getAllCachedSeries: vi.fn(async () => new Map()),
    },
}));
vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>();
    return { ...real, searchMovieByName: vi.fn(async () => null), searchSeriesByName: vi.fn(async () => null) };
});

import { Home } from './Home';
import { languageService } from '../services/languageService';
import { parentalService } from '../services/parentalService';
import { movieProgressService } from '../services/movieProgressService';
import { searchMovieByName } from '../services/tmdb';

const LIVRE = { stream_id: 1, name: 'Filme Livre', stream_icon: 'a.jpg', category_id: '1' };
const ADULTO = { stream_id: 2, name: 'Filme Adulto', stream_icon: 'b.jpg', category_id: '2' };
const CATEGORIAS = [
    { category_id: '1', category_name: 'Filmes' },
    { category_id: '2', category_name: 'Adultos XXX' },
];

let container: HTMLDivElement;
let root: Root;
let invoke: ReturnType<typeof vi.fn>;

const card = (nome: string) => (Array.from(container.querySelectorAll('img'))
    .find(i => i.getAttribute('alt') === nome)?.closest('div[style*="cursor: pointer"]') as HTMLElement | null | undefined) ?? null;
const toast = () => container.querySelector('.kids-block-toast')?.textContent ?? '';
const tocando = () => container.querySelector('[data-testid="player"]')?.textContent ?? null;

function perfil(kids: boolean) {
    localStorage.setItem('neostream_profiles', JSON.stringify({
        profiles: [{ id: 'p', name: 'P', avatar: '🙂', isKids: kids, createdAt: 0 }],
        activeProfileId: 'p',
    }));
}
async function montar(esperaPor: string) {
    await act(async () => { root.render(<MemoryRouter><Home /></MemoryRouter>); });
    await esperar(() => card(esperaPor) !== null, 'o card de ' + esperaPor);
}
const clicar = (nome: string) => act(async () => {
    card(nome)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('__APP_VERSION__', '0.0.0-teste');
    localStorage.clear();
    sessionStorage.clear();
    languageService.setLanguage('pt');
    localStorage.setItem('neostream_resume_on_open', '0');
    abertos.length = 0;
    player.nome = null;
    for (const k of Object.keys(classificacaoEmCache)) delete classificacaoEmCache[k];
    parentalService.setConfig({ enabled: false, blockAdultCategories: true, maxRating: '12' });
    invoke = vi.fn(async (canal: string) => {
        if (canal === 'content:get-counts') return { success: true, counts: { live: 0, vod: 2, series: 0 } };
        if (canal === 'streams:get-vod') return { success: true, data: [LIVRE, ADULTO] };
        if (canal === 'streams:get-series') return { success: true, data: [] };
        if (canal.startsWith('categories:get-')) return { success: true, data: CATEGORIAS };
        return { success: false };
    });
    Object.defineProperty(window, 'ipcRenderer', {
        configurable: true, writable: true,
        value: { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn(), removeListener: vi.fn() },
    });
    vi.mocked(searchMovieByName).mockReset().mockResolvedValue(null);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => {
        window.dispatchEvent(new Event('neostream-catalog-refresh'));
        root.unmount();
    });
    container.remove();
    parentalService.setConfig({ enabled: false, blockAdultCategories: true });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
});

describe('clique no pôster da Home', () => {
    it('infantil: título SEM classificação não abre e avisa', async () => {
        perfil(true);
        await montar('Filme Livre');
        await clicar('Filme Livre');
        await esperar(() => toast().includes('Filme Livre'), 'o aviso de bloqueio');
        expect(abertos).toEqual([]);
    });

    it('infantil: consulta que FALHA não abre (falha fecha)', async () => {
        perfil(true);
        vi.mocked(searchMovieByName).mockRejectedValue(new Error('TMDB fora'));
        await montar('Filme Livre');
        await clicar('Filme Livre');
        await esperar(() => toast().includes('Filme Livre'), 'o aviso de bloqueio');
        expect(abertos).toEqual([]);
    });

    it('infantil: título livre em cache abre', async () => {
        perfil(true);
        classificacaoEmCache['Filme Livre'] = 'L';
        await montar('Filme Livre');
        await clicar('Filme Livre');
        await esperar(() => abertos.includes('Filme Livre'), 'a ficha abrir');
    });

    it('parental: título recém-classificado ACIMA do limite não abre e usa o aviso de classificação', async () => {
        perfil(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true, maxRating: '12' });
        vi.mocked(searchMovieByName).mockResolvedValue({ certification: '18', genres: [] } as never);
        await montar('Filme Livre');
        await clicar('Filme Livre');
        await esperar(() => toast().includes('Filme Livre'), 'o aviso de bloqueio');
        expect(toast()).toContain('18');
        expect(abertos).toEqual([]);
    });

    it('sem filtro nada muda: abre NA HORA (TMDB pendente), sem consultar categorias', async () => {
        perfil(false);
        vi.mocked(searchMovieByName).mockReturnValue(new Promise(() => undefined));
        await montar('Filme Livre');
        await clicar('Filme Livre');
        expect(abertos).toEqual(['Filme Livre']);
        expect(invoke.mock.calls.some(c => String(c[0]).startsWith('categories:'))).toBe(false);
    });
});

describe('Retomar ao abrir', () => {
    function andamento() {
        // O adulto é o mais RECENTE: antes era ele a oferta.
        vi.spyOn(movieProgressService, 'getMoviesInProgress').mockReturnValue(['2', '1']);
        vi.spyOn(movieProgressService, 'getMoviePositionById').mockImplementation(id => ({
            currentTime: 600, duration: 6000, progress: 10, watchedAt: id === '2' ? 2_000 : 1_000,
        }) as ReturnType<typeof movieProgressService.getMoviePositionById>);
        localStorage.setItem('neostream_resume_on_open', '1');
    }
    const oferta = () => botaoTocar()?.parentElement?.textContent ?? '';
    const botaoTocar = () => Array.from(container.querySelectorAll('button')).find(b => (b.textContent ?? '').includes('▶')) ?? null;

    it('parental: oferece o mais recente QUE PASSA, nunca o barrado', async () => {
        perfil(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true, maxRating: '12' });
        andamento();
        await montar('Filme Livre');
        await esperar(() => botaoTocar() !== null, 'a oferta aparecer');
        expect(oferta()).toContain('Filme Livre');
        expect(container.textContent).not.toContain('Filme Adulto');
    });

    it('tocar a oferta passa pela checagem do clique (classificação acima do limite não toca)', async () => {
        perfil(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true, maxRating: '12' });
        classificacaoEmCache['Filme Livre'] = '18';
        andamento();
        await montar('Filme Livre');
        await esperar(() => botaoTocar() !== null, 'a oferta aparecer');
        await act(async () => { botaoTocar()!.click(); });
        await esperar(() => toast().includes('Filme Livre'), 'o aviso de bloqueio');
        expect(tocando()).toBeNull();
    });

    it('sem filtro nada muda: a oferta é o mais recente e toca na hora', async () => {
        perfil(false);
        andamento();
        await montar('Filme Livre');
        await esperar(() => botaoTocar() !== null, 'a oferta aparecer');
        expect(oferta()).toContain('Filme Adulto');
        await act(async () => { botaoTocar()!.click(); });
        expect(tocando()).toBe('Filme Adulto');
        expect(invoke.mock.calls.some(c => String(c[0]).startsWith('categories:'))).toBe(false);
        await act(async () => { await new Promise(r => setTimeout(r, 0)); });
        expect(searchMovieByName).not.toHaveBeenCalled(); // retomar não aquece classificação
    });
});
