/**
 * Cache de EPG por canal + limitador de concorrência, compartilhados entre o
 * Guia (que busca as linhas que estão na tela) e a varredura em segundo plano
 * das regras de gravação e dos alertas por palavra-chave.
 *
 * Morava dentro de pages/EpgGuide.tsx. Saiu de lá porque a varredura precisa
 * do MESMO cache (o que ela buscou o guia já mostra sem pedir de novo, e
 * vice-versa) e do MESMO teto de 4 buscas simultâneas — duas filas separadas
 * dobrariam a carga sobre o provedor e as fontes públicas.
 */
import { epgService } from './epgService';

export interface GuiaEpgProgram {
    id: string;
    start: string;
    end: string;
    title: string;
    description?: string;
    category?: string;
    channel_id: string;
}

/** O mínimo de um canal ao vivo que a busca de EPG precisa. */
export interface GuiaEpgCanal {
    name: string;
    epg_channel_id: string;
    stream_id: number;
}

export const MAX_CONCURRENT_EPG = 4;

interface Entrada {
    programs: GuiaEpgProgram[];
    /** Quando a busca resolveu (Date.now()). */
    at: number;
    /** Nome do canal quando foi buscado (a busca do guia ainda usa o nome). */
    name: string;
    /** A busca falhou: `programs` é [] só para o guia não ficar tentando. */
    falhou: boolean;
}

/** Teto de canais guardados; passou disso sai o menos usado (LRU). */
export const MAX_EPG_CACHE = 3000;
/** Idade máxima de um EPG bom quando quem pede não diz `maxAgeMs`. */
export const EPG_IDADE_PADRAO_MS = 30 * 60 * 1000;
/** Uma falha só vale "sem programação" por pouco tempo, depois tenta de novo. */
export const EPG_FALHA_TTL_MS = 5 * 60 * 1000;

// Chave = stream_id: dois canais com o mesmo nome (HD/SD, regiões) não dividem entrada.
const epgCache = new Map<number, Entrada>();
const epgPending = new Map<number, Promise<GuiaEpgProgram[]>>();
let epgInFlight = 0;
const epgWaiters: Array<() => void> = [];

async function acquireEpgSlot(): Promise<void> {
    if (epgInFlight >= MAX_CONCURRENT_EPG) {
        await new Promise<void>(resolve => epgWaiters.push(resolve));
    }
    epgInFlight++;
}

function releaseEpgSlot(): void {
    epgInFlight--;
    const next = epgWaiters.shift();
    if (next) next();
}

function entradaValida(entrada: Entrada, maxAgeMs?: number): boolean {
    const idade = Date.now() - entrada.at;
    if (entrada.falhou) return idade <= EPG_FALHA_TTL_MS;
    return idade <= (maxAgeMs ?? EPG_IDADE_PADRAO_MS);
}

function guardar(id: number, entrada: Entrada): void {
    epgCache.delete(id); // reinsere no fim = mais recente
    epgCache.set(id, entrada);
    while (epgCache.size > MAX_EPG_CACHE) {
        const maisAntigo = epgCache.keys().next().value;
        if (maisAntigo === undefined) break;
        epgCache.delete(maisAntigo);
    }
}

/** Programas já em cache para o canal (sem buscar nada). */
export function epgEmCache(channel: Pick<GuiaEpgCanal, 'stream_id'>): GuiaEpgProgram[] | undefined {
    const entrada = epgCache.get(channel.stream_id);
    if (!entrada || !entradaValida(entrada)) return undefined;
    return entrada.programs;
}

/** Cópia do cache inteiro (nome do canal → programas), para a busca do guia. */
export function snapshotEpgCache(): Map<string, GuiaEpgProgram[]> {
    const out = new Map<string, GuiaEpgProgram[]>();
    for (const entrada of epgCache.values()) {
        if (!entrada.falhou) out.set(entrada.name, entrada.programs);
    }
    return out;
}

/**
 * EPG de um canal: do cache quando existe (e, com `maxAgeMs`, quando ainda é
 * recente; falha só vale por alguns minutos), senão uma busca que passa pelo limitador. Pedidos simultâneos do
 * mesmo canal compartilham a mesma promessa.
 */
export function loadChannelEpg(
    channel: GuiaEpgCanal,
    opts: { maxAgeMs?: number } = {}
): Promise<GuiaEpgProgram[]> {
    const key = channel.stream_id;
    const cached = epgCache.get(key);
    if (cached && entradaValida(cached, opts.maxAgeMs)) {
        guardar(key, cached); // uso recente
        return Promise.resolve(cached.programs);
    }

    let pending = epgPending.get(key);
    if (!pending) {
        pending = (async () => {
            await acquireEpgSlot();
            try {
                const programs = await epgService.fetchChannelEPG(channel.epg_channel_id || '', channel.name, channel.stream_id);
                guardar(key, { programs, at: Date.now(), name: channel.name, falhou: false });
                return programs;
            } catch {
                guardar(key, { programs: [], at: Date.now(), name: channel.name, falhou: true });
                return [];
            } finally {
                releaseEpgSlot();
                epgPending.delete(key);
            }
        })();
        epgPending.set(key, pending);
    }
    return pending;
}

/** Só para testes: esvazia cache e fila. */
export function _resetGuiaEpgCacheParaTeste(): void {
    epgCache.clear();
    epgPending.clear();
    epgInFlight = 0;
    epgWaiters.length = 0;
}
