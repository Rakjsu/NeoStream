/**
 * Endereço do provedor em uso: o principal ou o reserva.
 *
 * Só quem FALA com o provedor (catálogo, URLs de canal/filme/episódio, EPG)
 * lê o endereço daqui. A identidade da lista (id, `url` gravado, ledger, casamento
 * por url+username, favoritos) continua sempre no endereço PRINCIPAL, e o
 * estado deste módulo vive só em memória: o próximo início do app começa no
 * principal.
 *
 * Módulo sem 'electron' para ser testável. A conferência de um endereço
 * (`sonda`) é passada por quem sabe falar com o provedor (XtreamClient).
 */

/** Com o app aberto, de quanto em quanto tempo o principal é testado de novo. */
export const JANELA_VOLTA_AO_PRINCIPAL_MS = 10 * 60_000
/** Depois de a reserva falhar (ou não aparecer), espera isto antes de confirmá-la de novo. */
export const JANELA_CONFIRMAR_RESERVA_MS = 60_000

export type Sonda = (endereco: string) => Promise<boolean>

export interface EstadoDoEndereco {
    usandoReserva: boolean
    /** Última vez que a reserva foi confirmada (ou recusada): limita uma tentativa por janela. */
    ultimaConfirmacaoDaReserva: number
    /** Última vez que o principal foi testado enquanto a reserva estava em uso. */
    ultimoTesteDoPrincipal: number
}

const ERRO_DE_CONEXAO = /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNABORTED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|EPIPE|socket hang up|timeout|timed out|certificate|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY/i
const ERRO_5XX = /^HTTP 5\d\d\b/

/**
 * A falha é do caminho até o servidor (e não do cadastro)? DNS, recusada, sem
 * resposta, certificado inválido e 5xx contam. Usuário/senha recusados,
 * 401/403/404 e resposta vazia NÃO: trocar de servidor não resolveria.
 * Percorre a cadeia de `cause`, porque o XtreamClient reembrulha os erros.
 */
export function erroDeConexao(erro: unknown): boolean {
    const vistos = new Set<unknown>()
    let atual: unknown = erro
    while (atual && typeof atual === 'object' && !vistos.has(atual)) {
        vistos.add(atual)
        const e = atual as { code?: unknown; message?: unknown; cause?: unknown; response?: { status?: unknown } }
        const status = Number(e.response?.status)
        if (Number.isFinite(status) && status >= 500 && status <= 599) return true
        if (typeof e.code === 'string' && ERRO_DE_CONEXAO.test(e.code)) return true
        const mensagem = typeof e.message === 'string' ? e.message : ''
        if (ERRO_5XX.test(mensagem)) return true
        // "Usuário ou senha incorretos" e "HTTP 4xx" nunca casam aqui.
        if (!/^HTTP \d{3}/.test(mensagem) && ERRO_DE_CONEXAO.test(mensagem)) return true
        atual = e.cause
    }
    return false
}

export interface EntradaDaTroca {
    temReserva: boolean
    usandoReserva: boolean
    ultimaConfirmacaoDaReserva: number
    confirmacaoEmVoo: boolean
    agora: number
}

/** Vale confirmar a reserva agora? Uma por janela e uma por vez. */
export function devoConfirmarReserva(e: EntradaDaTroca): boolean {
    if (!e.temReserva || e.usandoReserva || e.confirmacaoEmVoo) return false
    return e.agora - e.ultimaConfirmacaoDaReserva >= JANELA_CONFIRMAR_RESERVA_MS
}

export interface EntradaDaVolta {
    usandoReserva: boolean
    ultimoTesteDoPrincipal: number
    testeEmVoo: boolean
    agora: number
}

/** Hora de testar o principal de novo? */
export function devoTestarOPrincipal(e: EntradaDaVolta): boolean {
    if (!e.usandoReserva || e.testeEmVoo) return false
    return e.agora - e.ultimoTesteDoPrincipal >= JANELA_VOLTA_AO_PRINCIPAL_MS
}

interface Registro extends EstadoDoEndereco {
    confirmando: Promise<boolean> | null
    testandoPrincipal: boolean
}

const registros = new Map<string, Registro>()

type Ouvinte = (e: { principal: string; usandoReserva: boolean }) => void
const ouvintes = new Set<Ouvinte>()

/** Avisa quando o app passa a usar a reserva ou volta ao principal. */
export function aoMudarDeEndereco(ouvinte: Ouvinte): () => void {
    ouvintes.add(ouvinte)
    return () => { ouvintes.delete(ouvinte) }
}

/** Chave da lista: sempre pelo endereço PRINCIPAL + usuário (a identidade). */
export function chaveDaLista(principal: string, usuario: string): string {
    return `${principal.trim().replace(/\/+$/, '')}|${usuario}`
}

function registro(chave: string): Registro {
    let r = registros.get(chave)
    if (!r) {
        r = { usandoReserva: false, ultimaConfirmacaoDaReserva: 0, ultimoTesteDoPrincipal: 0, confirmando: null, testandoPrincipal: false }
        registros.set(chave, r)
    }
    return r
}

function avisar(principal: string, usandoReserva: boolean): void {
    for (const ouvinte of ouvintes) {
        try { ouvinte({ principal, usandoReserva }) } catch { /* ouvinte não derruba o provedor */ }
    }
}

/**
 * Endereço para FALAR com o provedor agora. Sem reserva cadastrada devolve o
 * principal sem tocar em estado nenhum (comportamento de sempre). Com a reserva
 * em uso, dispara em segundo plano (sem esperar) o teste do principal quando a
 * janela venceu; só as PRÓXIMAS chamadas mudam de endereço.
 */
export function enderecoEmUso(
    chave: string,
    principal: string,
    reserva: string | undefined,
    sonda: Sonda | null,
    agora: number = Date.now()
): string {
    if (!reserva) return principal
    const r = registros.get(chave)
    if (!r?.usandoReserva) return principal

    if (sonda && devoTestarOPrincipal({ usandoReserva: true, ultimoTesteDoPrincipal: r.ultimoTesteDoPrincipal, testeEmVoo: r.testandoPrincipal, agora })) {
        r.testandoPrincipal = true
        r.ultimoTesteDoPrincipal = agora
        void sonda(principal).then(ok => {
            if (ok && r.usandoReserva) {
                r.usandoReserva = false
                avisar(principal, false)
            }
        }).catch(() => { /* segue na reserva */ }).finally(() => { r.testandoPrincipal = false })
    }
    return reserva
}

/** Está usando a reserva (só consulta; não dispara teste). */
export function usandoReserva(chave: string): boolean {
    return registros.get(chave)?.usandoReserva === true
}

/**
 * O principal falhou por conexão: confirma que a reserva responde e autentica
 * e, se sim, passa a usá-la. Uma confirmação em voo por vez (chamadas
 * simultâneas esperam a mesma) e uma tentativa por janela. Devolve true quando
 * a reserva está em uso depois da chamada.
 */
export async function trocarParaReservaSePossivel(
    chave: string,
    principal: string,
    reserva: string | undefined,
    sonda: Sonda | null,
    agora: number = Date.now()
): Promise<boolean> {
    if (!reserva || !sonda) return false
    const r = registro(chave)
    if (r.confirmando) return r.confirmando
    if (r.usandoReserva) return true
    if (!devoConfirmarReserva({ temReserva: true, usandoReserva: false, ultimaConfirmacaoDaReserva: r.ultimaConfirmacaoDaReserva, confirmacaoEmVoo: false, agora })) {
        return false
    }
    r.ultimaConfirmacaoDaReserva = agora
    r.confirmando = (async () => {
        try {
            if (!(await sonda(reserva))) return false
            r.usandoReserva = true
            r.ultimoTesteDoPrincipal = Date.now()
            avisar(principal, true)
            return true
        } catch {
            return false
        } finally {
            r.confirmando = null
        }
    })()
    return r.confirmando
}

/** Esquece o estado (troca de lista, reserva editada ou apagada). */
export function esquecerEndereco(chave?: string): void {
    if (chave === undefined) registros.clear()
    else registros.delete(chave)
}

/** A reserva é um endereço aceitável (só http/https, tamanho, sem credencial embutida)? */
export const TAMANHO_MAXIMO_DO_ENDERECO = 2048
export function enderecoDeReservaValido(valor: unknown): valor is string {
    if (typeof valor !== 'string' || !valor || valor.length > TAMANHO_MAXIMO_DO_ENDERECO) return false
    try {
        const u = new URL(valor)
        return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
    } catch {
        return false
    }
}
