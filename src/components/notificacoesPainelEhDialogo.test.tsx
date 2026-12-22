import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NotificationsPanel } from './NotificationsPanel';

/**
 * O painel de notificacoes (sino) abria sem Esc, sem papel de dialogo e sem
 * devolver o foco ao sino. Aqui o componente e montado de verdade.
 */

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(<NotificationsPanel />); });
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

const sino = () => container.querySelector<HTMLButtonElement>('button')!;

describe('NotificationsPanel — acessibilidade', () => {
    it('o sino anuncia o estado e o painel aberto e um dialogo', () => {
        expect(sino().getAttribute('aria-haspopup')).toBe('dialog');
        expect(sino().getAttribute('aria-expanded')).toBe('false');
        expect(container.querySelector('[role="dialog"]')).toBeNull();

        act(() => { sino().click(); });

        expect(sino().getAttribute('aria-expanded')).toBe('true');
        const dialogo = container.querySelector('[role="dialog"]');
        expect(dialogo).not.toBeNull();
        expect(dialogo!.getAttribute('aria-label')).toBeTruthy();
    });

    it('Esc fecha o painel e o foco volta ao sino', () => {
        sino().focus();
        act(() => { sino().click(); });
        expect(container.querySelector('[role="dialog"]')).not.toBeNull();

        act(() => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });

        expect(container.querySelector('[role="dialog"]')).toBeNull();
        expect(sino().getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(sino());
    });
});
