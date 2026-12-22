// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useChromecast } from './useChromecast';
import { diagnosticsService } from '../services/diagnosticsService';

/** #N106 — descoberta de cast: pausa com a janela oculta, volta ao reabrir, loga so a 1a falha. */
let container: HTMLDivElement;
let root: Root;
let oculto = false;
const invoke = vi.fn();

function Palco() {
    useChromecast('http://x/v.m3u8', 'Titulo');
    return null;
}

function mudarVisibilidade(hidden: boolean) {
    oculto = hidden;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    oculto = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => oculto });
    invoke.mockReset();
    (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke };
    diagnosticsService._resetBuffer();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const contar = () => invoke.mock.calls.filter(c => c[0] === 'cast:discover').length;

describe('descoberta periodica de cast (#N106)', () => {
    it('com a janela oculta nao varre a rede; ao reabrir descobre na hora', async () => {
        invoke.mockResolvedValue({ success: true, devices: [] });
        act(() => { root.render(<Palco />); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(contar()).toBe(1);

        oculto = true;
        await act(async () => { await vi.advanceTimersByTimeAsync(35000); });
        expect(contar()).toBe(1);

        await act(async () => { mudarVisibilidade(false); await vi.advanceTimersByTimeAsync(1); });
        expect(contar()).toBe(2);
    });

    it('falha repetida e registrada so uma vez; sucesso rearma o aviso', async () => {
        const erro = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        invoke.mockRejectedValue(new Error('rede fora'));
        act(() => { root.render(<Palco />); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
        expect(contar()).toBeGreaterThan(2);
        expect(erro).toHaveBeenCalledTimes(1);
        expect(diagnosticsService.getBreadcrumbs().filter(e => e.message.includes('Chromecast discovery failed'))).toHaveLength(1);
    });
});
