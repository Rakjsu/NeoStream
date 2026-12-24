/**
 * 🔁🔎 Varredura de EPG em segundo plano para as regras de gravação automática
 * e os alertas por palavra-chave.
 *
 * Antes as duas coisas só olhavam o `epgByChannel` do Guia, que só é
 * preenchido para as linhas RENDERIZADAS da categoria aberta: a regra só
 * agendava se a pessoa abrisse o Guia, escolhesse a categoria do canal e
 * rolasse até a linha dele — e o alerta por palavra-chave, idem. Com o app na
 * bandeja por dias, nenhuma das duas disparava nunca.
 *
 * Aqui a varredura é desacoplada da rolagem: roda no boot (com atraso, para
 * não disputar banda com o carregamento) e depois a cada ciclo, e também logo
 * depois de a pessoa cadastrar uma regra ou palavra-chave. Só roda quando há
 * regra ou palavra-chave cadastrada.
 *
 * Banda: cair na cadeia de fontes públicas canal a canal, sobre centenas de
 * canais, é caro. Por isso há TETO de canais por passada, prioridade (canais
 * que uma regra restrita nomeia; favoritos; canais com EPG do provedor, que o
 * main responde de um índice em memória), no máximo 2 buscas da varredura de
 * uma vez (o limitador compartilhado tem 4 — sobram 2 para a tela do Guia) e
 * reuso do cache compartilhado com o Guia.
 */
import { recordingRuleService, regraQueCasa, prepararRegras, type RecordingRule, type RegraPreparada } from './recordingRuleService';
import { qualityRank, variantBaseName } from './channelVariantsService';
import { anotarAgendamento, chaveDeConteudo, chaveDeDescricao, chaveDeExibicao, chaveDeTitulo, ehReprise, lerHistorico, registrarNoHistorico, type Historico } from './regraGravacaoMemoria';
import { listKeywords, scanEpgForKeywords } from './epgKeywordAlertService';
import { scheduledRecordingService, scheduleId } from './scheduledRecordingService';
import { parentalService } from './parentalService';
import { profileService } from './profileService';
import { favoritesService } from './favoritesService';
import { loadChannelEpg, type GuiaEpgCanal, type GuiaEpgProgram } from './guiaEpgCache';

/** Mesmos padrões que a TV ao vivo e o Guia usam (lista branca infantil / bloqueio adulto). */
export const KIDS_ALLOWED_PATTERNS = ['infantil', 'infantis', 'kids', 'criança', '24 horas infantis'];
export const BLOCKED_CATEGORY_PATTERNS = ['adult', 'adulto', '+18', '18+', 'xxx', 'erotic', 'erótico'];

/** Canais por passada. Acima disso a cobertura é parcial, por prioridade. */
export const TETO_CANAIS_VARREDURA = 150;
/** Buscas simultâneas da varredura (de um limitador compartilhado de 4). */
export const CONCORRENCIA_VARREDURA = 2;
/** Espera depois do boot antes da primeira passada. */
export const ATRASO_BOOT_MS = 60_000;
/** Cadência das passadas e idade máxima do cache que a varredura aceita. */
export const CICLO_VARREDURA_MS = 6 * 60 * 60 * 1000;

export interface CanalAoVivo extends GuiaEpgCanal {
    category_id: string;
}

export interface CategoriaAoVivo {
    category_id: string;
    category_name: string | number;
}

/**
 * Categorias e canais que o perfil pode ver — a mesma regra do Guia. Sem isso a
 * varredura agendaria gravação (e mostraria no sino o título do programa) de
 * canal adulto num perfil infantil.
 */
export function filtrarCanaisPermitidos<S extends { category_id: string; stream_id?: string | number }, C extends CategoriaAoVivo>(
    streams: S[],
    categorias: C[],
    opts: {
        bloquearAdulto: boolean;
        perfilInfantil: boolean;
        /**
         * Canais marcados 👶 pelo responsável (whitelist por canal). No infantil,
         * havendo algum marcado, só eles entram: é a mesma regra da grade da TV
         * ao vivo (`isLiveChannelVisible`). Vazia ou ausente = sem filtro.
         */
        canaisMarcados?: ReadonlySet<string>;
    }
): { categorias: C[]; streams: S[] } {
    const permitidas = categorias.filter(cat => {
        const nome = String(cat.category_name ?? '').toLowerCase();
        if (opts.bloquearAdulto && BLOCKED_CATEGORY_PATTERNS.some(p => nome.includes(p))) return false;
        if (opts.perfilInfantil && !KIDS_ALLOWED_PATTERNS.some(p => nome.includes(p))) return false;
        return true;
    });
    const ids = new Set(permitidas.map(c => c.category_id));
    const marcados = opts.perfilInfantil && opts.canaisMarcados && opts.canaisMarcados.size > 0 ? opts.canaisMarcados : null;
    return {
        categorias: permitidas,
        streams: streams.filter(s => ids.has(s.category_id) && (!marcados || marcados.has(String(s.stream_id ?? '')))),
    };
}

/** Dois programas "do mesmo grupo" começam com no máximo esta diferença. */
export const JANELA_MESMO_PROGRAMA_MS = 5 * 60_000;

/** Um programa (já agendado ou candidato) com o que serve para provar que é o mesmo. */
interface Exibicao {
    /** Nome do canal: no MESMO canal só vale o id (canal + início), nunca a proximidade. */
    canalNome: string;
    titulo: string;
    inicioMs: number;
    base: string;
    epg: string;
    desc: string;
}

function mesmaExibicao(a: Exibicao, b: Exibicao): boolean {
    // Boletins de 3 em 3 minutos no mesmo canal são programas diferentes.
    if (a.canalNome === b.canalNome) return false;
    if (!a.titulo || a.titulo !== b.titulo) return false;
    if (Math.abs(a.inicioMs - b.inicioMs) > JANELA_MESMO_PROGRAMA_MS) return false;
    return a.base === b.base || (a.epg !== '' && a.epg === b.epg) || (a.desc !== '' && a.desc === b.desc);
}

interface Candidato extends Exibicao {
    canal: { name: string; stream_id: number };
    programa: GuiaEpgProgram;
    regra: RegraPreparada;
    rank: number;
    ordem: number;
}

/**
 * Junta as exibições que são o MESMO programa (união-busca). Devolve os grupos
 * como índices da lista recebida.
 *
 * Os pares mais próximos no horário se juntam primeiro e um grupo nunca tem
 * dois programas do mesmo canal. Sem isso, com boletins de 3 em 3 minutos, o
 * das 20:03 de um canal podia ocupar o grupo do das 20:00 do outro — e um dos
 * dois ficava sem gravar. O desempate é por horário e nome, não pela ordem dos
 * canais.
 */
function agruparExibicoes(exibicoes: Exibicao[]): number[][] {
    const porTitulo = new Map<string, number[]>();
    exibicoes.forEach((e, i) => {
        const lista = porTitulo.get(e.titulo);
        if (lista) lista.push(i); else porTitulo.set(e.titulo, [i]);
    });
    const pares: Array<{ a: number; b: number; dif: number }> = [];
    for (const indices of porTitulo.values()) {
        indices.sort((x, y) => exibicoes[x].inicioMs - exibicoes[y].inicioMs
            || (exibicoes[x].canalNome < exibicoes[y].canalNome ? -1 : 1));
        for (let x = 0; x < indices.length; x++) {
            for (let y = x + 1; y < indices.length; y++) {
                const dif = exibicoes[indices[y]].inicioMs - exibicoes[indices[x]].inicioMs;
                if (dif > JANELA_MESMO_PROGRAMA_MS) break;
                if (mesmaExibicao(exibicoes[indices[x]], exibicoes[indices[y]])) pares.push({ a: indices[x], b: indices[y], dif });
            }
        }
    }
    pares.sort((p, q) => p.dif - q.dif); // estável: no empate vale a ordem por horário e nome

    const pai = exibicoes.map((_, i) => i);
    const canais = exibicoes.map(e => new Set([e.canalNome]));
    const raiz = (i: number): number => {
        while (pai[i] !== i) { pai[i] = pai[pai[i]]; i = pai[i]; }
        return i;
    };
    for (const { a, b } of pares) {
        const ra = raiz(a);
        const rb = raiz(b);
        if (ra === rb || [...canais[ra]].some(c => canais[rb].has(c))) continue;
        pai[ra] = rb;
        canais[ra].forEach(c => canais[rb].add(c));
    }
    const grupos = new Map<number, number[]>();
    exibicoes.forEach((_, i) => {
        const r = raiz(i);
        const lista = grupos.get(r);
        if (lista) lista.push(i); else grupos.set(r, [i]);
    });
    return [...grupos.values()];
}

/**
 * Agenda os programas FUTUROS que casam com alguma regra. Devolve quantos
 * agendou. É o mesmo passo que o Guia faz sobre a grade carregada.
 *
 * UMA CÓPIA POR PROGRAMA: SD, HD, FHD e 4K do mesmo canal (e a mesma exibição
 * em canais irmãos com a mesma prova) são um grupo só; agenda-se a melhor
 * qualidade, e se QUALQUER membro já está agendado (inclusive à mão) nenhum
 * outro entra. Canais diferentes com título genérico igual e sem prova
 * continuam gravando os dois: perder gravação é pior que duplicar.
 * O grupo sai de componentes conexos, então a ordem dos canais não muda quem
 * entra — e, como o já agendado bloqueia o grupo, a grade que chega aos poucos
 * no Guia (HD antes da 4K) não acaba gravando as duas.
 *
 * Canal que o perfil não pode ver já foi filtrado antes (filtrarCanaisPermitidos,
 * no Guia e na varredura): não chega aqui.
 */
export function aplicarRegrasDeGravacao(
    canais: Array<{ name: string; stream_id: number; epg_channel_id?: string }>,
    programasDe: (channelName: string) => GuiaEpgProgram[] | undefined,
    nowMs = Date.now(),
    regras: RecordingRule[] = recordingRuleService.list()
): number {
    if (regras.length === 0) return 0;
    const prontas = prepararRegras(regras);
    const existentes = scheduledRecordingService.list();
    const agendados = new Set(existentes.map(s => s.id));

    const candidatos: Candidato[] = [];
    let ordem = 0;
    for (const canal of canais) {
        const programas = programasDe(canal.name);
        if (!programas) continue;
        for (const programa of programas) {
            const inicioMs = Date.parse(programa.start);
            if (inicioMs <= nowMs) continue;
            const id = scheduleId(canal.name, programa.start);
            if (agendados.has(id)) continue;
            const regra = regraQueCasa(prontas, programa.title, canal.name);
            if (!regra) continue;
            agendados.add(id); // o mesmo canal/horário não entra duas vezes na passada
            candidatos.push({
                canalNome: canal.name,
                titulo: chaveDeTitulo(programa.title),
                inicioMs,
                base: variantBaseName(canal.name),
                epg: String(canal.epg_channel_id ?? '').trim(),
                desc: chaveDeDescricao(programa.description),
                canal, programa, regra,
                rank: qualityRank(canal.name),
                ordem: ordem++
            });
        }
    }
    if (candidatos.length === 0) return 0;

    // Já agendados (qualquer origem) entram como membros: bloqueiam o grupo.
    const exibicoes: Exibicao[] = [...candidatos];
    for (const s of existentes) {
        const inicioMs = Date.parse(s.startIso);
        if (Number.isNaN(inicioMs)) continue;
        exibicoes.push({
            canalNome: s.channelName,
            titulo: chaveDeTitulo(s.title),
            inicioMs,
            base: variantBaseName(s.channelName),
            epg: String(s.epgChannelId ?? '').trim(),
            desc: s.descricaoChave ?? ''
        });
    }

    const vencedores: Array<{ v: Candidato; membros: Candidato[] }> = [];
    for (const grupo of agruparExibicoes(exibicoes)) {
        if (grupo.some(i => i >= candidatos.length)) continue;
        const membros = grupo.map(i => candidatos[i]);
        vencedores.push({
            membros,
            v: membros.reduce((melhor, m) =>
                m.rank < melhor.rank || (m.rank === melhor.rank && m.ordem < melhor.ordem) ? m : melhor)
        });
    }
    // Do mais cedo ao mais tarde: a primeira exibição é a que grava, as reprises ficam para trás.
    vencedores.sort((a, b) => a.v.inicioMs - b.v.inicioMs || a.v.ordem - b.v.ordem);

    const historicos = new Map<string, Historico>();
    const aceitos: Array<{ v: Candidato; chaves: string[] }> = [];
    for (const { v, membros } of vencedores) {
        const chaveConteudo = chaveDeConteudo(v.programa.title, v.programa.description);
        const daExibicao = (m: Candidato) => chaveDeExibicao(m.programa.title, m.base, m.inicioMs);
        let visto = historicos.get(v.regra.id);
        if (!visto) {
            visto = lerHistorico(v.regra.id, nowMs);
            historicos.set(v.regra.id, visto);
        }
        // "Pular reprises": já agendado antes (reprise, ou cancelado à mão, em
        // qualquer canal do grupo). Sem descrição não há prova de reprise.
        if (v.regra.pularReprises && (membros.some(m => visto.has(daExibicao(m))) || ehReprise(visto, chaveConteudo, v.inicioMs))) continue;
        const chaves = chaveConteudo ? [chaveConteudo, daExibicao(v)] : [daExibicao(v)];
        anotarAgendamento(visto, chaves, v.inicioMs, nowMs);
        aceitos.push({ v, chaves });
    }
    // Agenda na ordem dos canais/programas (a decisão acima foi do mais cedo ao mais tarde).
    aceitos.sort((a, b) => a.v.ordem - b.v.ordem);
    for (const { v, chaves } of aceitos) {
        scheduledRecordingService.add({
            channelName: v.canal.name,
            streamId: v.canal.stream_id,
            title: v.programa.title,
            startIso: v.programa.start,
            endIso: v.programa.end,
            regraId: v.regra.id,
            chaves,
            ...(v.epg ? { epgChannelId: v.epg } : {}),
            ...(v.desc ? { descricaoChave: v.desc } : {})
        });
        registrarNoHistorico(v.regra.id, chaves, nowMs, v.inicioMs);
    }
    return aceitos.length;
}

/**
 * Quais canais a passada busca, em ordem de prioridade e cortados no teto:
 *  1. canais que uma regra RESTRITA a canal nomeia (a regra não vale nada sem eles);
 *  2. favoritos;
 *  3. canais com id de EPG do provedor (o main responde de um índice em memória);
 *  4. o resto.
 * Sem regra sem restrição e sem palavra-chave, só o grupo 1 entra.
 */
export function escolherCanaisParaVarredura<S extends GuiaEpgCanal>(
    streams: S[],
    regras: RecordingRule[],
    keywords: string[],
    favoritos: Set<string>,
    teto = TETO_CANAIS_VARREDURA
): S[] {
    if (regras.length === 0 && keywords.length === 0) return [];
    const restricoes = regras
        .map(r => r.channelName?.trim().toLowerCase())
        .filter((c): c is string => !!c);
    const precisaDeTodos = keywords.length > 0 || regras.some(r => !r.channelName?.trim());
    const nomeado = (s: S) => {
        const nome = String(s.name ?? '').toLowerCase();
        return restricoes.some(r => nome.includes(r));
    };
    const faixa = (s: S): number => {
        if (nomeado(s)) return 0;
        if (favoritos.has(String(s.stream_id))) return 1;
        if (s.epg_channel_id) return 2;
        return 3;
    };
    const candidatos = precisaDeTodos ? streams : streams.filter(nomeado);
    const vistos = new Set<string>();
    const unicos = candidatos.filter(s => {
        if (vistos.has(s.name)) return false;
        vistos.add(s.name);
        return true;
    });
    // sort estável: dentro da faixa, a ordem do provedor.
    return unicos
        .map((s, i) => ({ s, i, f: faixa(s) }))
        .sort((a, b) => a.f - b.f || a.i - b.i)
        .slice(0, Math.max(0, teto))
        .map(x => x.s);
}

function janelaSecundaria(): boolean {
    try {
        const hash = window.location.hash;
        return hash.startsWith('#/pip') || hash.startsWith('#/multiview');
    } catch {
        return false;
    }
}

interface RespostaIpc<T> {
    success?: boolean;
    data?: T;
}

export interface ResultadoVarredura {
    canais: number;
    agendados: number;
    alertas: number;
}

const VAZIO: ResultadoVarredura = { canais: 0, agendados: 0, alertas: 0 };

/**
 * Uma passada completa: lista os canais permitidos, busca o EPG dos
 * escolhidos (cache compartilhado com o Guia) e aplica regras e alertas.
 */
export async function varrerEpgEmSegundoPlano(
    opts: { nowMs?: number; teto?: number; maxAgeMs?: number } = {}
): Promise<ResultadoVarredura> {
    if (janelaSecundaria()) return VAZIO;
    const regras = recordingRuleService.list();
    const keywords = listKeywords();
    if (regras.length === 0 && keywords.length === 0) return VAZIO;

    const ipc = window.ipcRenderer;
    if (!ipc?.invoke) return VAZIO;

    let streamsRes: RespostaIpc<CanalAoVivo[]> | undefined;
    let categoriasRes: RespostaIpc<CategoriaAoVivo[]> | undefined;
    try {
        [streamsRes, categoriasRes] = await Promise.all([
            ipc.invoke('streams:get-live') as Promise<RespostaIpc<CanalAoVivo[]>>,
            ipc.invoke('categories:get-live') as Promise<RespostaIpc<CategoriaAoVivo[]>>
        ]);
    } catch {
        return VAZIO;
    }
    if (!streamsRes?.success || !Array.isArray(streamsRes.data)) return VAZIO;

    const parental = parentalService.getConfig();
    const { streams } = filtrarCanaisPermitidos(
        streamsRes.data,
        categoriasRes?.success && Array.isArray(categoriasRes.data) ? categoriasRes.data : [],
        {
            bloquearAdulto: parental.enabled && parental.blockAdultCategories && !parentalService.isSessionUnlocked(),
            perfilInfantil: profileService.getActiveProfile()?.isKids === true,
            canaisMarcados: profileService.getKidsAllowedChannelIds()
        }
    );
    const favoritos = new Set(
        favoritesService.getAll().filter(f => f.type === 'channel').map(f => String(f.id))
    );
    const escolhidos = escolherCanaisParaVarredura(streams, regras, keywords, favoritos, opts.teto);
    if (escolhidos.length === 0) return VAZIO;

    const maxAgeMs = opts.maxAgeMs ?? CICLO_VARREDURA_MS;
    const resultado = new Map<string, GuiaEpgProgram[]>();
    let proximo = 0;
    const trabalhador = async () => {
        while (proximo < escolhidos.length) {
            const canal = escolhidos[proximo++];
            resultado.set(canal.name, await loadChannelEpg(canal, { maxAgeMs }));
        }
    };
    await Promise.all(
        Array.from({ length: Math.min(CONCORRENCIA_VARREDURA, escolhidos.length) }, trabalhador)
    );

    const nowMs = opts.nowMs ?? Date.now();
    const agendados = aplicarRegrasDeGravacao(escolhidos, name => resultado.get(name), nowMs, regras);
    const alertas = scanEpgForKeywords(resultado.entries(), nowMs);
    return { canais: escolhidos.length, agendados, alertas };
}

// ---------------------------------------------------------------------------
// Agendamento: boot atrasado + ciclo + disparo manual (coalescido).
// ---------------------------------------------------------------------------
let emCurso: Promise<ResultadoVarredura> | null = null;
let repetir = false;
let bootTimer: ReturnType<typeof setTimeout> | null = null;
let cicloTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Pede uma passada agora. Se já há uma rodando, marca para rodar de novo ao
 * fim (a regra nova pode ter chegado depois da lista que ela leu).
 */
export function dispararVarreduraEpg(): Promise<ResultadoVarredura> {
    if (emCurso) {
        repetir = true;
        return emCurso;
    }
    emCurso = (async () => {
        let ultimo: ResultadoVarredura;
        do {
            repetir = false;
            ultimo = await varrerEpgEmSegundoPlano().catch(() => VAZIO);
        } while (repetir);
        return ultimo;
    })().finally(() => {
        emCurso = null;
    });
    return emCurso;
}

/** Liga o relógio da varredura (idempotente; chamar uma vez no boot). */
export function iniciarVarreduraEpg(): void {
    if (bootTimer || cicloTimer || janelaSecundaria()) return;
    bootTimer = setTimeout(() => {
        bootTimer = null;
        void dispararVarreduraEpg();
        cicloTimer = setInterval(() => { void dispararVarreduraEpg(); }, CICLO_VARREDURA_MS);
    }, ATRASO_BOOT_MS);
}

/** Desliga o relógio (testes / desmontagem). */
export function pararVarreduraEpg(): void {
    if (bootTimer) clearTimeout(bootTimer);
    if (cicloTimer) clearInterval(cicloTimer);
    bootTimer = null;
    cicloTimer = null;
}
