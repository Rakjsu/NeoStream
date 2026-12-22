/**
 * ⏪ Desligar e religar o timeshift em menos de 1 s apagava o buffer NOVO.
 *
 * `stopSession()` agenda a limpeza da pasta da sessão velha para 1 s depois, e
 * a pasta era uma só (`userData/timeshift`): o `timeshift:start` seguinte
 * recriava a MESMA pasta e o timer da sessão antiga apagava a nova. Cada
 * sessão agora tem a própria subpasta. Timers falsos: o teste avança o relógio
 * para o timer velho disparar de verdade.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'

type IpcHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>

const state = vi.hoisted(() => ({
    userData: '',
    handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
    /** ffmpeg de mentira: guarda os processos para o teste inspecionar. */
    processos: [] as { matou: boolean }[],
    falharListen: false,
}))

vi.mock('electron', () => ({
    ipcMain: { handle: (canal: string, fn: IpcHandler) => state.handlers.set(canal, fn) },
    app: { getPath: () => state.userData },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./ffmpegPath', () => ({ resolveFfmpegPath: () => 'ffmpeg-de-mentira' }))

// ffmpeg de mentira: escreve a playlist com 2 segmentos JÁ na chamada, para o
// waitForBuffer voltar na primeira leitura (sem depender de timer nenhum).
// O `default` não é enfeite: sem ele o módulo nem carrega ("No default export
// is defined on the child_process mock").
vi.mock('child_process', () => {
    const spawn = (_bin: string, args: string[]) => {
        const playlist = args[args.length - 1] as string
        const dir = path.dirname(playlist)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'seg00000.ts'), 'x'.repeat(1024))
        fs.writeFileSync(path.join(dir, 'seg00001.ts'), 'x'.repeat(1024))
        fs.writeFileSync(playlist, '#EXTM3U\n#EXTINF:4,\nseg00000.ts\n#EXTINF:4,\nseg00001.ts\n')
        const proc = new EventEmitter() as EventEmitter & {
            stderr: EventEmitter
            kill: () => void
        }
        proc.stderr = new EventEmitter()
        const registro = { matou: false }
        proc.kill = () => { registro.matou = true }
        state.processos.push(registro)
        return proc
    }
    return { spawn, default: { spawn } }
})

// Servidor de mentira: nenhum socket de verdade, e o listen responde na hora
// (o handler dá await nele).
vi.mock('node:http', () => ({
    default: {
        createServer: () => {
            const server = new EventEmitter() as EventEmitter & {
                listen: (porta: number, host: string, cb: () => void) => void
                address: () => { port: number }
                close: () => void
            }
            server.listen = (_porta, _host, cb) => {
                if (state.falharListen) queueMicrotask(() => server.emit('error', new Error('EADDRINUSE')))
                else cb()
            }
            server.address = () => ({ port: 45678 })
            server.close = () => undefined
            return server
        },
    },
}))

import { setupTimeshiftHandlers, teardownTimeshift } from './timeshiftHandlers'

const raiz = () => path.join(state.userData, 'timeshift')
const invoke = (canal: string, arg?: unknown) =>
    (state.handlers.get(canal) as IpcHandler)(null, arg) as Promise<{ success: boolean; url?: string; error?: string }>
const URL_CANAL = { url: 'http://provedor.tv/live/42.ts' }
const subpastas = () => (fs.existsSync(raiz()) ? fs.readdirSync(raiz()) : [])

describe('timeshift: cada sessao tem a sua pasta', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        state.handlers.clear()
        state.processos.length = 0
        state.falharListen = false
        state.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'neostream-ts-'))
        setupTimeshiftHandlers()
    })
    afterEach(() => {
        teardownTimeshift()
        vi.useRealTimers()
        fs.rmSync(state.userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 })
    })

    it('religar em menos de 1 s mantem o buffer novo quando o timer velho dispara', async () => {
        expect((await invoke('timeshift:start', URL_CANAL)).success).toBe(true)
        const primeira = subpastas()
        await invoke('timeshift:stop')
        expect((await invoke('timeshift:start', URL_CANAL)).success).toBe(true)
        const nova = subpastas().filter(n => !primeira.includes(n))
        expect(nova).toHaveLength(1)

        await vi.advanceTimersByTimeAsync(1500)

        expect(fs.existsSync(path.join(raiz(), nova[0], 'buffer.m3u8')), 'o timer velho apagou o buffer novo').toBe(true)
        expect(subpastas(), 'a pasta da sessao encerrada nao foi limpa').toEqual(nova)
    })

    it('falha no start nao deixa subpasta nem ffmpeg para tras', async () => {
        state.falharListen = true
        const r = await invoke('timeshift:start', URL_CANAL)
        expect(r.success).toBe(false)
        expect(state.processos[0]?.matou, 'o ffmpeg do start que falhou ficou vivo').toBe(true)
        expect(subpastas()).toEqual([])
    })

    it('dois starts seguidos: so o ultimo vira sessao e o primeiro e desfeito', async () => {
        const a = invoke('timeshift:start', URL_CANAL)
        const b = invoke('timeshift:start', URL_CANAL)
        const [ra, rb] = await Promise.all([a, b])
        expect(ra.success).toBe(false)
        expect(rb.success).toBe(true)
        expect(state.processos[0].matou).toBe(true)
        expect(state.processos[1].matou).toBe(false)

        await vi.advanceTimersByTimeAsync(1500)
        expect(subpastas()).toHaveLength(1)
    })
})
