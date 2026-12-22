import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { esperar } from '../test/esperar';
import { resetStorageJsonCache } from '../services/storageJsonCache';

/**
 * 🔒 A busca global (Ctrl+K) usava uma regra REDUZIDA: só o nome da categoria.
 * Título escondido do perfil infantil, classificação vetada em cache (parental)
 * e a marca 👶 por canal não valiam ali, e o resultado levava ao título que as
 * telas escondem. Agora vale o MESMO portão das grades e da TV ao vivo.
 *
 * A busca é montada DE VERDADE (react-dom/client + act); dublês: o IPC do
 * catálogo, o IndexedDB das classificações/ocultos e o `navigate`.
 */

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

import { GlobalSearch, GLOBAL_SEARCH_OPEN_EVENT } from './GlobalSearch';
import { indexedDBCache } from '../services/indexedDBCache';
import { parentalService } from '../services/parentalService';

const CATEGORIAS_VOD = [
    { category_id: '1', category_name: 'Filmes' },
    { category_id: '2', category_name: 'Terror 4K' },
];
const CATEGORIAS_LIVE = [
    { category_id: 'L1', category_name: 'Canais Infantil' },
    { category_id: 'L2', category_name: 'Variedades' },
];
const FILMES = [
    { stream_id: 1, name: 'Teste Alegre', category_id: '1' },
    { stream_id: 2, name: 'Teste Escondido', category_id: '1' }, // oculto do perfil infantil
    { stream_id: 3, name: 'Teste Terror', category_id: '2' },     // categoria adulta
    { stream_id: 4, name: 'Teste Vetado', category_id: '1' },     // classificação 18 em cache
];
const SERIES = [{ series_id: 9, name: 'Teste Serie', category_id: '1' }];
const CANAIS = [
    { stream_id: 10, name: 'Teste Canal Marcado', category_id: 'L1', epg_channel_id: 'c10' },
    { stream_id: 12, name: 'Teste Canal Sem Marca', category_id: 'L1', epg_channel_id: 'c12' },
    { stream_id: 11, name: 'Teste Canal Geral', category_id: 'L2', epg_channel_id: 'c11' },
];

let container: HTMLDivElement;
let root: Root;
let liveCats: () => Promise<unknown>;
let invoke: ReturnType<typeof vi.fn>;

function semear(opcoes: { infantil: boolean }) {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('neostream_active_playlist_id', 'pl1');
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{
            id: 'p1', name: 'Perfil', avatar: '🙂', isKids: opcoes.infantil, createdAt: 1,
            allowedChannelIds: opcoes.infantil ? ['10'] : undefined,
        }],
    }));
    resetStorageJsonCache();
}

const nomes = () => Array.from(container.querySelectorAll('button.gsearch-item .gsearch-item-name')).map(e => e.textContent);
const status = () => container.querySelector('.gsearch-status');

async function abrirEDigitar(texto: string) {
    await act(async () => { window.dispatchEvent(new Event(GLOBAL_SEARCH_OPEN_EVENT)); });
    await esperar(() => container.querySelector('.gsearch-input') !== null, 'overlay aberto');
    const input = container.querySelector<HTMLInputElement>('.gsearch-input')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
        setter?.call(input, texto);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // O cache de sessão da busca é de módulo: cada caso começa do zero.
    window.dispatchEvent(new Event('neostream-catalog-refresh'));
    liveCats = async () => ({ success: true, data: CATEGORIAS_LIVE });
    invoke = vi.fn((canal: string) => {
        if (canal === 'streams:get-vod') return Promise.resolve({ success: true, data: FILMES });
        if (canal === 'streams:get-series') return Promise.resolve({ success: true, data: SERIES });
        if (canal === 'streams:get-live') return Promise.resolve({ success: true, data: CANAIS });
        if (canal === 'categories:get-vod') return Promise.resolve({ success: true, data: CATEGORIAS_VOD });
        if (canal === 'categories:get-series') return Promise.resolve({ success: true, data: CATEGORIAS_VOD });
        if (canal === 'categories:get-live') return liveCats();
        if (canal === 'epg:provider-search') {
            const agora = Date.now();
            const programa = (channel_id: string, title: string) => ({
                title, channel_id, start: new Date(agora - 1000).toISOString(), end: new Date(agora + 3600000).toISOString(),
            });
            return Promise.resolve({ success: true, programs: [programa('c10', 'Teste Programa Liberado'), programa('c12', 'Teste Programa Barrado')] });
        }
        return Promise.resolve({ success: false });
    });
    Object.defineProperty(window, 'ipcRenderer', {
        configurable: true, writable: true,
        value: { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn() },
    });
    vi.spyOn(indexedDBCache, 'getHiddenItems').mockImplementation(async () => ['teste escondido']);
    vi.spyOn(indexedDBCache, 'getAllCachedMovies').mockImplementation(async () => new Map([['teste vetado', '18']]));
    vi.spyOn(indexedDBCache, 'getAllCachedSeries').mockImplementation(async () => new Map());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<GlobalSearch />); });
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
    beforeEach(() => semear({ infantil: true }));

    it('só aparece o que o portão libera: oculto, categoria adulta, classificação, canal sem marca e fora da whitelist somem', async () => {
        await abrirEDigitar('Teste');
        await esperar(() => nomes().length > 0, 'resultados aparecerem');
        // 'Teste Vetado' (18 em cache) só é barrado pelo parental; no infantil o
        // que vale é o oculto, a categoria e a marca por canal. O programa do
        // EPG vem na mesma lista porque o termo também casa com o título dele.
        expect(nomes().sort()).toEqual(
            ['Teste Alegre', 'Teste Canal Marcado', 'Teste Programa Liberado', 'Teste Serie', 'Teste Vetado'].sort()
        );
    });

    it('programas do EPG: só os de canal liberado', async () => {
        await abrirEDigitar('Teste Programa');
        await esperar(() => container.textContent!.includes('Teste Programa Liberado'), 'programa liberado aparecer');
        expect(container.textContent).not.toContain('Teste Programa Barrado');
    });

    it('enquanto o portão carrega não mostra resultado nem "nenhum resultado"; liberado, mostra', async () => {
        // A busca e o portão pedem as categorias ao vivo cada um uma vez: segura as duas.
        const soltar: Array<(v: unknown) => void> = [];
        liveCats = () => new Promise(resolve => { soltar.push(resolve); });
        await abrirEDigitar('Teste');
        // O cache da sessão espera as categorias ao vivo também: nada aparece e nada é dito.
        await act(async () => { await new Promise(r => setTimeout(r, 50)); });
        expect(nomes()).toEqual([]);
        expect(container.textContent).not.toContain('Nenhum resultado');
        await act(async () => { soltar.forEach(liberar => liberar({ success: true, data: CATEGORIAS_LIVE })); });
        await esperar(() => nomes().length > 0, 'resultados aparecerem');
        expect(nomes()).toContain('Teste Alegre');
    });

    it('sem as categorias dos canais, só os canais somem', async () => {
        liveCats = async () => ({ success: false });
        await abrirEDigitar('Teste');
        await esperar(() => nomes().length > 0, 'os filmes aparecerem');
        expect(nomes()).toContain('Teste Alegre');
        expect(nomes().filter(n => n!.includes('Canal'))).toEqual([]);
    });

    it('se nenhum portão carrega, fecha e AVISA (o painel não fica em branco)', async () => {
        const antes = invoke.getMockImplementation() as (canal: string) => unknown;
        invoke.mockImplementation((canal: string) => (canal.startsWith('categories:') ? Promise.resolve({ success: false }) : antes(canal)));
        await abrirEDigitar('Teste');
        await esperar(() => (status()?.textContent ?? '').includes('⚠️'), 'o aviso de erro aparecer');
        expect(nomes()).toEqual([]);
        expect(container.textContent).not.toContain('Nenhum resultado');
    });

    it('categoria em NÚMERO no provedor: a adulta continua fora', async () => {
        const antes = invoke.getMockImplementation() as (canal: string) => unknown;
        const emNumero = (lista: { category_id: string }[]) => lista.map(i => ({ ...i, category_id: Number(i.category_id) }));
        invoke.mockImplementation((canal: string) => (canal === 'streams:get-vod'
            ? Promise.resolve({ success: true, data: emNumero(FILMES as { category_id: string }[]) })
            : antes(canal)));
        await abrirEDigitar('Teste');
        await esperar(() => nomes().length > 0, 'resultados aparecerem');
        expect(nomes()).toContain('Teste Alegre');
        expect(nomes()).not.toContain('Teste Terror');
    });
});

describe('parental (perfil comum)', () => {
    it('classificação vetada em cache tira o filme da busca', async () => {
        semear({ infantil: false });
        parentalService.setConfig({ enabled: true, blockAdultCategories: true, maxRating: '12' });
        await abrirEDigitar('Teste');
        await esperar(() => nomes().length > 0, 'resultados aparecerem');
        const achados = nomes();
        expect(achados).toContain('Teste Alegre');
        expect(achados).not.toContain('Teste Vetado');
        expect(achados).not.toContain('Teste Terror');
    });
});

describe('sem filtro nenhum', () => {
    beforeEach(() => semear({ infantil: false }));

    it('tudo aparece e o portão nem é consultado (nenhum IndexedDB lido, nenhuma categoria a mais)', async () => {
        await abrirEDigitar('Teste');
        await esperar(() => nomes().length >= 8, 'resultados aparecerem');
        expect(nomes()).toContain('Teste Terror');
        expect(nomes()).toContain('Teste Escondido');
        expect(nomes()).toContain('Teste Canal Geral');
        expect(indexedDBCache.getHiddenItems).not.toHaveBeenCalled();
        expect(indexedDBCache.getAllCachedMovies).not.toHaveBeenCalled();
        // Só a carga única do cache de sessão da própria busca.
        expect(invoke.mock.calls.filter(([c]) => c === 'categories:get-live')).toHaveLength(1);
        expect(invoke.mock.calls.filter(([c]) => c === 'categories:get-vod')).toHaveLength(1);
    });
});
