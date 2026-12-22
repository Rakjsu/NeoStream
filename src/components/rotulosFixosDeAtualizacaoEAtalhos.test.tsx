import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UpdateNotificationBadge } from './UpdateNotificationBadge';
import { ShortcutsOverlay } from './ShortcutsOverlay';
import { updateService } from '../services/updateService';
import { languageService } from '../services/languageService';
import type { UpdateInfo } from '../types/update';

/**
 * N128 — a dica do selo de atualizacao ("Atualizacao disponivel: vX") e a tecla
 * "Espaco" da folha de atalhos estavam fixas em portugues.
 */

let container: HTMLDivElement;
let root: Root;

async function esperarAte(cond: () => boolean, oQue: string) {
    for (let i = 0; i < 200; i++) {
        if (cond()) return;
        await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    }
    throw new Error(`esperei demais: ${oQue}`);
}

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    languageService.setLanguage('pt');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    languageService.setLanguage('pt');
});

describe('N128 — rotulos no idioma da tela', () => {
    it('a dica do selo de atualizacao fala ingles com a versao', async () => {
        let aviso: ((info: UpdateInfo) => void) | undefined;
        vi.spyOn(updateService, 'onUpdateAvailable').mockImplementation(cb => { aviso = cb; return () => { }; });
        languageService.setLanguage('en');
        await esperarAte(() => languageService.t('updates', 'availableBadge').startsWith('Update'), 'dicionario en');

        await act(async () => { root.render(<UpdateNotificationBadge onClick={() => { }} />); });
        await act(async () => { aviso!({ version: '9.9.9' } as UpdateInfo); });

        expect(container.querySelector('button')!.getAttribute('title')).toBe('Update available: v9.9.9');
    });

    it('a tecla Espaco da folha de atalhos segue o idioma', async () => {
        languageService.setLanguage('en');
        await esperarAte(() => languageService.t('shortcuts', 'space') === 'Space', 'dicionario en');

        await act(async () => { root.render(<ShortcutsOverlay />); });
        act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true })); });

        const teclas = Array.from(document.querySelectorAll('kbd')).map(k => k.textContent);
        expect(teclas).toContain('Space');
        expect(teclas).not.toContain('Espa\u00e7o');
    });
});
