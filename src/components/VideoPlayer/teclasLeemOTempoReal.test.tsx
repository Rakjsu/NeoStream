// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';

/**
 * #N041 — com a barra escondida o `state.currentTime` pode estar até 1 s
 * atrasado. As setas precisam saltar a partir do tempo REAL do <video>.
 */
const seek = vi.fn();
const tempoReal = 100;
const controls = {
    togglePlay: vi.fn(), seek, setVolume: vi.fn(), toggleMute: vi.fn(),
    toggleFullscreen: vi.fn(), setPlaybackRate: vi.fn(),
} as unknown as Parameters<typeof useKeyboardShortcuts>[0]['controls'];

function Palco({ comLeitor }: { comLeitor: boolean }) {
    useKeyboardShortcuts({
        showDeviceSelector: false,
        controls,
        currentTime: 99.2, // estado velho
        lerTempoAtual: comLeitor ? () => tempoReal : undefined,
        duration: 1000,
        volume: 1,
        containerRef: createRef<HTMLDivElement>(),
        vttContent: null,
        setSubtitlesEnabled: () => { },
    });
    return null;
}

let container: HTMLDivElement;
let root: Root;

function montar(comLeitor: boolean) {
    act(() => { root.render(<Palco comLeitor={comLeitor} />); });
}
function tecla(key: string) {
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
}

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    seek.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
});

describe('atalhos de seek leem o tempo real do vídeo (#N041)', () => {
    it('seta direita salta a partir do tempo do <video>, não do estado velho', () => {
        montar(true);
        tecla('ArrowRight');
        expect(seek).toHaveBeenCalledWith(110);
    });
    it('seta esquerda também', () => {
        montar(true);
        tecla('ArrowLeft');
        expect(seek).toHaveBeenCalledWith(90);
    });
    it('sem leitor, cai no estado (compatibilidade)', () => {
        montar(false);
        tecla('ArrowRight');
        expect(seek).toHaveBeenCalledWith(109.2);
    });
});
