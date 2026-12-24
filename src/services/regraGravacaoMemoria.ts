/**
 * 🧠 Memória LOCAL das regras de gravação automática (esta máquina apenas).
 *
 * Duas coisas vivem aqui, ambas fora do backup e do sync (VOLATILE_KEYS do
 * backupService):
 *  - o histórico curto de programas que cada regra já agendou (para "pular
 *    reprises" e para um agendamento cancelado à mão não voltar sozinho);
 *  - o registro regra -> arquivo gravado, que sustenta o "guardar só as
 *    últimas N". É um CAMINHO de arquivo desta máquina: se viajasse, a faxina
 *    poderia apagar na outra máquina um arquivo que nunca foi dela.
 */
import { normalizarChaveDeTitulo } from '../utils/textNormalize';
import { getProtectedRecordings } from './dvrSweep';

export const HISTORICO_KEY = 'neostream_regra_historico_v1';
export const ARQUIVOS_KEY = 'neostream_regra_arquivos_v1';

/** Teto de chaves lembradas por regra e idade máxima de cada uma. */
export const TETO_HISTORICO = 1000;
export const IDADE_MAXIMA_HISTORICO_MS = 90 * 86_400_000;
/** Teto de arquivos lembrados no total. */
export const TETO_ARQUIVOS = 500;
/** Tolerância entre o registro e a última alteração do arquivo (ffmpeg fecha o arquivo antes de avisar). */
export const FOLGA_MTIME_MS = 2 * 60_000;

/** Quantas gravações uma regra pode guardar, no máximo (campo "últimas N"). */
export const MAX_MANTER_ULTIMAS = 999;

/** Número válido de "últimas N" (inteiro de 1 a 999) ou undefined = todas. */
export function normalizarManterUltimas(valor: unknown): number | undefined {
    const n = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : valor;
    if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
    const inteiro = Math.floor(n);
    return inteiro >= 1 && inteiro <= MAX_MANTER_ULTIMAS ? inteiro : undefined;
}

/** Hash curto (djb2 + fnv1a, 64 bits em hexa): chave pequena, não o texto do programa. */
export function hashCurto(texto: string): string {
    let a = 5381;
    let b = 0x811c9dc5;
    for (let i = 0; i < texto.length; i++) {
        const c = texto.charCodeAt(i);
        a = ((a << 5) + a + c) >>> 0;
        b = Math.imul(b ^ c, 0x01000193) >>> 0;
    }
    return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Título normalizado: sem acento, sem caixa, sem pontuação, espaços dobrados juntos. */
export function chaveDeTitulo(titulo: string): string {
    return normalizarChaveDeTitulo(titulo);
}

/** Descrição normalizada e cortada (vazia = sem prova nenhuma). */
export function chaveDeDescricao(descricao: string | undefined): string {
    return normalizarChaveDeTitulo(descricao ?? '').slice(0, 300);
}

/** Chave do CONTEÚDO (reprise = mesmo título e mesma descrição não vazia). null sem descrição. */
export function chaveDeConteudo(titulo: string, descricao: string | undefined): string | null {
    const t = chaveDeTitulo(titulo);
    const d = chaveDeDescricao(descricao);
    if (!t || !d) return null;
    return `c${hashCurto(`${t}|${d}`)}`;
}

/**
 * Chave da EXIBIÇÃO: este programa, neste canal (nome-base, sem a qualidade) e
 * neste horário. Sem o canal, dois jornais de emissoras diferentes às 20h
 * contariam como o mesmo.
 */
export function chaveDeExibicao(titulo: string, baseDoCanal: string, inicioMs: number): string {
    return `p${hashCurto(`${chaveDeTitulo(titulo)}|${baseDoCanal}|${inicioMs}`)}`;
}

/**
 * `n` = quantos agendamentos usam a chave (ausente = 1): original e reprise
 * dividem a do conteúdo. Só na de conteúdo: `m` = horários do dia (em minutos)
 * em que já foi agendado, `r` = vezes que o mesmo texto voltou no mesmo horário
 * de outro dia. Com duas voltas a descrição é FIXA: não identifica episódio.
 */
export interface EntradaHistorico { k: string; t: number; n?: number; m?: number[]; r?: number }
export type Historico = Map<string, EntradaHistorico>;

const MESMO_HORARIO_MIN = 30;
const MAX_HORARIOS = 10;
/** Uma volta só pode ser a reprise de 24 h de um canal em laço; duas, não. */
const VOLTAS_DE_TEXTO_FIXO = 2;

function minutoDoDia(ms: number): number {
    const d = new Date(ms);
    return d.getHours() * 60 + d.getMinutes();
}

function noMesmoHorario(entrada: EntradaHistorico, minuto: number): boolean {
    return (entrada.m ?? []).some(m => {
        const dif = Math.abs(m - minuto);
        return Math.min(dif, 1440 - dif) <= MESMO_HORARIO_MIN;
    });
}

/**
 * O conteúdo já foi agendado antes, em OUTRO horário do dia? No mesmo horário é
 * a edição seguinte de um programa diário cuja descrição o provedor não muda
 * ("Notícias do dia"): pular seria perder o jornal de todos os dias.
 */
export function ehReprise(historico: Historico, chaveConteudo: string | null, inicioMs: number): boolean {
    const entrada = chaveConteudo ? historico.get(chaveConteudo) : undefined;
    // Sem horário guardado não há prova de que foi em outro: grava.
    if (!entrada?.m?.length || (entrada.r ?? 0) >= VOLTAS_DE_TEXTO_FIXO) return false;
    return !noMesmoHorario(entrada, minutoDoDia(inicioMs));
}

/** Anota um agendamento no histórico em memória. As mesmas chaves de novo não contam outra vez. */
export function anotarAgendamento(historico: Historico, chaves: string[], inicioMs: number, nowMs: number): void {
    if (chaves.every(k => historico.has(k))) return;
    const minuto = minutoDoDia(inicioMs);
    for (const k of chaves) {
        const ja = historico.get(k);
        if (ja) ja.n = (ja.n ?? 1) + 1;
        const entrada = ja ?? { k, t: nowMs };
        historico.set(k, entrada);
        if (!k.startsWith('c')) continue;
        if (noMesmoHorario(entrada, minuto)) entrada.r = (entrada.r ?? 0) + 1;
        else entrada.m = [...(entrada.m ?? []), minuto].slice(-MAX_HORARIOS);
    }
}

function lerJson<T>(chave: string, vazio: T): T {
    try {
        const bruto = localStorage.getItem(chave);
        if (!bruto) return vazio;
        const parsed: unknown = JSON.parse(bruto);
        return parsed && typeof parsed === 'object' ? parsed as T : vazio;
    } catch {
        return vazio;
    }
}

function gravarJson(chave: string, valor: unknown): void {
    try {
        localStorage.setItem(chave, JSON.stringify(valor));
    } catch { /* storage cheio: a memória só não persiste */ }
}

function lerHistoricoBruto(): Record<string, EntradaHistorico[]> {
    const parsed = lerJson<Record<string, unknown>>(HISTORICO_KEY, {});
    if (Array.isArray(parsed)) return {};
    const out: Record<string, EntradaHistorico[]> = {};
    for (const [id, lista] of Object.entries(parsed)) {
        if (!Array.isArray(lista)) continue;
        out[id] = lista.filter((e): e is EntradaHistorico =>
            !!e && typeof (e as EntradaHistorico).k === 'string' && Number.isFinite((e as EntradaHistorico).t));
    }
    return out;
}

function podar(lista: EntradaHistorico[], nowMs: number): EntradaHistorico[] {
    const vivas = lista.filter(e => nowMs - e.t <= IDADE_MAXIMA_HISTORICO_MS);
    return vivas.length > TETO_HISTORICO ? vivas.slice(vivas.length - TETO_HISTORICO) : vivas;
}

/** O que a regra já agendou (dentro do teto de idade). */
export function lerHistorico(regraId: string, nowMs = Date.now()): Historico {
    return new Map(podar(lerHistoricoBruto()[regraId] ?? [], nowMs).map(e => [e.k, e]));
}

/** Guarda as chaves de um agendamento novo; apara por idade e tamanho. */
export function registrarNoHistorico(regraId: string, chaves: string[], nowMs = Date.now(), inicioMs = nowMs): void {
    const todos = lerHistoricoBruto();
    const atual: Historico = new Map(podar(todos[regraId] ?? [], nowMs).map(e => [e.k, e]));
    anotarAgendamento(atual, chaves, inicioMs, nowMs);
    todos[regraId] = podar([...atual.values()], nowMs);
    gravarJson(HISTORICO_KEY, todos);
}

/** Tira chaves do histórico (gravação que falhou não pode impedir a reprise). */
export function esquecerDoHistorico(regraId: string, chaves: string[]): void {
    if (chaves.length === 0) return;
    const todos = lerHistoricoBruto();
    const lista = todos[regraId];
    if (!lista) return;
    const fora = new Set(chaves);
    // A chave que outro agendamento ainda usa só perde uma contagem: a reprise
    // que venceu sem gravar não apaga a memória do original que gravou bem.
    todos[regraId] = lista.flatMap(e => {
        if (!fora.has(e.k)) return [e];
        const n = (e.n ?? 1) - 1;
        return n > 0 ? [{ ...e, n }] : [];
    });
    gravarJson(HISTORICO_KEY, todos);
}

// ---------------------------------------------------------------------------
// Registro regra -> arquivo (só o que a regra gravou até o fim)
// ---------------------------------------------------------------------------

export interface ArquivoDaRegra {
    regraId: string;
    path: string;
    /** Quando a gravação terminou bem (Date.now()). */
    at: number;
    /** Tamanho do arquivo quando a gravação terminou. Sem ele, a faxina não apaga. */
    bytes?: number;
}

function lerArquivos(): ArquivoDaRegra[] {
    const parsed = lerJson<unknown>(ARQUIVOS_KEY, []);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is ArquivoDaRegra =>
        !!e && typeof (e as ArquivoDaRegra).regraId === 'string'
        && typeof (e as ArquivoDaRegra).path === 'string'
        && Number.isFinite((e as ArquivoDaRegra).at));
}

/** Chave de comparação de caminho (o Windows ignora a caixa e aceita os dois separadores). */
function chaveDeCaminho(caminho: string): string {
    return caminho.replace(/\\/g, '/').toLowerCase();
}

export function registrarArquivoDaRegra(regraId: string, caminho: string, nowMs = Date.now(), bytes?: number): void {
    if (!regraId || !caminho) return;
    const alvo = chaveDeCaminho(caminho);
    const resto = lerArquivos().filter(e => chaveDeCaminho(e.path) !== alvo);
    resto.push({ regraId, path: caminho, at: nowMs, ...(Number.isFinite(bytes) && (bytes as number) > 0 ? { bytes } : {}) });
    gravarJson(ARQUIVOS_KEY, resto.length > TETO_ARQUIVOS ? resto.slice(resto.length - TETO_ARQUIVOS) : resto);
}

export function arquivosDaRegra(regraId: string): ArquivoDaRegra[] {
    return lerArquivos().filter(e => e.regraId === regraId);
}

function esquecerArquivos(caminhos: string[]): void {
    if (caminhos.length === 0) return;
    const fora = new Set(caminhos.map(chaveDeCaminho));
    gravarJson(ARQUIVOS_KEY, lerArquivos().filter(e => !fora.has(chaveDeCaminho(e.path))));
}

/** Apagar a regra esquece histórico e registro. NUNCA mexe nos arquivos. */
export function esquecerRegra(regraId: string): void {
    const historico = lerHistoricoBruto();
    if (regraId in historico) {
        delete historico[regraId];
        gravarJson(HISTORICO_KEY, historico);
    }
    const arquivos = lerArquivos();
    const resto = arquivos.filter(e => e.regraId !== regraId);
    if (resto.length !== arquivos.length) gravarJson(ARQUIVOS_KEY, resto);
}

export interface ArquivoListado {
    path: string;
    mtimeMs: number;
    sizeBytes?: number;
    recording?: boolean;
}

/**
 * Quais arquivos a regra deve apagar para ficar com as últimas N. PURO.
 *
 * Só entra quem está no registro DA regra, aparece na listagem agora, não está
 * gravando, não é 🔐 protegido e tem o tamanho e a data de alteração de quando
 * foi registrado: um arquivo novo que caiu no mesmo caminho, depois de o antigo
 * ser renomeado ou apagado, não é o que a regra gravou. Protegida não conta no N.
 */
export function escolherParaApagar(
    registro: ArquivoDaRegra[],
    listados: ArquivoListado[],
    manterUltimas: number,
    protegidos: Set<string>
): string[] {
    const n = normalizarManterUltimas(manterUltimas);
    if (!n) return [];
    const protegidosChave = new Set([...protegidos].map(chaveDeCaminho));
    const porCaminho = new Map(listados.map(f => [chaveDeCaminho(f.path), f]));
    const nossos: ArquivoListado[] = [];
    for (const r of registro) {
        const f = porCaminho.get(chaveDeCaminho(r.path));
        if (!f || f.recording) continue;
        if (protegidosChave.has(chaveDeCaminho(f.path))) continue;
        if (!(f.mtimeMs > 0) || Math.abs(f.mtimeMs - r.at) > FOLGA_MTIME_MS) continue;
        // Sem tamanho no registro (ou tamanho diferente) não dá para provar que é o mesmo arquivo.
        if (!(Number(r.bytes) > 0) || f.sizeBytes !== r.bytes) continue;
        nossos.push(f);
    }
    return nossos
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(n)
        .map(f => f.path);
}

/**
 * Roda a faxina "últimas N" de UMA regra: lista as gravações, apaga o excesso
 * pelo mesmo `dvr:delete-file` da auto-faxina e poda do registro o que sumiu
 * (apagado, renomeado ou removido pela pessoa). Devolve quantos apagou.
 */
export async function limparGravacoesDaRegra(regraId: string, manterUltimas: number): Promise<number> {
    const ipc = window.ipcRenderer;
    if (!ipc?.invoke || !normalizarManterUltimas(manterUltimas)) return 0;
    const registro = arquivosDaRegra(regraId);
    if (registro.length === 0) return 0;
    const res = await ipc.invoke('dvr:list-files') as { success?: boolean; files?: ArquivoListado[] } | null;
    if (!res?.success || !Array.isArray(res.files)) return 0;

    // Sumiu da pasta (renomeado, apagado à mão): sai do registro e nunca mais é candidato.
    const presentes = new Set(res.files.map(f => chaveDeCaminho(f.path)));
    esquecerArquivos(registro.filter(r => !presentes.has(chaveDeCaminho(r.path))).map(r => r.path));

    const alvos = escolherParaApagar(arquivosDaRegra(regraId), res.files, manterUltimas, getProtectedRecordings());
    let apagados = 0;
    for (const caminho of alvos) {
        try {
            const r = await ipc.invoke('dvr:delete-file', { path: caminho }) as { success?: boolean } | null;
            if (r?.success) {
                apagados += 1;
                esquecerArquivos([caminho]);
            }
        } catch { /* fica no registro; tenta na próxima */ }
    }
    return apagados;
}
