/**
 * Pure helpers for remembering the MPV audio/subtitle track choice per
 * content (movie or series), per profile. Preferences store the LANGUAGE
 * (not the track id) so they survive across episodes of the same series,
 * whose track ids may differ per file.
 */

import { lerMapaDePrefs, gravarNoMapaDePrefs } from './mapaDePrefs';

export interface MpvTrackLike {
    id: number;
    type: 'audio' | 'sub';
    lang: string | null;
    title: string | null;
}

export interface TrackPref {
    /** Preferred audio language (lowercase) or null when never chosen. */
    audioLang: string | null;
    /** Preferred subtitle language, 'off' for explicitly disabled, null = never chosen. */
    subLang: string | 'off' | null;
}

/** Stable key for the content a preference belongs to. */
export function trackPrefKey(movieId?: string, seriesId?: string): string | null {
    if (seriesId) return `s:${seriesId}`;
    if (movieId) return `m:${movieId}`;
    return null;
}

/** Chave do mapa de faixas lembradas, por perfil (a mesma para o mpv e o player interno). */
export function trackPrefsStorageKey(profileId?: string | null): string {
    return `neostream_mpv_tracks_${profileId ?? 'default'}`;
}

// Idioma → todas as grafias que aparecem em faixas: ISO 639-1, 639-2/B e /T,
// e o nome por extenso (com e sem acento). Tabela fechada de propósito: o que
// não está aqui só casa por igualdade exata, nunca por "parecido" — "por" não
// pode virar "portugal" nem "es" casar com "esperanto".
const GRAFIAS_DE_IDIOMA: Record<string, string[]> = {
    pt: ['pt', 'por', 'pob', 'portuguese', 'portugues', 'portuguesa'],
    en: ['en', 'eng', 'english', 'ingles'],
    es: ['es', 'spa', 'esl', 'spanish', 'espanol', 'espanhol', 'castellano', 'castelhano'],
    fr: ['fr', 'fra', 'fre', 'french', 'frances', 'francais'],
    de: ['de', 'deu', 'ger', 'german', 'alemao', 'deutsch'],
    it: ['it', 'ita', 'italian', 'italiano'],
    ja: ['ja', 'jpn', 'japanese', 'japones'],
    ko: ['ko', 'kor', 'korean', 'coreano'],
    zh: ['zh', 'zho', 'chi', 'chinese', 'chines', 'mandarin', 'cantonese'],
    ru: ['ru', 'rus', 'russian', 'russo'],
    ar: ['ar', 'ara', 'arabic', 'arabe'],
    hi: ['hi', 'hin', 'hindi'],
    tr: ['tr', 'tur', 'turkish', 'turco'],
    pl: ['pl', 'pol', 'polish', 'polones'],
    nl: ['nl', 'nld', 'dut', 'dutch', 'holandes'],
};

const SEM_ACENTO = /[\u0300-\u036f]/g;

/** Código canônico do idioma ('pt', 'en'…) ou null se a grafia não é conhecida. */
function idiomaCanonico(valor: string | null | undefined): string | null {
    const limpo = (valor ?? '').normalize('NFD').replace(SEM_ACENTO, '').toLowerCase();
    const partes = limpo.split(/[^a-z]+/).filter(Boolean);
    for (const [indice, parte] of partes.entries()) {
        for (const [codigo, grafias] of Object.entries(GRAFIAS_DE_IDIOMA)) {
            if (!grafias.includes(parte)) continue;
            // Código de 2 letras só vale na 1ª posição ("pt-BR", "en"): no meio de
            // um texto ("Áudio de Portugal") "de" é preposição, não alemão.
            if (parte.length === 2 && indice > 0) continue;
            return codigo;
        }
    }
    return null;
}

/**
 * Duas grafias de idioma ("pt", "por", "pt-BR", "Português") são o mesmo
 * idioma? Conhecidos comparam pelo código canônico; desconhecidos, só se
 * forem idênticos. Vazio nunca casa.
 */
export function mesmoIdioma(a: string | null | undefined, b: string | null | undefined): boolean {
    const x = (a ?? '').trim().toLowerCase();
    const y = (b ?? '').trim().toLowerCase();
    if (!x || !y) return false;
    if (x === y) return true;
    const cx = idiomaCanonico(x);
    return cx !== null && cx === idiomaCanonico(y);
}

/** Índice da faixa de áudio HLS (`lang`/`name`) que casa com o idioma lembrado, ou -1. */
export function indiceDaFaixaHlsPreferida(
    faixas: ReadonlyArray<{ lang?: string; name?: string }>,
    audioLang: string | null | undefined
): number {
    if (!audioLang) return -1;
    return faixas.findIndex(f => mesmoIdioma(f.lang, audioLang) || mesmoIdioma(f.name, audioLang));
}

/** Normalized language of a track (falls back to title, lowercased). */
export function trackLang(track: MpvTrackLike): string | null {
    return (track.lang || track.title || '').toLowerCase() || null;
}

/**
 * Given the file's tracks and a saved preference, decide which selections to
 * apply. Returns only the fields that should change (undefined = leave as-is).
 */
export function choosePreferredTracks(
    tracks: MpvTrackLike[],
    pref: TrackPref | null | undefined
): { audioId?: number; subtitleId?: number | null } {
    if (!pref) return {};
    const result: { audioId?: number; subtitleId?: number | null } = {};

    if (pref.audioLang) {
        const audio = tracks.find(t => t.type === 'audio' && mesmoIdioma(trackLang(t), pref.audioLang));
        if (audio) result.audioId = audio.id;
    }

    if (pref.subLang === 'off') {
        result.subtitleId = null;
    } else if (pref.subLang) {
        const sub = tracks.find(t => t.type === 'sub' && mesmoIdioma(trackLang(t), pref.subLang));
        if (sub) result.subtitleId = sub.id;
    }

    return result;
}

const ehTrackPref = (valor: unknown): valor is TrackPref =>
    !!valor && typeof valor === 'object' && !Array.isArray(valor);

/** Preferencia salva deste conteudo no mapa `storageKey` (null se nao ha). */
export function lerTrackPref(storageKey: string, contentKey: string): TrackPref | null {
    return lerMapaDePrefs(storageKey, ehTrackPref)[contentKey] ?? null;
}

/** Mescla `patch` na preferencia do conteudo; o mapa tem teto (#N151). */
export function gravarTrackPref(storageKey: string, contentKey: string, patch: Partial<TrackPref>): void {
    const atual = lerTrackPref(storageKey, contentKey);
    gravarNoMapaDePrefs(storageKey, ehTrackPref, contentKey, { audioLang: null, subLang: null, ...atual, ...patch });
}
