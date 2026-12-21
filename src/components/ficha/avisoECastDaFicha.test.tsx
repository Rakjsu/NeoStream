import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Peças que saíram do ContentDetailModal (N004): o aviso curto embaixo dos
 * botões e o "Transmitir temporada". Os testes de montagem da ficha não
 * pegavam nenhuma destas três regras, então a divisão em hooks não tinha rede:
 *   - o timer do aviso é solto ao desmontar (senão ele muda estado de uma
 *     ficha que já fechou);
 *   - um aviso novo cancela o timer do velho (senão o velho apaga o novo);
 *   - `castingSeason` volta a false no fim (senão o botão fica preso em
 *     "resolvendo" para sempre).
 */

vi.mock('../../services/subtitleService', () => ({
    autoFetchSubtitle: vi.fn(async () => null),
    cleanupSubtitleUrl: vi.fn(),
}));

import { useAvisoDaFicha } from './useAvisoDaFicha';
import { useCastDaTemporada } from './useCastDaTemporada';
import type { SeriesInfo } from './fichaCompartilhado';

describe('hooks da ficha: aviso e transmitir temporada', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        container.remove();
        vi.useRealTimers();
    });

    it('aviso: o texto some depois de 4 s', async () => {
        let avisar: (m: string) => void = () => { };
        function Cena() {
            const r = useAvisoDaFicha();
            avisar = r.avisar;
            return <p>{r.mobileMsg}</p>;
        }
        await act(async () => { root.render(<Cena />); });
        await act(async () => { avisar('um'); });
        expect(container.textContent).toBe('um');
        await act(async () => { await vi.advanceTimersByTimeAsync(3900); });
        expect(container.textContent).toBe('um');
        await act(async () => { await vi.advanceTimersByTimeAsync(200); });
        expect(container.textContent).toBe('');
        await act(async () => { root.unmount(); });
    });

    it('aviso: o timer do aviso velho nao apaga o aviso novo', async () => {
        let avisar: (m: string) => void = () => { };
        function Cena() {
            const r = useAvisoDaFicha();
            avisar = r.avisar;
            return <p>{r.mobileMsg}</p>;
        }
        await act(async () => { root.render(<Cena />); });
        await act(async () => { avisar('velho'); });
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        await act(async () => { avisar('novo'); });
        // 1,5 s depois o timer do "velho" (4 s) já teria disparado.
        await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
        expect(container.textContent).toBe('novo');
        await act(async () => { await vi.advanceTimersByTimeAsync(2600); });
        expect(container.textContent).toBe('');
        await act(async () => { root.unmount(); });
    });

    it('aviso: desmontar a ficha solta o timer pendente', async () => {
        let avisar: (m: string) => void = () => { };
        function Cena() {
            const r = useAvisoDaFicha();
            avisar = r.avisar;
            return <p>{r.mobileMsg}</p>;
        }
        await act(async () => { root.render(<Cena />); });
        await act(async () => { avisar('x'); });
        expect(vi.getTimerCount()).toBe(1);
        await act(async () => { root.unmount(); });
        expect(vi.getTimerCount()).toBe(0);
    });

    it('transmitir temporada: castingSeason volta a false e a fila abre o seletor', async () => {
        const info = { episodes: { 1: [{ id: '1', episode_num: 1, title: 'A' }, { id: '2', episode_num: 2, title: 'B' }] } } as unknown as SeriesInfo;
        Object.defineProperty(window, 'ipcRenderer', {
            configurable: true,
            writable: true,
            value: { invoke: vi.fn(async (_c: string, a: { streamId: string }) => ({ success: true, url: `http://x.invalido/${a.streamId}.mp4` })) },
        });
        let hook!: ReturnType<typeof useCastDaTemporada>;
        function Cena() {
            hook = useCastDaTemporada(info, 1);
            return null;
        }
        await act(async () => { root.render(<Cena />); });
        expect(hook.castingSeason).toBe(false);
        await act(async () => { void hook.castSeason(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
        expect(hook.castingSeason).toBe(false);
        expect(hook.seasonQueue?.map(i => i.url)).toEqual(['http://x.invalido/1.mp4', 'http://x.invalido/2.mp4']);
        await act(async () => { root.unmount(); });
    });
});
