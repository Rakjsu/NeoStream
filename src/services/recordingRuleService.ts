/**
 * 🔁 Regras de gravação automática: "grave tudo cujo título casar com este
 * regex" (opcionalmente restrito a um canal). O guia aplica as regras sobre a
 * grade carregada e agenda os programas futuros que casarem.
 */

import { esquecerRegra, normalizarManterUltimas } from './regraGravacaoMemoria';

export interface RecordingRule {
    id: string;
    /** Regex (case-insensitive) aplicado ao título do programa. */
    pattern: string;
    /** Se presente, o nome do canal precisa conter este texto. */
    channelName?: string;
    createdAt: string;
    /** Opcional (ausente = desligado): não grava reprise de programa que a regra já agendou. */
    pularReprises?: boolean;
    /** Opcional (ausente = guarda todas): fica só com as últimas N gravações DESTA regra. */
    manterUltimas?: number;
}

export interface OpcoesDaRegra {
    pularReprises?: boolean;
    manterUltimas?: number | string | null;
}

const STORAGE_KEY = 'recording_rules_v1';

function readAll(): RecordingRule[] {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        return Array.isArray(parsed) ? parsed as RecordingRule[] : [];
    } catch {
        return [];
    }
}

/** Tamanho maximo de um padrao NOVO (regex maior costuma ser colado errado). */
export const MAX_PADRAO_REGRA = 100;

/**
 * true quando ha grupo com repeticao dentro de outra repeticao, como (a+)+ :
 * esse tipo trava o regex em texto longo. O tamanho nao entra aqui: uma lista
 * comprida de programas (Jornal|Novela|Filme|...) e longa e inofensiva.
 */
export function padraoPerigoso(pattern: string): boolean {
    return /\([^)]*[+*][^)]*\)\s*[+*{]/.test(pattern);
}

/** O regex da regra, ou null quando ela nao pode valer (invalida ou perigosa). */
function compilarPadrao(pattern: string): RegExp | null {
    if (padraoPerigoso(pattern)) return null;
    try {
        return new RegExp(pattern, 'i');
    } catch {
        return null;
    }
}

/** Regra salva que a varredura ignora: a lista avisa, em vez de so nao gravar. */
export function regraIgnorada(rule: RecordingRule): boolean {
    return compilarPadrao(rule.pattern) === null;
}

export interface RegraPreparada {
    id: string;
    regex: RegExp;
    canal?: string;
    pularReprises: boolean;
}

/** Compila as regras uma vez: regra corrompida ou perigosa fica de fora (so ignorada, nunca apagada). */
export function prepararRegras(rules: RecordingRule[]): RegraPreparada[] {
    const prontas: RegraPreparada[] = [];
    for (const rule of rules) {
        const regex = compilarPadrao(rule.pattern);
        if (!regex) {
            console.warn('[recordingRules] regra ignorada na varredura (padrao invalido ou com repeticao aninhada):', rule.id);
            continue; // regra corrompida nao derruba o matching
        }
        prontas.push({
            id: rule.id,
            regex,
            canal: rule.channelName ? rule.channelName.toLowerCase() : undefined,
            pularReprises: rule.pularReprises === true
        });
    }
    return prontas;
}

const cachePreparadas = new WeakMap<RecordingRule[], RegraPreparada[]>();

/** A primeira regra que casa o titulo (e o canal, quando ela restringe), ou null. */
export function regraQueCasa(rules: RecordingRule[] | RegraPreparada[], title: string, channelName: string): RegraPreparada | null {
    let prontas: RegraPreparada[];
    if (rules.length > 0 && 'regex' in (rules[0] as object)) {
        prontas = rules as RegraPreparada[];
    } else {
        const lista = rules as RecordingRule[];
        let hit = cachePreparadas.get(lista);
        if (!hit) {
            hit = prepararRegras(lista);
            cachePreparadas.set(lista, hit);
        }
        prontas = hit;
    }
    const canalLower = channelName.toLowerCase();
    for (const r of prontas) {
        if (!r.regex.test(title)) continue;
        if (r.canal && !canalLower.includes(r.canal)) continue;
        return r;
    }
    return null;
}

/** true se algum regex casa o titulo (e o canal, quando a regra restringe). */
export function ruleMatches(rules: RecordingRule[] | RegraPreparada[], title: string, channelName: string): boolean {
    return regraQueCasa(rules, title, channelName) !== null;
}

/** Campos opcionais só existem quando ligados: regra antiga e regra "padrão" ficam iguais. */
function aplicarOpcoes<T extends Partial<RecordingRule>>(regra: T, opcoes?: OpcoesDaRegra): T {
    if (!opcoes) return regra;
    if ('pularReprises' in opcoes) {
        if (opcoes.pularReprises) regra.pularReprises = true;
        else delete regra.pularReprises;
    }
    if ('manterUltimas' in opcoes) {
        const n = normalizarManterUltimas(opcoes.manterUltimas);
        if (n) regra.manterUltimas = n;
        else delete regra.manterUltimas;
    }
    return regra;
}

export const recordingRuleService = {
    list(): RecordingRule[] {
        return readAll();
    },

    /** Valida o regex e deduplica; false quando inválido, longo demais ou repetido. */
    add(pattern: string, channelName?: string, opcoes?: OpcoesDaRegra): boolean {
        const trimmed = pattern.trim();
        if (!trimmed) return false;
        if (trimmed.length > MAX_PADRAO_REGRA || !compilarPadrao(trimmed)) return false;
        const channel = channelName?.trim() || undefined;
        const all = readAll();
        if (all.some(r => r.pattern === trimmed && (r.channelName ?? '') === (channel ?? ''))) return false;
        all.push({
            id: `${Date.now().toString(36)}-${all.length}`,
            pattern: trimmed,
            channelName: channel,
            createdAt: new Date().toISOString(),
            ...aplicarOpcoes({}, opcoes)
        });
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
        } catch { /* storage cheio: regra só não persiste */ }
        return true;
    },

    /** Liga/desliga ou muda as opções sem recriar a regra. false se a regra não existe. */
    atualizar(id: string, opcoes: OpcoesDaRegra): boolean {
        const all = readAll();
        const i = all.findIndex(r => r.id === id);
        if (i < 0) return false;
        all[i] = aplicarOpcoes({ ...all[i] }, opcoes);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
        } catch { return false; }
        return true;
    },

    /** Apagar a regra esquece o histórico dela; as gravações já feitas ficam onde estão. */
    remove(id: string): void {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(readAll().filter(r => r.id !== id)));
        } catch { /* best-effort */ }
        esquecerRegra(id);
    }
};
