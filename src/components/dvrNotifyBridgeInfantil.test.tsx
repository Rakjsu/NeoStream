import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DvrNotifyBridge } from './DvrNotifyBridge';

/**
 * 📼 "Gravação concluída": o perfil infantil não recebe o aviso nativo (que leva
 * o nome do arquivo = programa + canal) nem o espelho no celular. A ponte é
 * montada de verdade; só o IPC é dublê. Sem filtro nada muda.
 */
let container: HTMLDivElement;
let root: Root;
let aoParar: ((evento: unknown, payload: unknown) => void) | null = null;
const invoke = vi.fn(async () => ({ success: true }));

function perfil(kids: boolean) {
    localStorage.setItem('neostream_profiles', JSON.stringify({
        profiles: [{ id: 'p', name: 'P', avatar: '🙂', isKids: kids, createdAt: 0 }],
        activeProfileId: 'p',
    }));
}
const canais = () => invoke.mock.calls.map(c => (c as unknown as unknown[])[0]);

beforeEach(async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    invoke.mockClear();
    aoParar = null;
    (window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke,
        on: (canal: string, fn: typeof aoParar) => { if (canal === 'dvr:stopped') aoParar = fn; },
        off: vi.fn(),
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
});

const disparar = () => act(async () => {
    aoParar!({}, { file: 'C:/gravacoes/Jogo (Canal Adulto).ts', seconds: 3600 });
});

describe('DvrNotifyBridge', () => {
    it('perfil infantil: nenhum aviso nativo nem espelho no celular', async () => {
        perfil(true);
        await act(async () => { root.render(<DvrNotifyBridge />); });
        await disparar();
        expect(canais()).not.toContain('notify:show');
        expect(canais()).not.toContain('web-remote:notify-mobile');
    });

    it('perfil comum: avisa como sempre', async () => {
        perfil(false);
        await act(async () => { root.render(<DvrNotifyBridge />); });
        await disparar();
        expect(canais()).toContain('notify:show');
        expect(canais()).toContain('web-remote:notify-mobile');
    });
});
