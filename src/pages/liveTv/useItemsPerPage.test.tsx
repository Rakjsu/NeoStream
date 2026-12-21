// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createElement } from 'react';
import { useItemsPerPage } from './useItemsPerPage';

// N091: o recálculo de 200 ms da grade da TV ao vivo ficava solto. Desmontar a
// tela antes dele disparar deixava um timer vivo que chamava setState numa tela
// que já saiu — e, no CI, rodava depois do jsdom ir embora ("window is not defined").
function Sonda() {
    useItemsPerPage();
    return null;
}

describe('useItemsPerPage', () => {
    afterEach(() => vi.useRealTimers());

    it('desmontar antes dos 200 ms não deixa timer vivo', () => {
        vi.useFakeTimers();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const host = document.createElement('div');
        const root = createRoot(host);
        act(() => root.render(createElement(Sonda)));
        expect(vi.getTimerCount()).toBe(1);
        act(() => root.unmount());
        expect(vi.getTimerCount()).toBe(0);
    });
});
