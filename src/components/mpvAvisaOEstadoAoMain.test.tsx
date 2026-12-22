/**
 * O MPV tem que contar ao processo principal que há um filme tocando
 * (`media:state`), com o mesmo contrato do player interno.
 *
 * Sem isso o main achava que não havia vídeo: o atualizador (com "instalar
 * sozinho") reiniciava o app no meio do filme no MPV, e a bandeja, a miniatura
 * da taskbar e o controle web não viam nada. O componente é montado DE VERDADE
 * (react-dom/client + act); o `ipcRenderer` falso guarda cada `send`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mpvEstado = { paused: false, falha: false };

vi.mock('../services/mpvService', () => ({
    mpvService: {
        play: vi.fn(async () => (mpvEstado.falha ? { success: false, reason: 'not-found' } : { success: true })),
        stop: vi.fn(async () => undefined),
        getStatus: vi.fn(async () => ({
            running: true,
            timePos: 10,
            duration: 3600,
            paused: mpvEstado.paused,
            eofReached: false,
            volume: 100,
            fullscreen: false,
            tracks: [],
            audioTrackId: null,
            subtitleTrackId: null,
        })),
        pause: vi.fn(async () => undefined),
        resume: vi.fn(async () => undefined),
        seek: vi.fn(async () => undefined),
        setVolume: vi.fn(async () => undefined),
        setFullscreen: vi.fn(async () => undefined),
        setAspect: vi.fn(async () => undefined),
        setAudioTrack: vi.fn(async () => undefined),
        setSubtitleTrack: vi.fn(async () => undefined),
        addSubtitle: vi.fn(async () => true),
        addSubtitleFile: vi.fn(async () => true),
        adjustSubtitleDelay: vi.fn(async () => undefined),
    },
}));

import MpvPlayerView from './MpvPlayerView';

declare global {
    var IS_REACT_ACT_ENVIRONMENT: boolean;
}

type Estado = { hasMedia: boolean; playing: boolean; title: string };

let container: HTMLDivElement;
let root: Root;
let enviados: Estado[];
let ipcOriginal: unknown;

async function avancar(ms: number) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
}

async function esperar(cond: () => boolean) {
    for (let i = 0; i < 40 && !cond(); i++) await avancar(250);
    expect(cond()).toBe(true);
}

const ultimo = () => enviados[enviados.length - 1];

function renderizar(title: string, onFallback: () => void = () => { }) {
    return act(async () => {
        root.render(
            <MpvPlayerView
                streamUrl="http://exemplo/movie/42.mkv"
                title={title}
                isLive={false}
                movieId="42"
                movieName={title}
                contentId="42"
                contentType="movie"
                onClose={() => { }}
                onFallback={onFallback}
            />
        );
    });
}

describe('MPV avisa o estado ao processo principal', () => {
    beforeEach(() => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        localStorage.clear();
        mpvEstado.paused = false;
        mpvEstado.falha = false;
        enviados = [];
        ipcOriginal = (window as unknown as { ipcRenderer?: unknown }).ipcRenderer;
        const ipcFalso = {
            send: (canal: string, estado: Estado) => { if (canal === 'media:state') enviados.push(estado); },
            on: vi.fn(),
            off: vi.fn(),
            invoke: vi.fn(async () => undefined),
        };
        Object.defineProperty(window, 'ipcRenderer', { value: ipcFalso, configurable: true, writable: true });
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.useRealTimers();
        Object.defineProperty(window, 'ipcRenderer', { value: ipcOriginal, configurable: true, writable: true });
        globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    });

    it('ao abrir diz que há mídia tocando, com o título', async () => {
        await renderizar('Filme A');
        await esperar(() => enviados.length > 0);
        expect(ultimo()).toEqual({ hasMedia: true, playing: true, title: 'Filme A' });
    });

    it('pausar e retomar no mpv muda o `playing`', async () => {
        await renderizar('Filme A');
        await esperar(() => enviados.length > 0);

        mpvEstado.paused = true;
        await esperar(() => ultimo().playing === false);
        expect(ultimo()).toEqual({ hasMedia: true, playing: false, title: 'Filme A' });

        mpvEstado.paused = false;
        await esperar(() => ultimo().playing === true);
        expect(ultimo().hasMedia).toBe(true);
    });

    it('trocar de título (próximo episódio na mesma instância) atualiza o título', async () => {
        await renderizar('Ep 1');
        await esperar(() => enviados.length > 0);
        await renderizar('Ep 2');
        await esperar(() => ultimo().title === 'Ep 2');
        expect(ultimo().hasMedia).toBe(true);
    });

    it('fechar a tela manda hasMedia false', async () => {
        await renderizar('Filme A');
        await esperar(() => enviados.length > 0);
        await act(async () => { root.unmount(); });
        expect(ultimo()).toEqual({ hasMedia: false, playing: false, title: '' });
        root = createRoot(container);
    });

    it('mpv que não sobe (queda para o player interno) não manda nada, nem o false do desmonte', async () => {
        mpvEstado.falha = true;
        const queda = vi.fn();
        await renderizar('Filme A', queda);
        await esperar(() => queda.mock.calls.length > 0);
        await act(async () => { root.unmount(); });
        expect(enviados).toEqual([]);
        root = createRoot(container);
    });
});
