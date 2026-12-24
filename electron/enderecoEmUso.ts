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
/** Contato bom com o endereço em uso vale isto; depois, tocar algo confere de novo. */
export const VALIDADE_DO_CONTATO_MS = 60_000
/** Com a reserva em uso e caindo, o principal é sondado no máximo uma vez por esta janela. */
export const JANELA_SONDA_DE_VOLTA_MS = 15_000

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
    /** Última vez que o endereço em uso foi conferido ou respondeu bem. */
    ultimaConferencia: number
    garantindo: Promise<void> | null
    voltando: Promise<boolean> | null
    ultimaSondaDeVolta: number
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
        r = { usandoReserva: false, ultimaConfirmacaoDaReserva: 0, ultimoTesteDoPrincipal: 0, confirmando: null, testandoPrincipal: false, ultimaConferencia: 0, garantindo: null, voltando: null, ultimaSondaDeVolta: 0 }
        registros.set(chave, r)
    }
    return r
}

/** O registro ainda é o da lista? A reserva pode ter sido editada (ou apagada) com a sonda em voo. */
function aindaVale(chave: string, r: Registro): boolean {
    return registros.get(chave) === r
}

function avisar(chave: string, r: Registro, principal: string, usandoReserva: boolean): void {
    if (!aindaVale(chave, r)) return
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
                avisar(chave, r, principal, false)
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
 * Adianta conferir se dá para ir à reserva agora? Não, quando ela acabou de
 * falhar: com os dois endereços fora do ar, cada pedido esperaria à toa.
 */
export function podeIrParaReserva(chave: string, agora: number = Date.now()): boolean {
    const r = registros.get(chave)
    return !r || r.usandoReserva || r.confirmando !== null || agora - r.ultimaConfirmacaoDaReserva >= JANELA_CONFIRMAR_RESERVA_MS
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
            if (!(await sonda(reserva)) || !aindaVale(chave, r)) return false
            r.usandoReserva = true
            r.ultimoTesteDoPrincipal = Date.now()
            avisar(chave, r, principal, true)
            return true
        } catch {
            return false
        } finally {
            r.confirmando = null
        }
    })()
    return r.confirmando
}

/** Um pedido ao provedor deu certo: o endereço em uso está bom, o relógio da conferência recomeça. */
export function registrarContatoBom(chave: string, agora: number = Date.now()): void {
    registro(chave).ultimaConferencia = agora
}

/**
 * A reserva está em uso e falhou por conexão: confere o principal na hora e,
 * se ele responde, volta para ele. Uma sonda em voo por vez e uma por janela
 * curta. Devolve true quando o principal passou a ser o endereço em uso.
 */
export async function voltarAoPrincipalSePossivel(
    chave: string,
    principal: string,
    sonda: Sonda | null,
    agora: number = Date.now()
): Promise<boolean> {
    const r = registros.get(chave)
    if (!r || !sonda) return false
    if (r.voltando) return r.voltando
    if (!r.usandoReserva) return true
    if (agora - r.ultimaSondaDeVolta < JANELA_SONDA_DE_VOLTA_MS) return false
    r.ultimaSondaDeVolta = agora
    r.voltando = (async () => {
        try {
            if (!(await sonda(principal))) return false
            if (r.usandoReserva) {
                r.usandoReserva = false
                avisar(chave, r, principal, false)
            }
            r.ultimaConferencia = Date.now()
            return true
        } catch {
            return false
        } finally {
            r.voltando = null
        }
    })()
    return r.voltando
}

/**
 * Antes de entregar uma URL de reprodução (que não faz rede): se o último
 * contato bom com o endereço em uso tem mais de VALIDADE_DO_CONTATO_MS, confere
 * o principal com prazo curto (a `sonda` já traz o prazo) e troca para a
 * reserva, ou volta ao principal, conforme responderem. Chamadas simultâneas
 * dividem a mesma conferência. Sem reserva: retorno imediato, sem rede.
 */
export function garantirEnderecoEmUso(
    chave: string,
    principal: string,
    reserva: string | undefined,
    sonda: Sonda | null,
    agora: number = Date.now()
): Promise<void> {
    if (!reserva || !sonda) return Promise.resolve()
    const r = registro(chave)
    if (r.garantindo) return r.garantindo
    if (agora - r.ultimaConferencia < VALIDADE_DO_CONTATO_MS) return Promise.resolve()
    r.garantindo = (async () => {
        try {
            if (await sonda(principal)) {
                if (r.usandoReserva) {
                    r.usandoReserva = false
                    avisar(chave, r, principal, false)
                }
            } else if (!r.usandoReserva) {
                await trocarParaReservaSePossivel(chave, principal, reserva, sonda)
            }
        } catch { /* a conferência nunca derruba o pedido de URL */ } finally {
            // Mesmo sem ninguém respondendo: sem isto cada abertura esperaria o prazo de novo.
            r.ultimaConferencia = Date.now()
            r.garantindo = null
        }
    })()
    return r.garantindo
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
