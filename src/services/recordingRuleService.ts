/**
 * 🔁 Regras de gravação automática: "grave tudo cujo título casar com este
 * regex" (opcionalmente restrito a um canal). O guia aplica as regras sobre a
 * grade carregada e agenda os programas futuros que casarem.
 */

export interface RecordingRule {
    id: string;
    /** Regex (case-insensitive) aplicado ao título do programa. */
    pattern: string;
    /** Se presente, o nome do canal precisa conter este texto. */
    channelName?: string;
    createdAt: string;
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

/** Tamanho maximo de um padrao aceito (regex maior costuma ser colado errado ou perigoso). */
export const MAX_PADRAO_REGRA = 100;

/**
 * true quando o padrao e grande demais ou tem grupo com repeticao dentro de
 * outra repeticao, como (a+)+ : esse tipo trava o regex em texto longo.
 */
export function padraoPerigoso(pattern: string): boolean {
    if (pattern.length > MAX_PADRAO_REGRA) return true;
    return /\([^)]*[+*][^)]*\)\s*[+*{]/.test(pattern);
}

export interface RegraPreparada {
    regex: RegExp;
    canal?: string;
}

/** Compila as regras uma vez: regra corrompida ou perigosa fica de fora (so ignorada, nunca apagada). */
export function prepararRegras(rules: RecordingRule[]): RegraPreparada[] {
    const prontas: RegraPreparada[] = [];
    for (const rule of rules) {
        if (padraoPerigoso(rule.pattern)) {
            console.warn('[recordingRules] regra ignorada na varredura (padrao longo ou com repeticao aninhada):', rule.id);
            continue;
        }
        try {
            prontas.push({
                regex: new RegExp(rule.pattern, 'i'),
                canal: rule.channelName ? rule.channelName.toLowerCase() : undefined
            });
        } catch {
            continue; // regra corrompida nao derruba o matching
        }
    }
    return prontas;
}

const cachePreparadas = new WeakMap<RecordingRule[], RegraPreparada[]>();

/** true se algum regex casa o titulo (e o canal, quando a regra restringe). */
export function ruleMatches(rules: RecordingRule[] | RegraPreparada[], title: string, channelName: string): boolean {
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
        return true;
    }
    return false;
}

export const recordingRuleService = {
    list(): RecordingRule[] {
        return readAll();
    },

    /** Valida o regex e deduplica; false quando inválido ou repetido. */
    add(pattern: string, channelName?: string): boolean {
        const trimmed = pattern.trim();
        if (!trimmed) return false;
        if (padraoPerigoso(trimmed)) return false;
        try {
            new RegExp(trimmed, 'i');
        } catch {
            return false;
        }
        const channel = channelName?.trim() || undefined;
        const all = readAll();
        if (all.some(r => r.pattern === trimmed && (r.channelName ?? '') === (channel ?? ''))) return false;
        all.push({
            id: `${Date.now().toString(36)}-${all.length}`,
            pattern: trimmed,
            channelName: channel,
            createdAt: new Date().toISOString()
        });
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
        } catch { /* storage cheio: regra só não persiste */ }
        return true;
    },

    remove(id: string): void {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(readAll().filter(r => r.id !== id)));
        } catch { /* best-effort */ }
    }
};
