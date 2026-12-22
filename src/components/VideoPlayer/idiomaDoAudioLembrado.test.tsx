import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * 🔊 O player padrão lembra o idioma do áudio por filme/série e por perfil, no
 * MESMO mapa do MPV (e sem apagar a legenda lembrada do mesmo conteúdo).
 *
 * O `VideoPlayer` é montado de verdade; só o `useHls` sai (jsdom não toca
 * mídia) e devolve um hls falso com duas faixas. O menu de ajustes é aberto
 * pelo clique e a faixa é escolhida pelo botão, como a pessoa faria.
 */

const hlsFalso = vi.hoisted(() => ({
    audioTracks: [{ lang: 'en', name: 'English' }, { lang: 'pt', name: 'Português' }],
    audioTrack: 0,
}));
// Ref ESTAVEL, como o real: um objeto novo a cada render refaria o efeito das faixas sem parar.
const refFalsa = vi.hoisted(() => ({ current: null as unknown }));
const opcoes = vi.hoisted(() => ({ ultima: undefined as undefined | {
    audioLangPreferido?: () => string | null;
    onAudioTracksChange?: () => void;
} }));

vi.mock('../../hooks/useHls', () => ({
    useHls: (o: NonNullable<typeof opcoes.ultima>) => { if (o.audioLangPreferido) opcoes.ultima = o; /* o preview de miniatura tambem usa useHls, sem estas opcoes */ refFalsa.current = hlsFalso; return refFalsa; },
}));

import pt from '../../locales/ui/pt.json';
import en from '../../locales/ui/en.json';
import es from '../../locales/ui/es.json';
import { VideoPlayer } from './VideoPlayer';
import { lerTrackPref, trackPrefsStorageKey } from '../../utils/mpvTrackPrefs';

const CHAVE = trackPrefsStorageKey('default');

let container: HTMLDivElement;
let root: Root;
let penduramosPonte = false;

function montar(props: Record<string, unknown>) {
    act(() => { root.render(<VideoPlayer src="http://prov.tv/movie/1.m3u8" title="Filme" {...props} />); });
}
const abrirAjustes = () => act(() => {
    (container.querySelector('.settings-btn') as HTMLButtonElement).click();
});
// So a secao de audio do menu (o mesmo texto de idioma aparece em outras secoes).
const ROTULOS_DE_AUDIO = new Set([pt.player.audioTrack, en.player.audioTrack, es.player.audioTrack]);
const opcoesDeAudio = () => {
    const secao = [...container.querySelectorAll('.settings-section')]
        .find(el => ROTULOS_DE_AUDIO.has(el.querySelector('.settings-label')?.textContent ?? ''));
    if (!secao) throw new Error('secao de audio nao achada');
    return [...secao.querySelectorAll('.settings-option')] as HTMLButtonElement[];
};

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    hlsFalso.audioTrack = 0;
    opcoes.ultima = undefined;
    // O player conversa com o main pela ponte do preload; o jsdom nao tem.
    const w = window as unknown as { ipcRenderer?: unknown };
    penduramosPonte = !w.ipcRenderer;
    if (penduramosPonte) w.ipcRenderer = { invoke: vi.fn().mockResolvedValue(undefined), on: vi.fn(), off: vi.fn(), send: vi.fn() };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    if (penduramosPonte) delete (window as unknown as { ipcRenderer?: unknown }).ipcRenderer;
});

describe('idioma do áudio lembrado no player padrão', () => {
    it('escolher a faixa grava o idioma do filme e mantém a legenda já lembrada', () => {
        localStorage.setItem(CHAVE, JSON.stringify({ 'm:42': { audioLang: null, subLang: 'es' } }));
        montar({ contentType: 'movie', prefsMovieId: '42' });
        abrirAjustes();
        act(() => { opcoesDeAudio()[1].click(); });

        expect(lerTrackPref(CHAVE, 'm:42')).toEqual({ audioLang: 'pt', subLang: 'es' });
    });

    it('série vale pela série toda (chave s:), e o hls lê a preferência na hora do evento', () => {
        montar({ contentType: 'series', prefsSeriesId: '7', seasonNumber: 1, episodeNumber: 3 });
        abrirAjustes();
        act(() => { opcoesDeAudio()[1].click(); });

        expect(lerTrackPref(CHAVE, 's:7')?.audioLang).toBe('pt');
        expect(opcoes.ultima?.audioLangPreferido?.()).toBe('pt');
    });

    it('canal ao vivo não lembra nada', () => {
        montar({ contentType: 'live', prefsMovieId: '42' });
        abrirAjustes();
        act(() => { opcoesDeAudio()[1].click(); });

        expect(localStorage.getItem(CHAVE)).toBeNull();
        expect(opcoes.ultima?.audioLangPreferido?.()).toBeNull();
    });

    it('o menu aberto mostra a faixa certa como ativa quando o hls troca por causa da preferência', () => {
        montar({ contentType: 'movie', prefsMovieId: '42' });
        abrirAjustes();
        expect(opcoesDeAudio()[0].className).toContain('active');

        hlsFalso.audioTrack = 1; // o hls aplicou a lembrada
        act(() => { opcoes.ultima?.onAudioTracksChange?.(); });

        expect(opcoesDeAudio()[1].className).toContain('active');
        expect(opcoesDeAudio()[0].className).not.toContain('active');
    });
});
