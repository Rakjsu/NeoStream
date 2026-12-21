// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UpdateNotification } from './UpdateNotification';
import { updateService } from '../services/updateService';
import { languageService } from '../services/languageService';
import pt from '../locales/ui/pt.json';

/**
 * #N035: quando o main adia a instalação automática (vídeo, gravação ou cast),
 * a tela precisa dizer que a atualização entra no próximo fechamento, em vez de
 * "Reinicie para instalar", e tirar o listener ao desmontar.
 */
let container: HTMLDivElement;
let root: Root;
let adiada: Array<() => void> = [];
let disponivel: Array<(i: unknown) => void> = [];
let removidos = 0;

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('__APP_VERSION__', '1.0.0');
    adiada = [];
    disponivel = [];
    removidos = 0;
    vi.spyOn(updateService, 'autoInstallSupport').mockResolvedValue({ supported: true, releaseUrl: '' });
    vi.spyOn(updateService, 'onUpdateAvailable').mockImplementation(cb => {
        disponivel.push(cb as (i: unknown) => void);
        return () => {};
    });
    vi.spyOn(updateService, 'onUpdateNotAvailable').mockImplementation(() => () => {});
    vi.spyOn(updateService, 'onDownloadProgress').mockImplementation(() => () => {});
    vi.spyOn(updateService, 'onUpdateDownloaded').mockImplementation(() => () => {});
    vi.spyOn(updateService, 'onUpdateError').mockImplementation(() => () => {});
    vi.spyOn(updateService, 'onInstallDeferred').mockImplementation(cb => {
        adiada.push(cb);
        return () => { removidos++; adiada = adiada.filter(x => x !== cb); };
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(async () => {
    languageService.setLanguage('pt');
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
});

describe('instalação automática adiada', () => {
    it('mostra o aviso de "instala ao fechar" e solta o listener ao desmontar', async () => {
        await act(async () => { root.render(<UpdateNotification />); });
        expect(adiada).toHaveLength(1);
        await act(async () => { disponivel.forEach(cb => cb({ version: '9.9.9', releaseDate: '', releaseNotes: '', files: [] })); });
        await act(async () => { adiada.forEach(cb => cb()); });
        const texto = container.textContent ?? '';
        expect(texto).toContain(pt.updates.installDeferred);
        expect(texto).not.toContain(pt.updates.downloadedRestart);
        await act(async () => { root.unmount(); });
        expect(removidos).toBe(1);
        expect(adiada).toHaveLength(0);
    });
});
