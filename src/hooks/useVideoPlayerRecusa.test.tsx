// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useVideoPlayer } from './useVideoPlayer';

/** #N101 — play()/requestFullscreen() recusados não viram erro solto, e o ícone segue o elemento. */
type Hook = ReturnType<typeof useVideoPlayer>;
const atual: { h: Hook | null } = { h: null };

function Palco() {
    const hook = useVideoPlayer();
    useLayoutEffect(() => { atual.h = hook; });
    return <video ref={hook.videoRef} />;
}

let container: HTMLDivElement;
let root: Root;
let video: HTMLVideoElement;
const rejeicoes: unknown[] = [];
const aoRejeitar = (e: unknown) => { rejeicoes.push(e); };

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    rejeicoes.length = 0;
    process.on('unhandledRejection', aoRejeitar);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(<Palco />); });
    video = container.querySelector('video') as HTMLVideoElement;
});

afterEach(() => {
    process.off('unhandledRejection', aoRejeitar);
    act(() => { root.unmount(); });
    container.remove();
});

const proximoTurno = () => new Promise(r => setTimeout(r, 0));

describe('useVideoPlayer: promessas recusadas (#N101)', () => {
    it('play() recusado não gera rejeição solta e o estado não vira "tocando"', async () => {
        Object.defineProperty(video, 'paused', { configurable: true, value: true });
        video.play = vi.fn(() => Promise.reject(new DOMException('abort', 'AbortError')));
        act(() => { atual.h!.controls.togglePlay(); });
        await proximoTurno();
        expect(video.play).toHaveBeenCalledTimes(1);
        expect(rejeicoes).toHaveLength(0);
        expect(atual.h!.state.playing).toBe(false);
    });

    it('togglePlay decide pelo `paused` do elemento, mesmo com o estado atrasado', () => {
        Object.defineProperty(video, 'paused', { configurable: true, value: false });
        video.pause = vi.fn();
        video.play = vi.fn(() => Promise.resolve());
        act(() => { atual.h!.controls.togglePlay(); });
        expect(video.pause).toHaveBeenCalledTimes(1);
        expect(video.play).not.toHaveBeenCalled();
    });

    it('requestFullscreen recusado não gera rejeição solta', async () => {
        const pai = video.parentElement as HTMLElement;
        pai.requestFullscreen = vi.fn(() => Promise.reject(new TypeError('negado')));
        act(() => { atual.h!.controls.toggleFullscreen(); });
        await proximoTurno();
        expect(pai.requestFullscreen).toHaveBeenCalledTimes(1);
        expect(rejeicoes).toHaveLength(0);
    });
});
