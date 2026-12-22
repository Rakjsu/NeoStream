// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { LIMITE_DE_PREFS, chaveDeConteudo, limitarMapaDePrefs } from './mapaDePrefs';
import { aspectPrefs } from './aspectPrefs';
import { subtitleSyncPrefs } from './subtitleSyncPrefs';
import { gravarTrackPref, lerTrackPref } from './mpvTrackPrefs';

/** #N151 — preferencias por conteudo ganham teto; a mais antiga sai. */
beforeEach(() => localStorage.clear());

describe('mapaDePrefs', () => {
    it('chave tipo:id com tipo padrao movie', () => {
        expect(chaveDeConteudo('live', '1')).toBe('live:1');
        expect(chaveDeConteudo(undefined, '1')).toBe('movie:1');
        expect(chaveDeConteudo('live', null)).toBeNull();
    });

    it('limitarMapaDePrefs descarta as primeiras (mais antigas)', () => {
        expect(limitarMapaDePrefs({ a: 1, b: 2, c: 3 }, 2)).toEqual({ b: 2, c: 3 });
        expect(limitarMapaDePrefs({ a: 1 }, 2)).toEqual({ a: 1 });
    });

    it('aspecto: passa do teto e a mais antiga some, a mais nova fica', () => {
        for (let i = 0; i < LIMITE_DE_PREFS + 5; i++) aspectPrefs.set(`movie:${i}`, 'zoom');
        expect(Object.keys(JSON.parse(localStorage.getItem('neostream_aspect_prefs')!))).toHaveLength(LIMITE_DE_PREFS);
        expect(aspectPrefs.get('movie:0')).toBeNull();
        expect(aspectPrefs.get(`movie:${LIMITE_DE_PREFS + 4}`)).toBe('zoom');
    });

    it('mexer de novo num conteudo o torna o mais novo', () => {
        for (let i = 0; i < LIMITE_DE_PREFS; i++) aspectPrefs.set(`movie:${i}`, 'zoom');
        aspectPrefs.set('movie:0', 'stretch'); // reavivado
        aspectPrefs.set('movie:novo', 'zoom'); // estoura: sai a movie:1, nao a movie:0
        expect(aspectPrefs.get('movie:0')).toBe('stretch');
        expect(aspectPrefs.get('movie:1')).toBeNull();
    });

    it('preferencias ja salvas continuam lidas', () => {
        localStorage.setItem('neostream_aspect_prefs', '{"live:1":"original"}');
        localStorage.setItem('neostream_subtitle_sync', '{"series:9":-2.5}');
        localStorage.setItem('neostream_mpv_tracks_x', '{"s:7":{"audioLang":"por","subLang":"off"}}');
        expect(aspectPrefs.get('live:1')).toBe('original');
        expect(subtitleSyncPrefs.get('series:9')).toBe(-2.5);
        expect(lerTrackPref('neostream_mpv_tracks_x', 's:7')).toEqual({ audioLang: 'por', subLang: 'off' });
    });

    it('legenda e faixas do mpv tambem respeitam o teto', () => {
        for (let i = 0; i < LIMITE_DE_PREFS + 3; i++) {
            subtitleSyncPrefs.set(`movie:${i}`, 1.5);
            gravarTrackPref('neostream_mpv_tracks_x', `m:${i}`, { audioLang: 'eng' });
        }
        expect(Object.keys(JSON.parse(localStorage.getItem('neostream_subtitle_sync')!))).toHaveLength(LIMITE_DE_PREFS);
        expect(Object.keys(JSON.parse(localStorage.getItem('neostream_mpv_tracks_x')!))).toHaveLength(LIMITE_DE_PREFS);
        expect(subtitleSyncPrefs.get('movie:0')).toBe(0);
        expect(lerTrackPref('neostream_mpv_tracks_x', 'm:0')).toBeNull();
    });

    it('gravarTrackPref mescla o patch com o que ja existe', () => {
        gravarTrackPref('k', 's:1', { audioLang: 'por' });
        gravarTrackPref('k', 's:1', { subLang: 'eng' });
        expect(lerTrackPref('k', 's:1')).toEqual({ audioLang: 'por', subLang: 'eng' });
    });
});
