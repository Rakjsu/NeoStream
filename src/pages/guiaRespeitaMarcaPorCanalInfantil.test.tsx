/**
 * 🔒 O Guia de programação no perfil infantil respeita a marca 👶 por canal.
 *
 * A grade da TV ao vivo já mostrava só os canais que o responsável marcou
 * (quando há algum marcado); o Guia filtrava só por categoria e mostrava os
 * outros canais da categoria infantil. Agora os dois julgam igual.
 *
 * A página é montada de verdade; o EPG vem de um cache dublado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { resetStorageJsonCache } from '../services/storageJsonCache';
import { esperar } from '../test/esperar';

vi.mock('../components/AsyncVideoPlayer', () => ({ default: () => <div /> }));

interface Prog { id: string; start: string; end: string; title: string; channel_id: string }
const programasPorCanal = new Map<string, Prog[]>();
vi.mock('../services/guiaEpgCache', () => ({
    epgEmCache: (canal: { name: string }) => programasPorCanal.get(canal.name),
    loadChannelEpg: async (canal: { name: string }) => programasPorCanal.get(canal.name) ?? [],
    snapshotEpgCache: () => new Map(programasPorCanal),
}));

import { EpgGuide } from './EpgGuide';

const MIN = 60_000;
const canal = (nome: string, id: number) => ({
    num: id, name: nome, stream_type: 'live', stream_id: id, stream_icon: '',
    epg_channel_id: `ch${id}`, added: '', category_id: '1', custom_sid: '',
    tv_archive: 0, direct_source: '', tv_archive_duration: 0,
});

let container: HTMLDivElement;
let root: Root;

function semear(infantil: boolean, marcados: string[]) {
    localStorage.clear();
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{
            id: 'p1', name: 'Perfil', avatar: '🙂', isKids: infantil, createdAt: 1,
            ...(marcados.length > 0 ? { allowedChannelIds: marcados } : {}),
        }],
    }));
    resetStorageJsonCache();
}

const titulos = () => [...container.querySelectorAll<HTMLElement>('.guide-program')].map(el => el.title);
async function montar() {
    await act(async () => { root.render(<EpgGuide />); });
    await esperar(() => titulos().length > 0, 'a grade mostrar programas');
}

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const agora = Date.now();
    programasPorCanal.clear();
    for (const [nome, id] of [['Toon Um', 1], ['Toon Dois', 2], ['Toon Tres', 3]] as const) {
        programasPorCanal.set(nome, [{
            id: `p${id}`, start: new Date(agora - 20 * MIN).toISOString(), end: new Date(agora + 40 * MIN).toISOString(),
            title: `Programa ${nome}`, channel_id: `ch${id}`,
        }]);
    }
    Object.defineProperty(window, 'ipcRenderer', {
        configurable: true,
        value: {
            invoke: async (c: string) => {
                if (c === 'streams:get-live') return { success: true, data: [canal('Toon Um', 1), canal('Toon Dois', 2), canal('Toon Tres', 3)] };
                if (c === 'categories:get-live') return { success: true, data: [{ category_id: '1', category_name: 'Infantis', parent_id: 0 }] };
                return { success: true };
            },
            on: () => undefined, off: () => undefined, send: () => undefined,
        },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe('Guia: marca por canal no perfil infantil', () => {
    it('com um canal marcado, só ele aparece na categoria infantil', async () => {
        semear(true, ['2']);
        await montar();
        await esperar(() => !titulos().some(t => t.includes('Toon Um')), 'o filtro valer');
        expect(titulos().some(t => t.includes('Toon Dois'))).toBe(true);
        expect(titulos().some(t => t.includes('Toon Tres'))).toBe(false);
    });

    it('infantil sem nenhum marcado: a categoria inteira, como sempre', async () => {
        semear(true, []);
        await montar();
        await esperar(() => titulos().length >= 3, 'os três canais');
    });

    it('perfil adulto: a marca não filtra nada', async () => {
        semear(false, []);
        await montar();
        await esperar(() => titulos().length >= 3, 'os três canais');
    });
});
