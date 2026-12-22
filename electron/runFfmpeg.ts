/**
 * Roda um ffmpeg de curta duração (converter para MP4, clipe, miniatura) com
 * rede de segurança: nunca fica pendurado e nunca mata uma conversão saudável.
 *
 * - `stallMs`: mata se NADA chegar do ffmpeg (stdout/stderr) por tanto tempo.
 *   Conversão longa é saudável enquanto avança: quem chama passa
 *   `-progress pipe:1`, que faz o ffmpeg avisar a cada ~0,5 s mesmo com
 *   `-loglevel error`. Gravação de horas demora, e isso não é falha.
 * - `totalMs`: teto de tempo total (só pra jobs de duração conhecida, como a
 *   miniatura e o clipe).
 * - `signal`: cancelamento de fora (ex.: o app fechando).
 *
 * No Windows o processo pode emitir só 'exit' e o 'close' nunca vir (um filho
 * do Chromium herda o pipe de stderr). Mesmo padrão do DVR: depois do 'exit'
 * espera `graceMs` pelo 'close' e finaliza de qualquer jeito.
 *
 * Quem chama é dono dos arquivos: este helper NÃO apaga nada. O stdin é
 * 'ignore' (não há o que escrever, logo não há EPIPE de stdin).
 */
import { spawn } from 'child_process'

export interface RunFfmpegOptions {
    stallMs?: number
    totalMs?: number
    /** Quantos bytes do fim do stderr guardar pra mensagem de erro. */
    tailBytes?: number
    /** Espera entre o 'exit' e o 'close' que talvez nunca venha. */
    graceMs?: number
    signal?: AbortSignal
}

export type FfmpegFailReason = 'stall' | 'timeout' | 'aborted' | 'exit' | 'spawn'

export class FfmpegRunError extends Error {
    constructor(message: string, readonly reason: FfmpegFailReason, readonly code: number | null = null) {
        super(message)
        this.name = 'FfmpegRunError'
    }
}

export const FFMPEG_EXIT_CLOSE_GRACE_MS = 8000

export function runFfmpeg(exe: string, args: string[], options: RunFfmpegOptions = {}): Promise<void> {
    const { stallMs, totalMs, tailBytes = 400, graceMs = FFMPEG_EXIT_CLOSE_GRACE_MS, signal } = options
    return new Promise<void>((resolve, reject) => {
        let tail = ''
        let settled = false
        let lastActivity = Date.now()
        let stallTimer: ReturnType<typeof setInterval> | undefined
        let totalTimer: ReturnType<typeof setTimeout> | undefined
        let graceTimer: ReturnType<typeof setTimeout> | undefined

        const proc = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

        const finish = (erro?: FfmpegRunError) => {
            if (settled) return
            settled = true
            if (stallTimer) clearInterval(stallTimer)
            if (totalTimer) clearTimeout(totalTimer)
            if (graceTimer) clearTimeout(graceTimer)
            signal?.removeEventListener('abort', onAbort)
            if (erro) reject(erro)
            else resolve()
        }
        const matar = (erro: FfmpegRunError) => {
            try { proc.kill('SIGKILL') } catch { /* já morreu */ }
            finish(erro)
        }
        const fimPorCodigo = (code: number | null) => {
            if (code === 0) finish()
            else finish(new FfmpegRunError(tail.trim().slice(-300) || `ffmpeg saiu com código ${code}`, 'exit', code))
        }
        function onAbort() { matar(new FfmpegRunError('cancelado', 'aborted')) }

        proc.stdout?.on('data', () => { lastActivity = Date.now() })
        proc.stderr?.on('data', (chunk: Buffer) => {
            lastActivity = Date.now()
            tail = (tail + chunk.toString()).slice(-tailBytes)
        })
        proc.on('error', (err) => finish(new FfmpegRunError(err.message, 'spawn')))
        proc.on('close', fimPorCodigo)
        proc.on('exit', (code) => {
            if (settled || graceTimer) return
            graceTimer = setTimeout(() => fimPorCodigo(code), graceMs)
        })

        if (stallMs && stallMs > 0) {
            stallTimer = setInterval(() => {
                if (Date.now() - lastActivity >= stallMs) {
                    matar(new FfmpegRunError('ffmpeg parou de responder', 'stall'))
                }
            }, Math.max(50, Math.min(5000, Math.floor(stallMs / 4))))
            stallTimer.unref?.()
        }
        if (totalMs && totalMs > 0) {
            totalTimer = setTimeout(() => matar(new FfmpegRunError('tempo esgotado', 'timeout')), totalMs)
            totalTimer.unref?.()
        }
        if (signal) {
            if (signal.aborted) onAbort()
            else signal.addEventListener('abort', onAbort, { once: true })
        }
    })
}
