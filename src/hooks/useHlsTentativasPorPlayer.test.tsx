import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * As falhas eram contadas por FONTE: a prévia do canal que falhava uma vez
 * deixava o contador em 1, e a PRIMEIRA falha do player principal já valia como
 * segunda — trocava de qualidade sem tentar de novo.
 */

interface HlsDeTeste { fonte: string; retomadas: number; falhar: () => void }
const criados = vi.hoisted(() => [] as HlsDeTeste[]);

vi.mock('hls.js', () => {
    class HlsFalso implements HlsDeTeste {
        static isSupported() { return true; }
        static Events = { FRAG_BUFFERED: 'f', MANIFEST_PARSED: 'manifest', ERROR: 'e' };
        static ErrorTypes = { NETWORK_ERROR: 'n', MEDIA_ERROR: 'm' };
        bandwidthEstimate = Number.NaN;
        fonte = '';
        retomadas = 0;
        private aoErrar: (e: string, d: unknown) => void = () => undefined;
        constructor() { criados.push(this); }
        on(evento: string, cb: (e: string, d: unknown) => void) { if (evento === 'e') this.aoErrar = cb; }
        falhar = () => this.aoErrar('e', { fatal: true, type: 'n' });
        loadSource(fonte: string) { this.fonte = fonte; }
        attachMedia() { /* sem mídia */ }
        startLoad() { this.retomadas += 1; }
        recoverMediaError() { /* idem */ }
        destroy() { /* idem */ }
    }
    return { default: HlsFalso };
});

import { useHls } from './useHls';

const CANAL = 'http://prov.tv/live/u/p/7.m3u8';

function Player({ video, aoDesistir }: { video: HTMLVideoElement; aoDesistir: () => void }) {
    const videoRef = useRef<HTMLVideoElement | null>(video);
    useHls({ src: CANAL, videoRef, onStreamError: aoDesistir });
    return null;
}

describe('useHls: as tentativas são de cada player, não da fonte', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.useFakeTimers();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        criados.length = 0;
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

    it('a falha da prévia não gasta a tentativa do player principal', () => {
        const desistiu = vi.fn();
        act(() => {
            root.render(
                <>
                    <Player video={document.createElement('video')} aoDesistir={() => undefined} />
                    <Player video={document.createElement('video')} aoDesistir={desistiu} />
                </>
            );
        });
        const [previa, principal] = criados;
        expect([previa.fonte, principal.fonte]).toEqual([CANAL, CANAL]);

        previa.falhar();
        principal.falhar();
        expect(principal.retomadas).toBe(1);
        expect(desistiu).not.toHaveBeenCalled();

        principal.falhar();
        expect(desistiu).toHaveBeenCalledTimes(1);
    });

    it('voltar a tocar zera as falhas do próprio player', () => {
        const desistiu = vi.fn();
        const video = document.createElement('video');
        act(() => { root.render(<Player video={video} aoDesistir={desistiu} />); });
        const [hls] = criados;

        hls.falhar();
        video.dispatchEvent(new Event('playing'));
        hls.falhar();
        expect(hls.retomadas).toBe(2);
        expect(desistiu).not.toHaveBeenCalled();
    });
});
