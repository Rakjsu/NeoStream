import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { resetStorageJsonCache } from '../services/storageJsonCache';

/**
 * 🔒 O controle web (celular) respeita o filtro infantil/parental em TODO
 * caminho que abre ou toca algo: castMovie, castMovieQueue (por item),
 * castEpisode (pela série), partyAdd, busca de canais e gravar canal. Falha
 * fecha: sem as categorias, listas vazias e pedidos recusados. No perfil
 * infantil a lista de gravações vai vazia e o celular não mexe em arquivo.
 *
 * O WebRemoteBridge é montado de verdade; os comandos chegam como o
 * webRemoteServer os repassa. Dublês: o IPC e a busca da TMDB (a
 * classificação de cada título).
 */

vi.mock('../services/tmdbKey', () => ({ espelharChaveTmdbNoMain: vi.fn(), getTmdbApiKey: () => 'chave-de-teste' }));
const classificacoes: Record<string, string | null> = {};
const buscaNaTmdb = vi.fn(async (nome: string) => ({
    certification: classificacoes[nome] ?? null, genres: [],
}));
vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>();
    return { ...real, searchMovieByName: (n: string) => buscaNaTmdb(n), searchSeriesByName: (n: string) => buscaNaTmdb(n) };
});

import { WebRemoteBridge } from './WebRemoteBridge';
import { parentalService } from '../services/parentalService';
import { queueService } from '../services/queueService';
import { indexedDBCache } from '../services/indexedDBCache';

const FILMES = [
    { stream_id: 1, name: 'Filme Livre', stream_icon: '', category_id: '1', container_extension: 'mp4' },
    { stream_id: 2, name: 'Filme Livre Dois', stream_icon: '', category_id: '1', container_extension: 'mp4' },
    { stream_id: 3, name: 'Filme Pesado', stream_icon: '', category_id: '1', container_extension: 'mp4' },
];
const SERIES = [
    { series_id: 7, name: 'Serie Livre', cover: '', category_id: '1' },
    { series_id: 8, name: 'Serie Pesada', cover: '', category_id: '1' },
];
const CANAIS = [
    { stream_id: 11, name: 'Toon Um', stream_icon: '', category_id: '5' },
    { stream_id: 12, name: 'Toon Dois', stream_icon: '', category_id: '5' },
    { stream_id: 13, name: 'Noticias', stream_icon: '', category_id: '6' },
];
const CATEGORIAS_VOD = [{ category_id: '1', category_name: 'Acao' }];
const CATEGORIAS_LIVE = [
    { category_id: '5', category_name: 'Infantis' },
    { category_id: '6', category_name: 'Noticias' },
];

type Handler = (e: unknown, action: string, arg?: unknown, target?: unknown) => void;
let container: HTMLDivElement;
let root: Root | null;
let send: ReturnType<typeof vi.fn>;
let invoke: ReturnType<typeof vi.fn>;
let ouvinte: Handler;
let respostas: Record<string, (arg?: unknown) => unknown>;

const chamadasDe = (canal: string) => invoke.mock.calls.filter(c => c[0] === canal);
const enviosDe = <T,>(canal: string) => send.mock.calls.filter(c => c[0] === canal).map(c => c[1] as T);
const doCelular = (action: string, arg?: unknown, target?: unknown) => { act(() => { ouvinte(null, action, arg, target); }); };

function semear(infantil: boolean, marcados: string[] = []) {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{
            id: 'p1', name: 'Perfil', avatar: '🙂', isKids: infantil, createdAt: 1,
            ...(marcados.length > 0 ? { allowedChannelIds: marcados } : {}),
        }],
    }));
    resetStorageJsonCache();
}

async function montar() {
    container = document.createElement('div');
    document.body.appendChild(container);
    const novo = createRoot(container);
    root = novo;
    act(() => { novo.render(<WebRemoteBridge />); });
}

/** Pede o catálogo para o celular ter os ids em mãos (como na vida real). */
async function carregarFilmes() {
    const antes = enviosDe('web-remote:catalog').length;
    doCelular('requestCatalog', '');
    await vi.waitFor(() => expect(enviosDe('web-remote:catalog').length).toBe(antes + 1));
}
const resultadosDeCast = () => enviosDe<{ status: string }>('web-remote:cast-result');
const aguardarCast = async (n: number) => { await vi.waitFor(() => expect(resultadosDeCast().length).toBe(n)); };
const DISPOSITIVO = { deviceId: 'tv', deviceType: 'dlna' as const };

beforeEach(async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await indexedDBCache.clearAll();
    for (const k of Object.keys(classificacoes)) delete classificacoes[k];
    Object.assign(classificacoes, {
        'Filme Livre': 'G', 'Filme Livre Dois': 'G', 'Filme Pesado': 'R', 'Serie Livre': 'G', 'Serie Pesada': 'R',
    });
    buscaNaTmdb.mockClear();
    parentalService.setConfig({ enabled: false, blockAdultCategories: true });
    parentalService.lockSession();
    queueService.getAll().forEach(i => queueService.remove(i.id));

    respostas = {
        'streams:get-vod': () => ({ success: true, data: FILMES }),
        'streams:get-series': () => ({ success: true, data: SERIES }),
        'streams:get-live': () => ({ success: true, data: CANAIS }),
        'categories:get-vod': () => ({ success: true, data: CATEGORIAS_VOD }),
        'categories:get-series': () => ({ success: true, data: [] }),
        'categories:get-live': () => ({ success: true, data: CATEGORIAS_LIVE }),
        'streams:get-vod-url': (a) => ({ success: true, url: `http://x/vod/${(a as { streamId: number }).streamId}` }),
        'streams:get-series-url': () => ({ success: true, url: 'http://x/ep' }),
        'streams:get-live-url': () => ({ success: true, url: 'http://x/live' }),
        'series:get-info': () => ({ success: true, info: { episodes: { '1': [{ id: 900, episode_num: 1, title: 'Ep', container_extension: 'mp4' }] } } }),
        'dlna:cast': () => ({ success: true }),
        'cast:play-queue': () => ({ success: true }),
        'cast:play': () => ({ success: true }),
        'dvr:start': () => ({ success: true, id: 'r1' }),
        'dvr:active': () => ({ success: true, recordings: [{ id: 'a', channelName: 'Toon Um', seconds: 3 }] }),
        'dvr:list-files': () => ({ success: true, files: [{ name: 'a.ts', path: 'C:/g/a.ts', sizeBytes: 1048576, recording: false }] }),
        'dvr:delete-file': () => ({ success: true }),
    };
    send = vi.fn();
    invoke = vi.fn(async (canal: string, arg?: unknown) => (respostas[canal] ? respostas[canal](arg) : null));
    (window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke, send, off: vi.fn(),
        on: vi.fn((canal: string, fn: Handler) => { if (canal === 'media:control') ouvinte = fn; }),
    };
});

afterEach(() => {
    if (root) { const r = root; act(() => { r.unmount(); }); }
    root = null;
    container?.remove();
    parentalService.setConfig({ enabled: false });
    localStorage.clear();
});

describe('controle web: filmes no perfil infantil', () => {
    it('castMovie: o de classificação infantil toca; o pesado é recusado com erro, sem pedir a URL', async () => {
        semear(true);
        await montar();
        await carregarFilmes();
        doCelular('castMovie', '1', DISPOSITIVO);
        await aguardarCast(1);
        expect(resultadosDeCast()[0].status).toBe('ok');
        expect(chamadasDe('streams:get-vod-url')).toHaveLength(1);

        doCelular('castMovie', '3', DISPOSITIVO);
        await aguardarCast(2);
        expect(resultadosDeCast()[1].status).toBe('error');
        expect(chamadasDe('streams:get-vod-url')).toHaveLength(1);
    });

    it('castMovieQueue: o pesado fica de fora da fila, os livres seguem', async () => {
        semear(true);
        await montar();
        await carregarFilmes();
        doCelular('castMovieQueue', ['1', '3', '2'], { deviceId: 'tv', deviceType: 'chromecast' });
        await vi.waitFor(() => expect(chamadasDe('cast:play-queue')).toHaveLength(1));
        const itens = (chamadasDe('cast:play-queue')[0][1] as { items: { title: string }[] }).items;
        expect(itens.map(i => i.title)).toEqual(['Filme Livre', 'Filme Livre Dois']);
    });

    it('partyAdd: o pesado não entra na fila da festa e o celular recebe o erro', async () => {
        semear(true);
        await montar();
        await carregarFilmes();
        doCelular('partyAdd', '3');
        await aguardarCast(1);
        expect(resultadosDeCast()[0].status).toBe('error');
        expect(queueService.getAll()).toHaveLength(0);

        doCelular('partyAdd', '1');
        await vi.waitFor(() => expect(queueService.getAll().map(i => i.id)).toEqual(['1']));
    });

    it('falha FECHADA: sem as categorias com o parental valendo, a lista vem vazia e o cast é recusado', async () => {
        semear(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true });
        respostas['categories:get-vod'] = () => ({ success: false });
        await montar();
        await carregarFilmes();
        expect(enviosDe<{ items: unknown[] }>('web-remote:catalog').at(-1)!.items).toEqual([]);
        doCelular('castMovie', '1', DISPOSITIVO);
        await aguardarCast(1);
        expect(resultadosDeCast()[0].status).toBe('error');
        expect(chamadasDe('streams:get-vod-url')).toHaveLength(0);
    });
});

describe('controle web: séries no perfil infantil', () => {
    async function episodioDa(serieId: string) {
        doCelular('requestSeriesInfo', serieId);
        await vi.waitFor(() => expect(enviosDe('web-remote:series-info').length).toBeGreaterThan(0));
    }

    it('castEpisode: a série pesada não toca mesmo com o episódio resolvido', async () => {
        semear(true);
        await montar();
        await episodioDa('8');
        const eps = enviosDe<{ episodes: { id: string }[] }>('web-remote:series-info').at(-1)!.episodes;
        expect(eps.length).toBe(1);
        doCelular('castEpisode', eps[0].id, DISPOSITIVO);
        await aguardarCast(1);
        expect(resultadosDeCast()[0].status).toBe('error');
        expect(chamadasDe('streams:get-series-url')).toHaveLength(0);
    });

    it('castEpisode: a série de classificação infantil toca', async () => {
        semear(true);
        await montar();
        await episodioDa('7');
        const eps = enviosDe<{ episodes: { id: string }[] }>('web-remote:series-info').at(-1)!.episodes;
        doCelular('castEpisode', eps[0].id, DISPOSITIVO);
        await aguardarCast(1);
        expect(resultadosDeCast()[0].status).toBe('ok');
        expect(chamadasDe('streams:get-series-url')).toHaveLength(1);
    });
});

describe('controle web: canais no perfil infantil', () => {
    const buscarCanais = async (texto: string) => {
        const antes = enviosDe('web-remote:live-results').length;
        doCelular('requestLiveSearch', texto);
        await vi.waitFor(() => expect(enviosDe('web-remote:live-results').length).toBe(antes + 1));
        return enviosDe<{ items: { id: string }[] }>('web-remote:live-results').at(-1)!.items.map(i => i.id);
    };

    it('a marca 👶 por canal vale na busca e no gravar', async () => {
        semear(true, ['12']);
        await montar();
        expect(await buscarCanais('o')).toEqual(['12']);

        doCelular('recordChannel', '11', 'Toon Um');
        await vi.waitFor(() => expect(enviosDe<{ status: string }>('web-remote:record-result').length).toBe(1));
        expect(enviosDe<{ status: string }>('web-remote:record-result')[0].status).toBe('error');
        expect(chamadasDe('dvr:start')).toHaveLength(0);

        doCelular('recordChannel', '12', 'Toon Dois');
        await vi.waitFor(() => expect(chamadasDe('dvr:start')).toHaveLength(1));
    });

    it('falha FECHADA: categorias de canais fora do ar, a busca vem vazia e gravar é recusado', async () => {
        semear(true);
        respostas['categories:get-live'] = () => ({ success: false });
        await montar();
        expect(await buscarCanais('o')).toEqual([]);
        doCelular('recordChannel', '11', 'Toon Um');
        await vi.waitFor(() => expect(enviosDe('web-remote:record-result').length).toBe(1));
        expect(chamadasDe('dvr:start')).toHaveLength(0);
    });
});

describe('controle web: gravações no perfil infantil', () => {
    it('a lista vai vazia, sem consultar o disco, e apagar/renomear/proteger são recusados', async () => {
        semear(true);
        await montar();
        doCelular('requestRecordings');
        await vi.waitFor(() => expect(enviosDe('web-remote:recordings').length).toBe(1));
        expect(enviosDe('web-remote:recordings')[0]).toEqual({ items: [], files: [], scheduled: [] });
        expect(chamadasDe('dvr:list-files')).toHaveLength(0);

        doCelular('deleteRecording', 'a.ts');
        doCelular('renameRecording', 'a.ts', 'novo');
        doCelular('toggleProtectRecording', 'a.ts');
        await vi.waitFor(() => expect(enviosDe('web-remote:record-result').length).toBe(3));
        expect(enviosDe<{ status: string }>('web-remote:record-result').map(r => r.status)).toEqual(['error', 'error', 'error']);
        expect(chamadasDe('dvr:delete-file')).toHaveLength(0);
        expect(chamadasDe('dvr:rename-file')).toHaveLength(0);
    });

    it('perfil adulto: a lista de gravações sai como sempre', async () => {
        semear(false);
        await montar();
        doCelular('requestRecordings');
        await vi.waitFor(() => expect(enviosDe('web-remote:recordings').length).toBe(1));
        const lista = enviosDe<{ items: unknown[]; files: unknown[] }>('web-remote:recordings')[0];
        expect(lista.items).toHaveLength(1);
        expect(lista.files).toHaveLength(1);
    });
});

describe('controle web: sem filtro nada muda', () => {
    it('cast, fila e festa seguem direto, sem TMDB nem categorias', async () => {
        semear(false);
        await montar();
        await carregarFilmes();
        doCelular('castMovie', '3', DISPOSITIVO);
        await aguardarCast(1);
        expect(resultadosDeCast()[0].status).toBe('ok');
        doCelular('castMovieQueue', ['1', '3', '2'], { deviceId: 'tv', deviceType: 'chromecast' });
        await vi.waitFor(() => expect(chamadasDe('cast:play-queue')).toHaveLength(1));
        expect((chamadasDe('cast:play-queue')[0][1] as { items: unknown[] }).items).toHaveLength(3);
        doCelular('partyAdd', '3');
        await vi.waitFor(() => expect(queueService.getAll().map(i => i.id)).toEqual(['3']));
        expect(buscaNaTmdb).not.toHaveBeenCalled();
        expect(chamadasDe('categories:get-vod')).toHaveLength(0);
        expect(chamadasDe('categories:get-live')).toHaveLength(0);
    });
});
