import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { esperar } from '../test/esperar';

/**
 * 🔒 O menu de versões do player aberto pela HOME.
 *
 * Mesmo defeito da tela de Filmes (versaoEscondidaNaoVazaNoSeletor.test.tsx):
 * o player recebia o catálogo cru, então a versão de uma categoria bloqueada
 * aparecia no menu e tocava, e a troca não passava pela checagem do card.
 *
 * A Home é montada de verdade, com o portão real (useHomeContentGate). Dublês:
 * componentes pesados, IndexedDB, IPC e o player, que só anota as props.
 */

interface Filme { stream_id: number; name: string }
interface PropsDoPlayer {
    movie: { id: string; name: string };
    allMovies?: Filme[];
    resumeTime?: number | null;
    onSwitchVersion?: (filme: Filme, tempo: number) => void;
    onClose: () => void;
}
const player: { props: PropsDoPlayer | null } = { props: null };

vi.mock('../components/ContentDetailModal', () => ({ ContentDetailModal: () => null }));
vi.mock('../components/AsyncVideoPlayer', () => ({
    default: (props: PropsDoPlayer) => {
        player.props = props;
        return <div data-testid="player">{props.movie.name}</div>;
    },
}));
vi.mock('../components/NextEpisodes', () => ({ NextEpisodes: () => null }));
vi.mock('../components/ResumeModal', () => ({ ResumeModal: () => null }));
vi.mock('../components/ContinueFramePreview', () => ({ ContinueFramePreview: () => null }));
vi.mock('../services/recommendationService', () => ({ getHomeRecommendations: vi.fn(async () => []) }));
vi.mock('../services/traktBackfillService', () => ({ runTraktBackfill: vi.fn() }));
vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>();
    return { ...real, searchMovieByName: vi.fn(async () => null), searchSeriesByName: vi.fn(async () => null) };
});
/** nome → classificação que o cache devolve no clique. */
const classificacao: Record<string, string> = {};
let segurar: Promise<void> | null = null;
vi.mock('../services/indexedDBCache', () => ({
    indexedDBCache: {
        getHiddenItems: vi.fn(async () => [] as string[]),
        isItemHidden: vi.fn(async () => false),
        isItemLiberado: vi.fn(async () => false),
        getCachedMovie: vi.fn(async (name: string) => {
            if (segurar) await segurar;
            return name in classificacao ? { name, certification: classificacao[name], genres: [], cachedAt: 1 } : null;
        }),
        getCachedSeries: vi.fn(async () => null),
        setCacheMovie: vi.fn(async () => undefined),
        setCacheSeries: vi.fn(async () => undefined),
        hideItem: vi.fn(async () => undefined),
        getAllCachedMovies: vi.fn(async () => new Map()),
        getAllCachedSeries: vi.fn(async () => new Map()),
    },
}));

import { Home } from './Home';
import { languageService } from '../services/languageService';

const ALFA = 1, ALFA_4K = 2, ALFA_LEG = 3;
const FILMES = [
    { stream_id: ALFA, name: 'Alfa', stream_icon: 'a.jpg', category_id: '1' },
    { stream_id: ALFA_4K, name: 'Alfa 4K', stream_icon: 'a.jpg', category_id: '2' },
    { stream_id: ALFA_LEG, name: 'Alfa [L]', stream_icon: 'a.jpg', category_id: '1' },
];
const CATEGORIAS = [
    { category_id: '1', category_name: 'Filmes' },
    { category_id: '2', category_name: 'Terror 4K' },
];

let container: HTMLDivElement;
let root: Root;
const tocando = () => container.querySelector('[data-testid="player"]')?.textContent ?? null;
const noPlayer = () => (player.props?.allMovies ?? []).map(f => f.stream_id);

async function montarTocando(infantil: boolean) {
    localStorage.setItem('neostream_profiles', JSON.stringify({
        profiles: [{ id: 'p', name: 'P', avatar: '🙂', isKids: infantil, createdAt: 0 }],
        activeProfileId: 'p',
    }));
    await act(async () => { root.render(<MemoryRouter><Home /></MemoryRouter>); });
    await esperar(() => container.querySelector('img[alt="Alfa"]') !== null, 'o catálogo chegar na Home');
    await act(async () => {
        window.dispatchEvent(new CustomEvent('miniPlayerExpand', {
            detail: { contentId: String(ALFA), contentType: 'movie', currentTime: 5 },
        }));
    });
    await esperar(() => tocando() === 'Alfa', 'o player abrir');
}
const trocar = (id: number) => act(async () => {
    player.props!.onSwitchVersion!(FILMES.find(f => f.stream_id === id)!, 42);
});

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('__APP_VERSION__', '0.0.0-teste');
    localStorage.clear();
    sessionStorage.clear();
    languageService.setLanguage('pt');
    localStorage.setItem('neostream_resume_on_open', '0');
    Object.defineProperty(window, 'ipcRenderer', {
        configurable: true, writable: true,
        value: {
            invoke: vi.fn(async (canal: string) => {
                if (canal === 'content:get-counts') return { success: true, counts: { live: 0, vod: 3, series: 0 } };
                if (canal === 'streams:get-vod') return { success: true, data: FILMES };
                if (canal === 'streams:get-series') return { success: true, data: [] };
                if (canal.startsWith('categories:get-')) return { success: true, data: CATEGORIAS };
                return { success: false };
            }),
            send: vi.fn(), on: vi.fn(), off: vi.fn(), removeListener: vi.fn(),
        },
    });
    player.props = null;
    segurar = null;
    for (const nome of Object.keys(classificacao)) delete classificacao[nome];
    Object.assign(classificacao, { 'Alfa': 'L', 'Alfa [L]': 'L', 'Alfa 4K': 'L' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe('Home: versões no player', () => {
    it('infantil: a versão da categoria bloqueada não chega ao menu', async () => {
        await montarTocando(true);
        await esperar(() => noPlayer().length === 2, 'o portão filtrar');
        expect(noPlayer()).toEqual([ALFA, ALFA_LEG]);
    });

    it('infantil: versão imprópria não toca, avisa e sai do menu', async () => {
        classificacao['Alfa [L]'] = '18';
        await montarTocando(true);
        await trocar(ALFA_LEG);
        await esperar(() => (container.querySelector('.kids-block-toast')?.textContent ?? '').includes('Alfa [L]'), 'o aviso aparecer');
        expect(tocando()).toBe('Alfa');
        expect(noPlayer()).toEqual([ALFA]);
    });

    it('infantil: versão liberada troca e mantém o tempo', async () => {
        await montarTocando(true);
        await trocar(ALFA_LEG);
        await esperar(() => tocando() === 'Alfa [L]', 'o player trocar');
        expect(player.props!.resumeTime).toBe(42);
    });

    it('fechar o player durante a checagem não o reabre', async () => {
        await montarTocando(true);
        let soltar = () => undefined as void;
        segurar = new Promise<void>(r => { soltar = () => r(); });
        await trocar(ALFA_LEG);
        await act(async () => { player.props!.onClose(); });
        await act(async () => { soltar(); await new Promise(r => setTimeout(r, 0)); });
        expect(tocando()).toBeNull();
    });

    it('adulto sem filtro: todas as versões, e a troca é na hora', async () => {
        await montarTocando(false);
        expect(noPlayer()).toEqual([ALFA, ALFA_4K, ALFA_LEG]);
        await trocar(ALFA_4K);
        expect(tocando()).toBe('Alfa 4K');
        expect(player.props!.resumeTime).toBe(42);
    });
});
