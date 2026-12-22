// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAmbientLight } from './useAmbientLight';

/** #N111 — no primeiro SecurityError o laco para; novo src tenta de novo. */
const video = document.createElement('video');
let src = 'http://a/1.m3u8';
Object.defineProperty(video, 'currentSrc', { configurable: true, get: () => src });
Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 });
const ref = createRef<HTMLVideoElement>();
(ref as { current: HTMLVideoElement | null }).current = video;

let tainted = true;
const drawImage = vi.fn();
const getImageData = vi.fn(() => {
    if (tainted) throw new DOMException('tainted', 'SecurityError');
    return { data: new Uint8ClampedArray(64).fill(100) };
});

function Palco() {
    useAmbientLight(ref, true);
    return null;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    src = 'http://a/1.m3u8';
    tainted = true;
    drawImage.mockClear();
    getImageData.mockClear();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        (() => ({ drawImage, getImageData })) as unknown as HTMLCanvasElement['getContext']
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(<Palco />); });
});

afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('useAmbientLight com video bloqueado (#N111)', () => {
    it('para de desenhar depois do primeiro SecurityError', () => {
        act(() => { vi.advanceTimersByTime(700 * 10); });
        expect(drawImage).toHaveBeenCalledTimes(1);
    });

    it('um src novo volta a tentar', () => {
        act(() => { vi.advanceTimersByTime(700 * 3); });
        expect(drawImage).toHaveBeenCalledTimes(1);
        src = 'http://a/2.m3u8';
        tainted = false;
        act(() => { video.dispatchEvent(new Event('loadstart')); });
        act(() => { vi.advanceTimersByTime(700 * 2); });
        expect(drawImage.mock.calls.length).toBeGreaterThan(1);
    });

    it('o mesmo src recarregando continua parado', () => {
        act(() => { vi.advanceTimersByTime(700 * 2); });
        act(() => { video.dispatchEvent(new Event('loadstart')); });
        act(() => { vi.advanceTimersByTime(700 * 5); });
        expect(drawImage).toHaveBeenCalledTimes(1);
    });
});
