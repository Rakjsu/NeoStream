/**
 * 🔁 Regra de gravação que não vale avisa na tela.
 *
 * A varredura ignorava regra salva por versão antiga só com um aviso no console,
 * e o ＋ recusava regra nova sem dizer nada: a pessoa achava que estava gravando.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { resetStorageJsonCache } from '../services/storageJsonCache';
import { esperar } from '../test/esperar';
import { languageService } from '../services/languageService';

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

function semear(regras: string[]) {
    localStorage.clear();
    localStorage.setItem('recording_rules_v1', JSON.stringify(regras.map((pattern, i) => ({ id: `r${i}`, pattern, createdAt: '2026-01-01' }))));
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{
            id: 'p1', name: 'Perfil', avatar: '🙂', isKids: false, createdAt: 1,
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

const t = (chave: string) => languageService.t('guide', chave);

async function abrirRegras() {
    await montar();
    const botao = container.querySelector<HTMLButtonElement>(`button[title="${t('rulesButton')}"]`);
    if (!botao) throw new Error('botão das regras não está na tela');
    await act(async () => { botao.click(); });
}

async function criarRegra(padrao: string) {
    const campo = container.querySelector<HTMLInputElement>(`input[placeholder="${t('rulesPattern')}"]`)!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(campo, padrao); campo.dispatchEvent(new Event('input', { bubbles: true })); });
    const mais = [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === '＋')!;
    await act(async () => { mais.click(); });
}

const alerta = () => container.querySelector('[role="alert"]')?.textContent ?? null;

describe('Guia: regra de gravação que não vale', () => {
    it('a regra perigosa fica marcada na lista; a longa e a comum, não', async () => {
        semear(['(a+)+$', `Jornal|${'Programa comprido|'.repeat(8)}Novela`, '^Jornal']);
        await abrirRegras();
        expect(container.textContent?.split(t('rulesIgnored'))).toHaveLength(2);
        const linha = [...container.querySelectorAll('span')].find(s => s.textContent?.startsWith('/(a+)+$/i'));
        expect(linha?.textContent).toContain(t('rulesIgnored'));
    });

    it('o ＋ diz quando não criou, e o aviso some ao voltar a digitar ou ao criar', async () => {
        semear([]);
        await abrirRegras();
        await criarRegra('x'.repeat(101));
        expect(alerta()).toContain('100');
        expect(alerta()).not.toContain('{max}');
        await criarRegra('^Jornal');
        expect(alerta()).toBeNull();
        expect(container.textContent).toContain('/^Jornal/i');
        // Repetida também avisa.
        await criarRegra('^Jornal');
        expect(alerta()).not.toBeNull();
    });

    it('apagar a repetida e criar de novo, sem mexer no campo, tira o aviso; reabrir o painel também', async () => {
        const clicar = async (texto: string) => {
            const botao = [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === texto)!;
            await act(async () => { botao.click(); });
        };
        semear(['^Jornal']);
        await abrirRegras();
        await criarRegra('^Jornal');
        expect(alerta()).not.toBeNull();
        await clicar('✕');
        await clicar('＋');
        expect(container.textContent).toContain('/^Jornal/i');
        expect(alerta()).toBeNull();

        await criarRegra('^Jornal');
        expect(alerta()).not.toBeNull();
        const fundo = [...container.querySelectorAll<HTMLElement>('div')].find(d => d.style.zIndex === '9100')!;
        await act(async () => { fundo.click(); });
        await act(async () => { container.querySelector<HTMLButtonElement>(`button[title="${t('rulesButton')}"]`)!.click(); });
        expect(alerta()).toBeNull();
    });

    it('campo vazio não acusa erro', async () => {
        semear([]);
        await abrirRegras();
        await criarRegra('   ');
        expect(alerta()).toBeNull();
    });
});
