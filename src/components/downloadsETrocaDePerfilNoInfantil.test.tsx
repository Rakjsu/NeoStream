import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { SoParaAdultos } from './SoParaAdultos';
import { Sidebar } from './Sidebar';
import { ProfileSelector } from '../pages/ProfileSelector';
import { profileService } from '../services/profileService';
import { parentalService } from '../services/parentalService';
import { languageService } from '../services/languageService';
import { resetStorageJsonCache } from '../services/storageJsonCache';

/**
 * 🔒 Perfil INFANTIL: sem Downloads, e sem janelas soltas da troca de perfil.
 *
 * (1) A rota /dashboard/downloads redireciona para o Início (guarda de todos os
 * caminhos: menu, notificação de gravação, atalho da Home); o menu e o atalho
 * da Sidebar somem. (2) O PiP externo e o multi-view destacado são outras
 * janelas: o reload da troca não as leva, e elas seguiam tocando o conteúdo do
 * perfil anterior. Ao entrar num perfil infantil, ou em qualquer perfil com o
 * parental ligado, o renderer manda fechar as duas — sem travar a troca se o
 * IPC falhar. Entre adultos sem parental nada muda.
 */

let container: HTMLDivElement;
let root: Root;
const invoke = vi.fn()

function ativar(infantil: boolean) {
    localStorage.setItem('neostream_profiles', JSON.stringify({
        profiles: [{ id: 'p', name: 'P', avatar: '🙂', isKids: infantil, createdAt: 0 }],
        activeProfileId: 'p',
    }));
    resetStorageJsonCache();
}
const canaisPedidos = () => invoke.mock.calls.map(c => c[0] as string);

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    sessionStorage.clear();
    languageService.setLanguage('pt');
    // O serviço é um singleton: a config do teste anterior ficaria na memória.
    parentalService.setConfig({ enabled: false });
    invoke.mockReset();
    invoke.mockImplementation(async () => ({ success: true, data: [] }));
    Object.defineProperty(window, 'ipcRenderer', {
        configurable: true, writable: true,
        value: { invoke, send: vi.fn(), on: vi.fn(() => () => undefined), off: vi.fn(), removeListener: vi.fn() },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    localStorage.clear();
    resetStorageJsonCache();
});

describe('rota de Downloads', () => {
    const montarRota = () => act(async () => {
        root.render(
            <MemoryRouter initialEntries={['/dashboard/downloads']}>
                <Routes>
                    <Route path="/dashboard/downloads" element={<SoParaAdultos><div>TELA-DOWNLOADS</div></SoParaAdultos>} />
                    <Route path="/dashboard/home" element={<div>TELA-INICIO</div>} />
                </Routes>
            </MemoryRouter>
        );
    });

    it('infantil cai no Início', async () => {
        ativar(true);
        await montarRota();
        expect(container.textContent).toBe('TELA-INICIO');
    });

    it('adulto vê Downloads como sempre', async () => {
        ativar(false);
        await montarRota();
        expect(container.textContent).toBe('TELA-DOWNLOADS');
    });
});

describe('Sidebar', () => {
    const montarMenu = () => act(async () => {
        root.render(<MemoryRouter initialEntries={['/dashboard/home']}><Sidebar /></MemoryRouter>);
    });
    const temDownloads = () => container.textContent!.includes(languageService.t('nav', 'downloads'));

    it('infantil: o menu não tem Downloads', async () => {
        ativar(true);
        await montarMenu();
        expect(container.textContent).toContain(languageService.t('nav', 'myList'));
        expect(temDownloads()).toBe(false);
    });

    it('adulto: o menu tem Downloads', async () => {
        ativar(false);
        await montarMenu();
        expect(temDownloads()).toBe(true);
    });
});

describe('troca de perfil fecha as janelas destacadas', () => {
    async function entrarPeloSeletor(nome: string) {
        await act(async () => { root.render(<ProfileSelector onProfileSelected={() => undefined} />); });
        const cartao = Array.from(container.querySelectorAll<HTMLElement>('.profile-card'))
            .find(c => (c.textContent ?? '').includes(nome))!;
        await act(async () => { cartao.click(); });
    }

    it('infantil: fecha o PiP e o multi-view', async () => {
        await profileService.createProfile({ name: 'Pai', avatar: '👨' });
        await profileService.createProfile({ name: 'Filho', avatar: '🧒', isKids: true });
        await entrarPeloSeletor('Filho');
        expect(canaisPedidos()).toEqual(expect.arrayContaining(['pip:close', 'multiview:close']));
    });

    it('adulto com parental ligado: fecha também', async () => {
        await profileService.createProfile({ name: 'Mae', avatar: '👩' });
        await profileService.createProfile({ name: 'Pai', avatar: '👨' });
        parentalService.setConfig({ enabled: true });
        await entrarPeloSeletor('Pai');
        expect(canaisPedidos()).toEqual(expect.arrayContaining(['pip:close', 'multiview:close']));
    });

    it('adulto sem parental: nada muda (nenhum IPC)', async () => {
        await profileService.createProfile({ name: 'Pai', avatar: '👨' });
        await entrarPeloSeletor('Pai');
        expect(canaisPedidos()).not.toContain('pip:close');
        expect(canaisPedidos()).not.toContain('multiview:close');
    });

    it('reativar o MESMO perfil não fecha nada (o boot da própria janela destacada faz isso)', async () => {
        const filho = await profileService.createProfile({ name: 'Filho', avatar: '🧒', isKids: true });
        invoke.mockClear();
        profileService.setActiveProfile(filho!.id);
        expect(canaisPedidos()).not.toContain('pip:close');
        expect(canaisPedidos()).not.toContain('multiview:close');
    });

    it('trocar de perfil esquece o guia de canais que o celular tinha do anterior', async () => {
        await profileService.createProfile({ name: 'Mae', avatar: '👩' });
        const pai = await profileService.createProfile({ name: 'Pai', avatar: '👨' });
        const send = vi.fn();
        (window.ipcRenderer as unknown as { send: unknown }).send = send;
        profileService.setActiveProfile(pai!.id);
        expect(send).toHaveBeenCalledWith('web-remote:guide', { channels: [], playingId: '', epg: null });
        send.mockClear();
        profileService.setActiveProfile(pai!.id);
        expect(send.mock.calls.some(c => c[0] === 'web-remote:guide')).toBe(false);
    });

    it('IPC que falha (rejeita, lança ou não existe) não trava a troca', async () => {
        const filho = await profileService.createProfile({ name: 'Filho', avatar: '🧒', isKids: true });
        const irmao = await profileService.createProfile({ name: 'Irmao', avatar: '🧑', isKids: true });
        invoke.mockImplementation(() => Promise.reject(new Error('sem canal')));
        expect(profileService.setActiveProfile(irmao!.id)).toBe(true);
        invoke.mockImplementation(() => { throw new Error('Blocked IPC channel'); });
        expect(profileService.setActiveProfile(filho!.id)).toBe(true);
        Object.defineProperty(window, 'ipcRenderer', { configurable: true, writable: true, value: undefined });
        expect(profileService.setActiveProfile(irmao!.id)).toBe(true);
        expect(profileService.setActiveProfile(filho!.id)).toBe(true);
        await act(async () => { await Promise.resolve(); });
    });
});
