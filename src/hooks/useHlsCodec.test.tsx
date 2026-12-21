import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * N040 — a preferência de codec fixava `hls.currentLevel`, o que desliga o ABR.
 * Agora o hook só retira da lista os níveis dos outros codecs (`removeLevel`)
 * e nunca escreve em `currentLevel`.
 */

const estado = vi.hoisted(() => ({
    removidos: [] as number[],
    currentLevelEscrito: false,
    manifesto: undefined as undefined | ((e: string, d: unknown) => void),
}));

vi.mock('hls.js', () => {
    class HlsFalso {
        static isSupported() { return true; }
        static Events = { FRAG_BUFFERED: 'f', MANIFEST_PARSED: 'manifest', ERROR: 'e' };
        static ErrorTypes = { NETWORK_ERROR: 'n', MEDIA_ERROR: 'm' };
        bandwidthEstimate = Number.NaN;
        abrEwmaDefaultEstimate = 5_000_000;
        set currentLevel(_v: number) { estado.currentLevelEscrito = true; }
        on(evento: string, cb: (e: string, d: unknown) => void) { if (evento === 'manifest') estado.manifesto = cb; }
        removeLevel(i: number) { estado.removidos.push(i); }
        loadSource() { /* sem rede */ }
        attachMedia() { /* sem mídia */ }
        startLoad() { /* idem */ }
        recoverMediaError() { /* idem */ }
        destroy() { /* idem */ }
    }
    return { default: HlsFalso };
});

import { useHls } from './useHls';
import { playbackService } from '../services/playbackService';
import { indicesParaRemover } from './codecPreferido';

const NIVEIS = [
    { codecSet: 'avc1' },
    { codecSet: 'hvc1' },
    { codecSet: 'avc1' },
    { codecSet: 'hvc1' },
];

describe('indicesParaRemover', () => {
    it('remove os níveis de outros codecs, do fim para o começo', () => {
        expect(indicesParaRemover(NIVEIS, 'h265')).toEqual([2, 0]);
        expect(indicesParaRemover(NIVEIS, 'h264')).toEqual([3, 1]);
    });
    it('não mexe em nada com auto, codec desconhecido, nível único ou nenhum casando', () => {
        expect(indicesParaRemover(NIVEIS, 'auto')).toEqual([]);
        expect(indicesParaRemover(NIVEIS, 'av1')).toEqual([]);
        expect(indicesParaRemover([{ codecSet: 'avc1' }], 'h265')).toEqual([]);
        expect(indicesParaRemover(NIVEIS, 'vp9')).toEqual([]);
    });
});

describe('useHls: preferência de codec mantém o ABR (N040)', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.useFakeTimers();
        vi.setSystemTime(Date.UTC(2031, 0, 1));
        estado.removidos.length = 0;
        estado.currentLevelEscrito = false;
        estado.manifesto = undefined;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => { root.unmount(); });
        container.remove();
        act(() => { vi.advanceTimersByTime(11_000); });
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('retira os níveis do outro codec e NÃO fixa currentLevel', () => {
        vi.spyOn(playbackService, 'getConfig').mockReturnValue({
            ...playbackService.getConfig(),
            videoCodec: 'h265',
        });
        function Player({ video }: { video: HTMLVideoElement }) {
            const videoRef = useRef<HTMLVideoElement | null>(video);
            useHls({ src: 'http://prov.tv/live/u/p/1.m3u8', videoRef, onStreamError: () => undefined });
            return null;
        }
        act(() => { root.render(<Player video={document.createElement('video')} />); });

        estado.manifesto?.('manifest', { levels: NIVEIS });

        expect(estado.removidos).toEqual([2, 0]);
        expect(estado.currentLevelEscrito).toBe(false);
    });
});
