/**
 * Recuperação da janela principal quando o processo do renderer cai (N033).
 *
 * Sem isso, um crash do renderer (OOM, GPU, kill) deixava a janela branca e
 * parada: o usuário tinha que fechar o app na mão. Agora o main registra o
 * motivo e recarrega a página, com limite de tentativas por minuto para não
 * entrar em loop quando o crash é determinístico.
 *
 * Módulo puro: nada de importar 'electron' (só tipos mínimos), assim dá para
 * testar com um EventEmitter falso.
 */

export const MAX_RECARGAS_POR_MINUTO = 3
export const JANELA_DO_LIMITE_MS = 60_000
/** Quanto esperar a janela voltar sozinha ('responsive') antes de recarregar. */
export const ESPERA_TRAVADA_MS = 15_000

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ouvinte = (...args: any[]) => void

export interface WebContentsLike {
    on(evento: string, ouvinte: Ouvinte): unknown
    reload(): void
    isDestroyed(): boolean
}

export interface AppLike {
    on(evento: string, ouvinte: Ouvinte): unknown
}

export interface LogLike {
    info(...a: unknown[]): void
    warn(...a: unknown[]): void
    error(...a: unknown[]): void
}

/** Conta recargas numa janela deslizante; true = pode recarregar agora. */
export function criarLimitador(max = MAX_RECARGAS_POR_MINUTO, janelaMs = JANELA_DO_LIMITE_MS, agora: () => number = Date.now) {
    let marcas: number[] = []
    return function podeRecarregar(): boolean {
        const t = agora()
        marcas = marcas.filter(m => t - m < janelaMs)
        if (marcas.length >= max) return false
        marcas.push(t)
        return true
    }
}

export interface OpcoesRecuperacao {
    log: LogLike
    podeRecarregar?: () => boolean
    /** true enquanto o app está fechando: não recarrega nada nesse período. */
    saindo?: () => boolean
    esperaTravadaMs?: number
    setTimer?: (fn: () => void, ms: number) => unknown
    clearTimer?: (t: unknown) => void
}

export function recuperarJanela(wc: WebContentsLike, opts: OpcoesRecuperacao): void {
    const { log } = opts
    const pode = opts.podeRecarregar ?? criarLimitador()
    const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
    const espera = opts.esperaTravadaMs ?? ESPERA_TRAVADA_MS
    let timerTravada: unknown = null

    const recarregar = (motivo: string) => {
        if (wc.isDestroyed()) return
        if (opts.saindo?.()) {
            log.info(`Janela: app fechando; sem recarga (${motivo})`)
            return
        }
        if (!pode()) {
            log.error(`Janela: limite de recargas atingido (${MAX_RECARGAS_POR_MINUTO}/min); sem nova tentativa (${motivo})`)
            return
        }
        log.warn(`Janela: recarregando (${motivo})`)
        try { wc.reload() } catch (e) { log.error('Janela: falha ao recarregar', e) }
    }

    wc.on('render-process-gone', (_e: unknown, detalhes: { reason?: string; exitCode?: number } = {}) => {
        const { reason = 'desconhecido', exitCode } = detalhes
        log.error(`Janela: processo do renderer caiu (reason=${reason}, exitCode=${exitCode})`)
        if (reason === 'clean-exit') return
        // O crash já vai recarregar: o timer de 'unresponsive' não pode recarregar de novo.
        if (timerTravada) { clearTimer(timerTravada); timerTravada = null }
        recarregar(`render-process-gone:${reason}`)
    })

    wc.on('unresponsive', () => {
        log.warn('Janela: página sem resposta')
        if (timerTravada) clearTimer(timerTravada)
        timerTravada = setTimer(() => {
            timerTravada = null
            recarregar('unresponsive')
        }, espera)
    })

    wc.on('responsive', () => {
        if (timerTravada) {
            clearTimer(timerTravada)
            timerTravada = null
            log.info('Janela: voltou a responder')
        }
    })
}

/** Só registra: processos filhos (GPU, utilitários) caindo não derrubam a janela. */
export function registrarFilhosCaidos(app: AppLike, log: LogLike): void {
    app.on('child-process-gone', (_e: unknown, detalhes: { type?: string; reason?: string; exitCode?: number; name?: string } = {}) => {
        if (detalhes.reason === 'clean-exit') return
        log.error(`Processo filho caiu (type=${detalhes.type}, name=${detalhes.name ?? '-'}, reason=${detalhes.reason}, exitCode=${detalhes.exitCode})`)
    })
}
