/**
 * Proxy DLNA: prazo so para o cabecalho e abort quando a TV desiste (N068).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'

const estado = vi.hoisted(() => ({
    handlers: [] as ((req: unknown, res: unknown) => unknown)[],
    sinais: [] as AbortSignal[],
    modo: 'pendente' as 'pendente' | 'responde',
}))

vi.mock('electron', () => ({ app: { getPath: () => '' }, ipcMain: { handle: () => undefined, on: () => undefined } }))
vi.mock('./logger', () => ({
    default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('./certificatePolicy', () => ({
    resolveProviderHttpsAgent: async () => undefined,
    getCertificateSettings: () => ({ approvedProviderHosts: [] }),
}))
vi.mock('./ffmpegPath', () => ({ resolveFfmpegPath: () => null }))
vi.mock('node-fetch', () => ({
    default: (_url: string, init: { signal: AbortSignal }) => {
        estado.sinais.push(init.signal)
        if (estado.modo === 'responde') {
            return Promise.resolve({ status: 200, ok: true, headers: { get: () => null }, body: null })
        }
        return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('aborted')))
        })
    },
}))
vi.mock('http', async () => {
    const { EventEmitter: Emissor } = await import('node:events')
    function createServer(handler: (req: unknown, res: unknown) => unknown) {
        estado.handlers.push(handler)
        const s = new Emissor() as InstanceType<typeof Emissor> & Record<string, unknown>
        s.listen = (_p: number, _h: string, pronto: () => void) => { pronto(); return s }
        s.address = () => ({ port: 45679 })
        s.close = () => undefined
        s.closeAllConnections = () => undefined
        return s
    }
    return { default: { createServer }, createServer }
})

async function pedir(): Promise<{ resposta: EventEmitter; terminou: Promise<unknown> }> {
    const dlna = await import('./dlnaHandlers')
    const url = await dlna.createLanProxyUrlFor('http://provedor.exemplo/filme.mp4', '192.168.0.42')
    const handler = estado.handlers[estado.handlers.length - 1]
    const resposta = Object.assign(new EventEmitter(), {
        headersSent: false,
        writableEnded: false,
        writeHead: () => undefined,
        end: () => undefined,
        destroy: () => undefined,
    })
    const u = new URL(url)
    const terminou = Promise.resolve(handler(
        { url: u.pathname + u.search, method: 'GET', headers: { host: `192.168.0.10:${u.port}` } },
        resposta,
    ))
    return { resposta, terminou }
}

beforeEach(() => {
    estado.sinais.length = 0
    estado.handlers.length = 0
    vi.useFakeTimers()
})
afterEach(async () => {
    vi.useRealTimers()
    ;(await import('./dlnaHandlers')).teardownDlna()
})

describe('fetchUpstream do proxy', () => {
    it('aborta a busca quando a TV fecha a conexao', async () => {
        estado.modo = 'pendente'
        const { resposta, terminou } = await pedir()
        await vi.advanceTimersByTimeAsync(10)
        expect(estado.sinais[0].aborted).toBe(false)
        resposta.emit('close')
        expect(estado.sinais[0].aborted).toBe(true)
        await terminou
    })

    it('desiste do provedor que nao manda o cabecalho em 15 s', async () => {
        estado.modo = 'pendente'
        const { terminou } = await pedir()
        await vi.advanceTimersByTimeAsync(14000)
        expect(estado.sinais[0].aborted).toBe(false)
        await vi.advanceTimersByTimeAsync(2000)
        expect(estado.sinais[0].aborted).toBe(true)
        await terminou
    })

    it('depois do cabecalho o corpo nao tem prazo', async () => {
        estado.modo = 'responde'
        const { terminou } = await pedir()
        await terminou
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
        expect(estado.sinais[0].aborted).toBe(false)
    })
})
