import { describe, it, expect } from 'vitest';
import { trackPrefKey, trackLang, choosePreferredTracks, mesmoIdioma, indiceDaFaixaHlsPreferida, type MpvTrackLike } from './mpvTrackPrefs';

const tracks: MpvTrackLike[] = [
    { id: 1, type: 'audio', lang: 'pt', title: 'Português' },
    { id: 2, type: 'audio', lang: 'en', title: 'English' },
    { id: 1, type: 'sub', lang: 'pt', title: null },
    { id: 2, type: 'sub', lang: null, title: 'Español' },
];

describe('trackPrefKey', () => {
    it('prefers the series key and falls back to movie', () => {
        expect(trackPrefKey(undefined, '301')).toBe('s:301');
        expect(trackPrefKey('204', undefined)).toBe('m:204');
        expect(trackPrefKey('204', '301')).toBe('s:301');
        expect(trackPrefKey()).toBeNull();
    });
});

describe('trackLang', () => {
    it('uses lang, falls back to title, lowercased', () => {
        expect(trackLang({ id: 1, type: 'audio', lang: 'PT', title: null })).toBe('pt');
        expect(trackLang({ id: 2, type: 'sub', lang: null, title: 'Español' })).toBe('español');
        expect(trackLang({ id: 3, type: 'sub', lang: null, title: null })).toBeNull();
    });
});

describe('choosePreferredTracks', () => {
    it('matches audio and subtitle by language', () => {
        expect(choosePreferredTracks(tracks, { audioLang: 'en', subLang: 'pt' }))
            .toEqual({ audioId: 2, subtitleId: 1 });
    });

    it('"off" disables subtitles explicitly', () => {
        expect(choosePreferredTracks(tracks, { audioLang: null, subLang: 'off' }))
            .toEqual({ subtitleId: null });
    });

    it('leaves selections alone when nothing matches or no pref', () => {
        expect(choosePreferredTracks(tracks, { audioLang: 'ja', subLang: null })).toEqual({});
        expect(choosePreferredTracks(tracks, null)).toEqual({});
        expect(choosePreferredTracks(tracks, undefined)).toEqual({});
    });

    it('matches subtitle by title when lang is missing', () => {
        expect(choosePreferredTracks(tracks, { audioLang: null, subLang: 'español' }))
            .toEqual({ subtitleId: 2 });
    });
});

describe('mesmoIdioma (o mesmo idioma em grafias diferentes)', () => {
    it('casa ISO 639-1, 639-2 e nome por extenso, com ou sem região e acento', () => {
        for (const grafia of ['pt', 'por', 'pt-BR', 'pt_br', 'Português', 'Portugues (Brasil)', 'portuguese']) {
            expect(mesmoIdioma(grafia, 'pt'), grafia).toBe(true);
        }
        expect(mesmoIdioma('eng', 'English')).toBe(true);
        expect(mesmoIdioma('spa', 'es')).toBe(true);
    });

    it('não confunde idiomas diferentes', () => {
        expect(mesmoIdioma('pt', 'es')).toBe(false);
        expect(mesmoIdioma('por', 'spa')).toBe(false);
        expect(mesmoIdioma('Áudio de Portugal', 'de')).toBe(false);
        expect(mesmoIdioma('en', 'eng-commentary-fr')).toBe(true); // 1º idioma reconhecido manda
        expect(mesmoIdioma('fr', 'eng-commentary-fr')).toBe(false);
    });

    it('desconhecidos só casam se idênticos; vazio nunca casa', () => {
        expect(mesmoIdioma('xx', 'xx')).toBe(true);
        expect(mesmoIdioma('xx', 'yy')).toBe(false);
        expect(mesmoIdioma('', '')).toBe(false);
        expect(mesmoIdioma(null, 'pt')).toBe(false);
    });
});

describe('o mesmo idioma vale entre o mpv ("por") e o HLS ("pt")', () => {
    it('choosePreferredTracks acha a faixa mesmo com grafia diferente da salva', () => {
        const faixas = [
            { id: 1, type: 'audio' as const, lang: 'eng', title: null },
            { id: 2, type: 'audio' as const, lang: 'por', title: null },
        ];
        expect(choosePreferredTracks(faixas, { audioLang: 'pt', subLang: null })).toEqual({ audioId: 2 });
    });

    it('indiceDaFaixaHlsPreferida olha lang e name; sem preferência ou sem faixa devolve -1', () => {
        const hls = [{ lang: 'en', name: 'English' }, { lang: undefined, name: 'Português' }];
        expect(indiceDaFaixaHlsPreferida(hls, 'por')).toBe(1);
        expect(indiceDaFaixaHlsPreferida(hls, 'en')).toBe(0);
        expect(indiceDaFaixaHlsPreferida(hls, 'ja')).toBe(-1);
        expect(indiceDaFaixaHlsPreferida(hls, null)).toBe(-1);
    });
});
