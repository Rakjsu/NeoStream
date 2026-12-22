import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ShortcutsOverlay } from './ShortcutsOverlay';

/**
 * A folha de atalhos ("?") se declara dialogo, mas o Tab andava pela pagina de
 * tras e o foco nao voltava a quem abriu. Montado de verdade.
 */

let container: HTMLDivElement;
let root: Root;
let abridor: HTMLButtonElement;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    abridor = document.createElement('button');
    document.body.appendChild(abridor);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(<ShortcutsOverlay />); });
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    abridor.remove();
});

function teclar(key: string, shiftKey = false) {
    act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
    });
}

describe('ShortcutsOverlay — foco preso no dialogo', () => {
    it('Tab no ultimo item volta ao primeiro e Shift+Tab no primeiro vai ao ultimo', () => {
        abridor.focus();
        teclar('?');
        const dialogo = container.querySelector<HTMLElement>('[role="dialog"]')!;
        const itens = Array.from(dialogo.querySelectorAll<HTMLElement>('button, [tabindex="0"]'));
        expect(itens.length).toBeGreaterThan(1);
        expect(document.activeElement).toBe(itens[0]);

        itens[itens.length - 1].focus();
        teclar('Tab');
        expect(document.activeElement).toBe(itens[0]);

        teclar('Tab', true);
        expect(document.activeElement).toBe(itens[itens.length - 1]);
    });

    it('Esc fecha e devolve o foco a quem abriu', () => {
        abridor.focus();
        teclar('?');
        expect(container.querySelector('[role="dialog"]')).not.toBeNull();

        teclar('Escape');

        expect(container.querySelector('[role="dialog"]')).toBeNull();
        expect(document.activeElement).toBe(abridor);
    });
});
