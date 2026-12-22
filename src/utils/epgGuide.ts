// Pure time/layout helpers for the EPG guide grid (Guia de TV).
// Kept dependency-free so they can be unit-tested in isolation.

import { normalizarBase } from './textNormalize';

export const HALF_HOUR_MS = 30 * 60 * 1000;
/** Horizontal pixels per 30-minute slot. */
export const PX_PER_HALF_HOUR = 200;
/** Total 30-min slots in the window: -30min .. +4h from "now floor 30min". */
export const WINDOW_HALF_HOURS = 9;

export interface GuideWindow {
    /** Window start (ms since epoch) */
    start: number;
    /** Window end (ms since epoch, exclusive) */
    end: number;
}

export interface ProgramBlock {
    /** Offset from the timeline origin, px */
    left: number;
    /** Block width, px */
    width: number;
    /** True when the program started before the window (clipped at left edge) */
    clippedStart: boolean;
    /** True when the program ends after the window (clipped at right edge) */
    clippedEnd: boolean;
}

/**
 * Window bounds: floor "now" to the previous 30-min boundary, back up one
 * extra slot (so the current program has context) and span 4.5 hours total.
 */
export function getGuideWindow(now: number = Date.now()): GuideWindow {
    const floored = Math.floor(now / HALF_HOUR_MS) * HALF_HOUR_MS;
    const start = floored - HALF_HOUR_MS;
    return { start, end: start + WINDOW_HALF_HOURS * HALF_HOUR_MS };
}

/** Paging step for the ◀/▶ guide buttons. */
export const WINDOW_SHIFT_MS = 2 * 60 * 60 * 1000;
/** Earliest reachable point relative to "now" (provider EPG holds ~now-24h). */
export const WINDOW_MIN_OFFSET_MS = -12 * 60 * 60 * 1000;
/** Latest reachable point relative to "now" (provider EPG holds ~now+48h). */
export const WINDOW_MAX_OFFSET_MS = 36 * 60 * 60 * 1000;

/**
 * Clamps a window into [now-12h, now+36h], preserving its span and keeping
 * the start on the absolute 30-min lattice (bounds are rounded inward).
 */
export function clampWindow(window: GuideWindow, now: number = Date.now()): GuideWindow {
    const span = window.end - window.start;
    const minStart = Math.ceil((now + WINDOW_MIN_OFFSET_MS) / HALF_HOUR_MS) * HALF_HOUR_MS;
    const maxEnd = Math.floor((now + WINDOW_MAX_OFFSET_MS) / HALF_HOUR_MS) * HALF_HOUR_MS;
    let start = window.start;
    if (start + span > maxEnd) start = maxEnd - span;
    if (start < minStart) start = minStart;
    return { start, end: start + span };
}

/** Shifts the window by deltaMs (e.g. ±WINDOW_SHIFT_MS), clamped to the data range. */
export function shiftWindow(window: GuideWindow, deltaMs: number, now: number = Date.now()): GuideWindow {
    return clampWindow({ start: window.start + deltaMs, end: window.end + deltaMs }, now);
}

/** Minimal program shape the search helper needs. */
export interface GuideProgramLike {
    title: string;
    start: string;
    end: string;
}

export interface ProgramSearchResult {
    /** Channel key (the EPG cache key, i.e. the channel name) */
    channelKey: string;
    title: string;
    /** ISO start (used to page the window to the program) */
    start: string;
    /** Parsed start in ms (for sorting/labels) */
    startMs: number;
}

const LIMITE_TITULOS_DOBRADOS = 20000;
const titulosDobrados = new Map<string, string>();

/** minuscula e sem acento; so muda letras acentuadas, o resto (pontuacao, outros alfabetos) fica. */
function dobrarTexto(texto: string): string {
    return normalizarBase(texto);
}

/** Igual a dobrarTexto, com cache por titulo: o mesmo titulo se repete a cada tecla digitada. */
function tituloDobrado(titulo: string): string {
    let dobrado = titulosDobrados.get(titulo);
    if (dobrado === undefined) {
        dobrado = dobrarTexto(titulo);
        if (titulosDobrados.size >= LIMITE_TITULOS_DOBRADOS) titulosDobrados.clear();
        titulosDobrados.set(titulo, dobrado);
    }
    return dobrado;
}

/**
 * Case- and accent-insensitive title search across already-loaded EPG data.
 * Results are sorted by start time and capped at `limit`.
 */
export function searchPrograms(
    entries: Iterable<[string, GuideProgramLike[]]>,
    query: string,
    limit: number = 12
): ProgramSearchResult[] {
    const q = dobrarTexto(query.trim());
    if (!q) return [];
    const results: ProgramSearchResult[] = [];
    for (const [channelKey, programs] of entries) {
        for (const program of programs) {
            if (!program.title || !tituloDobrado(program.title).includes(q)) continue;
            const startMs = Date.parse(program.start);
            if (Number.isNaN(startMs)) continue;
            results.push({ channelKey, title: program.title, start: program.start, startMs });
        }
    }
    results.sort((a, b) => a.startMs - b.startMs);
    return results.slice(0, limit);
}

/** Timestamps (ms) for every 30-min tick in the window, including the start. */
export function buildTimeTicks(window: GuideWindow): number[] {
    const ticks: number[] = [];
    for (let t = window.start; t < window.end; t += HALF_HOUR_MS) {
        ticks.push(t);
    }
    return ticks;
}

/**
 * Maps a program (ISO start/end) to a positioned block inside the window.
 * Returns null when the program is invalid or fully outside the window.
 */
export function programToBlock(
    startIso: string,
    endIso: string,
    window: GuideWindow,
    pxPerHalfHour: number = PX_PER_HALF_HOUR
): ProgramBlock | null {
    const start = Date.parse(startIso);
    const end = Date.parse(endIso);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;

    const clampedStart = Math.max(start, window.start);
    const clampedEnd = Math.min(end, window.end);
    if (clampedEnd <= clampedStart) return null;

    const pxPerMs = pxPerHalfHour / HALF_HOUR_MS;
    return {
        left: (clampedStart - window.start) * pxPerMs,
        width: (clampedEnd - clampedStart) * pxPerMs,
        clippedStart: start < window.start,
        clippedEnd: end > window.end
    };
}

/** Pixel offset of "now" inside the window, or null when outside it. */
export function nowOffsetPx(
    now: number,
    window: GuideWindow,
    pxPerHalfHour: number = PX_PER_HALF_HOUR
): number | null {
    if (now < window.start || now >= window.end) return null;
    return ((now - window.start) / HALF_HOUR_MS) * pxPerHalfHour;
}

/** True when "now" falls within [start, end) of the program. */
export function isAiringNow(startIso: string, endIso: string, now: number = Date.now()): boolean {
    const start = Date.parse(startIso);
    const end = Date.parse(endIso);
    if (Number.isNaN(start) || Number.isNaN(end)) return false;
    return now >= start && now < end;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Minimal channel shape for replay checks (Xtream live stream fields). */
export interface ReplayChannelLike {
    /** 1 when the provider archives this channel (catch-up available). */
    tv_archive: number;
    /** Retention in days (0/undefined → assume 1 day). */
    tv_archive_duration: number;
}

/**
 * True when an already-finished program can be replayed via timeshift:
 * the channel has the archive flag, the program has ended, and its start
 * still falls inside the provider's retention window.
 */
export function isReplayable(
    program: { start: string; end: string },
    channel: ReplayChannelLike,
    nowMs: number = Date.now()
): boolean {
    if (channel.tv_archive !== 1) return false;
    const start = Date.parse(program.start);
    const end = Date.parse(program.end);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return false;
    if (end >= nowMs) return false;
    const retentionDays = channel.tv_archive_duration > 0 ? channel.tv_archive_duration : 1;
    return start >= nowMs - retentionDays * DAY_MS;
}

/**
 * Timeshift duration in whole minutes for a program: its real duration plus
 * a small slack so the tail isn't cut off. Falls back to the slack alone on
 * malformed timestamps.
 */
export function replayDurationMinutes(startIso: string, endIso: string, slackMin: number = 2): number {
    const start = Date.parse(startIso);
    const end = Date.parse(endIso);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return Math.max(1, slackMin);
    return Math.ceil((end - start) / 60000) + slackMin;
}

/**
 * True when the program currently ON AIR can be restarted from its beginning
 * via timeshift: archive flag on, program airing right now, and its start
 * still inside the provider's retention window.
 */
export function isRestartable(
    program: { start: string; end: string },
    channel: ReplayChannelLike,
    nowMs: number = Date.now()
): boolean {
    if (channel.tv_archive !== 1) return false;
    const start = Date.parse(program.start);
    const end = Date.parse(program.end);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return false;
    if (start > nowMs || end < nowMs) return false;
    const retentionDays = channel.tv_archive_duration > 0 ? channel.tv_archive_duration : 1;
    return start >= nowMs - retentionDays * DAY_MS;
}

/** HH:MM label for a tick / program time (local time, 24h). */
export function formatGuideTime(ms: number): string {
    return new Date(ms).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    });
}

/** Matiz determinística (0–359) pra tingir a grade por categoria do canal. */
export function categoryHue(key: string): number {
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    return hash % 360;
}

/**
 * ⭐ Sentinela da categoria Favoritos — o MESMO texto que a TV ao vivo já usa
 * (`CategoryMenu.tsx:716` emite, `LiveTV.tsx:567` compara). Provedor nenhum
 * devolve um `category_id` com esse valor, então ele nunca colide com uma
 * categoria de verdade.
 */
export const FAVORITES_CATEGORY = 'FAVORITES';

/**
 * Canais da categoria escolhida na grade.
 *
 * ⚠️ Em ⭐ o recorte é uma INTERSEÇÃO com `streams`, nunca a lista de
 * favoritos: `streams` chega da página já peneirado pelas categorias
 * permitidas (parental / perfil infantil, EpgGuide.tsx:255-268). Montar a
 * grade a partir do `favoritesService` cru faria reaparecer no guia um canal
 * adulto favoritado ANTES de o usuário ligar o controle parental — o mesmo
 * bug que o comentário de `LiveTV.tsx:561-566` descreve como já corrigido lá.
 */
export function guideCategoryStreams<T extends { stream_id: number; category_id: string }>(
    streams: T[],
    selectedCategory: string,
    favoriteChannelIds: Set<string>
): T[] {
    if (selectedCategory === FAVORITES_CATEGORY) {
        return streams.filter(s => favoriteChannelIds.has(String(s.stream_id)));
    }
    return streams.filter(s => s.category_id === selectedCategory);
}

const DAY_OPTION_HOUR = 8;

/**
 * Dias alcançáveis pela faixa de EPG do provedor (ms às 08:00 locais de
 * ontem..depois de amanhã que ainda caibam numa janela clampada).
 */
export function listGuideDays(now: number = Date.now()): number[] {
    const days: number[] = [];
    for (let offset = -1; offset <= 2; offset++) {
        const date = new Date(now + offset * DAY_MS);
        date.setHours(DAY_OPTION_HOUR, 0, 0, 0);
        const ms = date.getTime();
        const latestStart = now + WINDOW_MAX_OFFSET_MS - WINDOW_HALF_HOURS * HALF_HOUR_MS;
        if (ms >= now + WINDOW_MIN_OFFSET_MS && ms <= latestStart) days.push(ms);
    }
    return days;
}

/** Janela do guia ancorada no instante escolhido (lattice de 30min + clamp). */
export function windowForDay(dayMs: number, now: number = Date.now()): GuideWindow {
    const start = Math.floor(dayMs / HALF_HOUR_MS) * HALF_HOUR_MS;
    return clampWindow({ start, end: start + WINDOW_HALF_HOURS * HALF_HOUR_MS }, now);
}

// ---------------------------------------------------------------------------
// Grade do Guia: janela de linhas + agregação incremental de gêneros
// ---------------------------------------------------------------------------

export interface GuideRowWindowInput {
    /** Índice da primeira linha encostada no topo do viewport. */
    scrollRow: number;
    /** Altura visível do scroller, em px. */
    viewportHeight: number;
    /** Altura fixa de uma linha da grade, em px. */
    rowHeight: number;
    /** Total de canais da categoria. */
    rowCount: number;
    /** Linhas extras montadas de cada lado do viewport. */
    overscanRows: number;
}

export interface GuideRowWindow {
    start: number;
    end: number;
    topSpacer: number;
    bottomSpacer: number;
}

/**
 * Fatia de linhas montada pela grade do Guia.
 *
 * A grade antiga só CRESCIA (`visibleRows += 25` a cada rolagem, nunca
 * encolhia): depois de percorrer uma categoria de 600 canais havia 600 linhas
 * vivas no DOM, e o tique de "agora" de 60 s reconciliava todas elas. Como
 * `rowHeight` aqui é constante, a janela é aritmética pura e os dois spacers
 * mantêm a barra de rolagem com o tamanho da categoria inteira.
 */
export function computeGuideRowWindow({
    scrollRow,
    viewportHeight,
    rowHeight,
    rowCount,
    overscanRows
}: GuideRowWindowInput): GuideRowWindow {
    if (rowCount <= 0 || rowHeight <= 0) {
        return { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
    }
    const rowsInViewport = Math.ceil(Math.max(0, viewportHeight) / rowHeight) + 1;
    const clampedRow = Math.max(0, Math.min(scrollRow, rowCount - 1));
    const start = Math.max(0, clampedRow - overscanRows);
    const end = Math.min(rowCount, clampedRow + rowsInViewport + overscanRows + 1);
    return {
        start,
        end,
        topSpacer: start * rowHeight,
        bottomSpacer: (rowCount - end) * rowHeight
    };
}

/**
 * Acumula os gêneros do EPG à medida que os canais resolvem, em vez de varrer
 * TODOS os canais × TODOS os programas a cada canal que chega.
 *
 * `scanned` é o conjunto (mutável) de canais já contabilizados — é o que faz a
 * varredura ser incremental. Quando a leva não traz gênero novo, devolve a
 * MESMA referência de `previous`, para o setState do React sair sem re-render.
 */
export function mergeGuideGenres(
    previous: string[],
    byChannel: Record<string, { category?: string }[] | undefined> | Map<string, { category?: string }[] | undefined>,
    scanned: Set<string>
): string[] {
    let added: Set<string> | null = null;
    const nomes = byChannel instanceof Map ? byChannel.keys() : Object.keys(byChannel);
    for (const channelName of nomes) {
        if (scanned.has(channelName)) continue;
        const programs = byChannel instanceof Map ? byChannel.get(channelName) : byChannel[channelName];
        if (programs === undefined) continue;
        scanned.add(channelName);
        for (const program of programs) {
            if (!program.category) continue;
            if (previous.includes(program.category)) continue;
            if (added === null) added = new Set<string>();
            added.add(program.category);
        }
    }
    if (added === null) return previous;
    return [...previous, ...added].sort();
}
