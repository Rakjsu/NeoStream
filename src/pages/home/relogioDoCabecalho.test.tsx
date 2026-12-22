// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CabecalhoDaHome } from './CabecalhoDaHome';

/**
 * N108: o relogio e a saudacao moram no proprio cabecalho. Antes o estado
 * ficava na Home e cada minuto re-renderizava a pagina inteira.
 */
const t = (_ns: string, chave: string) => (chave === 'locale' ? 'pt-BR' : chave);

describe('CabecalhoDaHome tem o proprio relogio (N108)', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        vi.setSystemTime(new Date(2026, 11, 21, 11, 59, 30));
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => { root.unmount(); });
        container.remove();
        vi.useRealTimers();
    });

    it('mostra a saudacao da manha e a hora, e vira a tarde sozinho no minuto seguinte', () => {
        act(() => { root.render(<CabecalhoDaHome t={t} />); });
        expect(container.textContent).toContain('goodMorning');
        expect(container.textContent).toContain('11:59');

        act(() => { vi.advanceTimersByTime(60_000); });
        expect(container.textContent).toContain('goodAfternoon');
        expect(container.textContent).toContain('12:00');
    });

    it('desmontar solta o intervalo (nenhum timer sobra)', () => {
        act(() => { root.render(<CabecalhoDaHome t={t} />); });
        expect(vi.getTimerCount()).toBe(1);
        act(() => { root.unmount(); });
        expect(vi.getTimerCount()).toBe(0);
        root = createRoot(container);
    });
});
