import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * O idioma de áudio lembrado é reaplicado quando o manifesto HLS traz as
 * faixas (AUDIO_TRACKS_UPDATED), inclusive num hls recriado (troca de fonte).
 * O hls.js sai de cena: o falso guarda os ouvintes e tem `audioTrack` com setter.
 */

type Faixa = { lang?: string; name: string };

const estado = vi.hoisted(() => ({
    instancias: [] as Array<{
        audioTracks: Array<{ lang?: string; name: string }>;
        audioTrack: number;
        ouvintes: Record<string, () => void>;
    }>,
}));

vi.mock('hls.js', () => {
    class HlsFalso {
        static isSupported() { return true; }
        static Events = {
            FRAG_BUFFERED: 'f', MANIFEST_PARSED: 'manifest', ERROR: 'e',
            AUDIO_TRACKS_UPDATED: 'tracks', AUDIO_TRACK_SWITCHED: 'switched',
        };
        static ErrorTypes = { NETWORK_ERROR: 'n', MEDIA_ERROR: 'm' };
        bandwidthEstimate = Number.NaN;
        abrEwmaDefaultEstimate = 5_000_000;
        audioTracks: Faixa[] = [];
        audioTrack = 0;
        ouvintes: Record<string, () => void> = {};
        constructor() { estado.instancias.push(this); }
        on(evento: string, cb: () => void) { this.ouvintes[evento] = cb; }
        removeLevel() { /* sem níveis */ }
        loadSource() { /* sem rede */ }
        attachMedia() { /* sem mídia */ }
        startLoad() { /* idem */ }
        recoverMediaError() { /* idem */ }
        destroy() { /* idem */ }
    }
    return { default: HlsFalso };
});

import { useHls } from './useHls';

const FAIXAS: Faixa[] = [{ lang: 'en', name: 'English' }, { lang: 'pt', name: 'Português' }];

function Player({ src, pref, avisos }: { src: string; pref: string | null; avisos?: () => void }) {
    const videoRef = useRef<HTMLVideoElement | null>(document.createElement('video'));
    useHls({
        src, videoRef, onStreamError: () => undefined,
        audioLangPreferido: () => pref, onAudioTracksChange: avisos,
    });
    return null;
}

/** Simula o manifesto: o hls ganha as faixas e dispara o evento. */
function manifestoChega(i: number, faixas: Faixa[]) {
    const hls = estado.instancias[i];
    hls.audioTracks = faixas;
    act(() => { hls.ouvintes['tracks']?.(); });
    return hls;
}

describe('useHls reaplica o idioma de áudio lembrado', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.useFakeTimers();
        vi.setSystemTime(Date.UTC(2031, 0, 1));
        estado.instancias.length = 0;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => { root.unmount(); });
        container.remove();
        act(() => { vi.advanceTimersByTime(11_000); });
        vi.useRealTimers();
    });

    const montar = (src: string, pref: string | null, avisos?: () => void) =>
        act(() => { root.render(<Player src={src} pref={pref} avisos={avisos} />); });

    it('com preferência (grafia diferente) e faixa correspondente, ela vira a ativa', () => {
        montar('http://prov.tv/a.m3u8', 'por');
        const hls = manifestoChega(0, FAIXAS);
        expect(hls.audioTrack).toBe(1);
    });

    it('sem preferência, ou sem faixa correspondente, nada muda', () => {
        montar('http://prov.tv/a.m3u8', null);
        expect(manifestoChega(0, FAIXAS).audioTrack).toBe(0);

        montar('http://prov.tv/b.m3u8', 'ja');
        act(() => { vi.advanceTimersByTime(600); });
        expect(manifestoChega(estado.instancias.length - 1, FAIXAS).audioTrack).toBe(0);
    });

    it('fonte nova recria o hls e a preferência vale de novo', () => {
        montar('http://prov.tv/ep1.m3u8', 'pt');
        expect(manifestoChega(0, FAIXAS).audioTrack).toBe(1);

        montar('http://prov.tv/ep2.m3u8', 'pt');
        expect(estado.instancias.length).toBe(2);
        expect(manifestoChega(1, FAIXAS).audioTrack).toBe(1);
    });

    it('avisa a tela quando as faixas mudam (para o menu aberto reler)', () => {
        const avisos = vi.fn();
        montar('http://prov.tv/a.m3u8', 'pt', avisos);
        manifestoChega(0, FAIXAS);
        expect(avisos).toHaveBeenCalledTimes(1);
        act(() => { estado.instancias[0].ouvintes['switched']?.(); });
        expect(avisos).toHaveBeenCalledTimes(2);
    });
});
