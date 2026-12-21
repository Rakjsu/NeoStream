// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useVideoPlayer } from './useVideoPlayer';

/**
 * #N041 — `timeupdate` dispara ~4x/s e cada setState re-renderizava o player
 * inteiro. Com a barra escondida, o tempo só é publicado quando anda 1 s.
 */
type Hook = ReturnType<typeof useVideoPlayer>;
const atual: { h: Hook | null; renders: number } = { h: null, renders: 0 };

function Palco() {
    const hook = useVideoPlayer();
    const { videoRef } = hook;
    useLayoutEffect(() => {
        atual.h = hook;
        atual.renders++;
    });
    return <video ref={videoRef} />;
}

let container: HTMLDivElement;
let root: Root;
let video: HTMLVideoElement;

function tocarAte(t: number) {
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: t });
    act(() => { video.dispatchEvent(new Event('timeupdate')); });
}

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    atual.h = null;
    atual.renders = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(<Palco />); });
    video = container.querySelector('video') as HTMLVideoElement;
});

afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
});

describe('useVideoPlayer: tempo com a barra escondida (#N041)', () => {
    it('barra visível publica todo timeupdate', () => {
        tocarAte(0.25);
        tocarAte(0.5);
        expect(atual.h!.state.currentTime).toBe(0.5);
    });

    it('barra escondida só re-renderiza quando o tempo anda 1 s', () => {
        act(() => { atual.h!.controls.setFineTime(false); });
        const antes = atual.renders;
        tocarAte(0.25);
        tocarAte(0.5);
        tocarAte(0.75);
        expect(atual.renders).toBe(antes);
        tocarAte(1.0);
        expect(atual.renders).toBe(antes + 1);
        expect(atual.h!.state.currentTime).toBe(1.0);
    });

    it('voltar a mostrar a barra sincroniza o tempo na hora', () => {
        act(() => { atual.h!.controls.setFineTime(false); });
        tocarAte(0.5);
        expect(atual.h!.state.currentTime).toBe(0);
        act(() => { atual.h!.controls.setFineTime(true); });
        expect(atual.h!.state.currentTime).toBe(0.5);
    });

    it('seek para trás (>= 1 s) também é publicado', () => {
        act(() => { atual.h!.controls.setFineTime(false); });
        tocarAte(100);
        tocarAte(10);
        expect(atual.h!.state.currentTime).toBe(10);
    });

    it('pause publica o tempo exato mesmo com a barra escondida', () => {
        act(() => { atual.h!.controls.setFineTime(false); });
        tocarAte(0.5);
        expect(atual.h!.state.currentTime).toBe(0);
        act(() => { video.dispatchEvent(new Event('pause')); });
        expect(atual.h!.state.currentTime).toBe(0.5);
    });
});
