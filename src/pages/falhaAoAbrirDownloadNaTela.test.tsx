/**
 * N090 — "Assistir" um download no player do sistema: quando o main devolve
 * { success: false } (arquivo movido, sistema recusou), a falha so ia para o
 * console e o modal fechava como se tivesse dado certo. Agora a tela avisa e
 * o modal continua aberto; no sucesso ele fecha, como sempre.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { languageService } from '../services/languageService';
import pt from '../locales/ui/pt.json';

const FILME = {
    id: 'movie_filme_n090_1',
    name: 'Filme N090',
    type: 'movie' as const,
    url: 'http://x/filme.mp4',
    cover: '',
    size: 4096,
    downloadedBytes: 4096,
    status: 'completed' as const,
    progress: 100,
    createdAt: 1,
    filePath: 'C:/downloads/filme.mp4',
};

vi.mock('../components/AsyncVideoPlayer', () => ({ default: () => null }));

vi.mock('../services/downloadService', () => ({
    resumoDaSerie: () => ({ total: 0, concluidos: 0, baixando: 0, tamanho: 0 }),
    downloadService: {
        getDownloads: () => [FILME],
        getDownloadsGrouped: () => ({ movies: [FILME], series: [] }),
        getStorageInfo: async () => ({ used: 0, free: 0, total: 0 }),
        ensureProviderMaxConnections: async () => 4,
        getMaxConcurrent: () => 2,
        setMaxConcurrent: () => undefined,
        isNightOnly: () => false,
        setNightOnly: () => undefined,
        isSmartDownloads: () => false,
        setSmartDownloads: () => undefined,
        formatBytes: (n: number) => `${n} B`,
        deleteDownload: async () => undefined,
        deleteSeries: async () => undefined,
        pauseDownload: () => undefined,
        resumeDownload: () => undefined,
        openDownloadsFolder: () => undefined,
        on: () => undefined,
        off: () => undefined,
    },
}));

import { Downloads } from './Downloads';

let container: HTMLDivElement;
let root: Root;
let resposta: unknown = { success: true };

async function clicar(alvo: Element | null, oque: string) {
    if (!alvo) throw new Error(`${oque} não está na tela`);
    await act(async () => { (alvo as HTMLElement).click(); });
    await act(async () => { await Promise.resolve(); });
}

const botaoAssistir = () => Array.from(container.querySelectorAll('button'))
    .find(b => (b.textContent ?? '').includes(pt.downloads.play)) ?? null;

describe('tela de Downloads: abrir o arquivo no player do sistema', () => {
    beforeAll(async () => {
        languageService.setLanguage('pt');
        await vi.waitFor(() => expect(languageService.t('downloads', 'openFileFail')).toBe(pt.downloads.openFileFail));
    });

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        localStorage.clear();
        resposta = { success: true };
        Object.defineProperty(window, 'ipcRenderer', {
            configurable: true,
            value: {
                invoke: async (canal: string) => canal === 'download:open-file'
                    ? resposta
                    : { success: true, files: [], recordings: [] },
                on: () => undefined,
                off: () => undefined,
                send: () => undefined,
            },
        });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    async function abrirModal() {
        await act(async () => { root.render(<Downloads />); });
        await clicar(container.querySelector('.download-card.clickable'), 'o card do filme');
        expect(botaoAssistir()).not.toBeNull();
    }

    it('falha ao abrir: mostra o aviso e mantem o modal aberto', async () => {
        resposta = { success: false, error: 'File not found' };
        await abrirModal();

        await clicar(botaoAssistir(), 'o botao assistir');

        expect(container.querySelector('[role="alert"]')?.textContent).toBe(pt.downloads.openFileFail);
        expect(botaoAssistir()).not.toBeNull();
    });

    it('sucesso: fecha o modal e nao mostra aviso', async () => {
        await abrirModal();

        await clicar(botaoAssistir(), 'o botao assistir');

        expect(container.querySelector('[role="alert"]')).toBeNull();
        expect(botaoAssistir()).toBeNull();
    });
});
