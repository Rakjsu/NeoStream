/**
 * O proxy de midia do DLNA (0.0.0.0) fecha quando nao ha mais cast (N134).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const estado = vi.hoisted(() => ({
    servidores: [] as { fechou: number }[],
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
vi.mock('http', async () => {
    const { EventEmitter } = await import('node:events')
    function createServer() {
        const registro = { fechou: 0 }
        estado.servidores.push(registro)
        const s = new EventEmitter() as InstanceType<typeof EventEmitter> & Record<string, unknown>
        s.listen = (_p: number, _h: string, pronto: () => void) => { pronto(); return s }
        s.address = () => ({ port: 45000 + estado.servidores.length })
        s.close = () => { registro.fechou++ }
        s.closeAllConnections = () => undefined
        return s
    }
    return { default: { createServer }, createServer }
})

const DOIS_MIN_E_UM = 2 * 60 * 1000 + 1000

beforeEach(() => {
    estado.servidores.length = 0
    vi.useFakeTimers()
})
afterEach(async () => {
    ;(await import('./dlnaHandlers')).teardownDlna()
    vi.useRealTimers()
})

describe('proxy DLNA ocioso', () => {
    it('segue de pe enquanto o cast tem token valido', async () => {
        const dlna = await import('./dlnaHandlers')
        const url = await dlna.createLanProxyUrlFor('http://127.0.0.1:47000/a.m3u8', '192.168.0.42')
        await vi.advanceTimersByTimeAsync(10 * DOIS_MIN_E_UM)
        expect(estado.servidores).toHaveLength(1)
        expect(estado.servidores[0].fechou).toBe(0)

        // a URL entregue a TV continua a mesma porta
        const outra = await dlna.createLanProxyUrlFor('http://127.0.0.1:47000/b.m3u8', '192.168.0.42')
        expect(new URL(outra).port).toBe(new URL(url).port)
    })

    it('fecha depois do stop (tokens revogados) e recria no proximo cast', async () => {
        const dlna = await import('./dlnaHandlers')
        await dlna.createLanProxyUrlFor('http://127.0.0.1:47000/a.m3u8', '192.168.0.42')
        dlna.revokeProxyTokensFor('192.168.0.42')
        await vi.advanceTimersByTimeAsync(DOIS_MIN_E_UM)
        expect(estado.servidores[0].fechou).toBe(1)

        await dlna.createLanProxyUrlFor('http://127.0.0.1:47000/c.m3u8', '192.168.0.42')
        expect(estado.servidores).toHaveLength(2)
    })

    it('so conta como ocioso sem sessao DLNA e sem remux ativo (guarda estrutural)', () => {
        const fonte = fs.readFileSync(path.join(__dirname, 'dlnaHandlers.ts'), 'utf8')
        const corpo = fonte.slice(fonte.indexOf('function proxyEstaOcioso')).split('\n}')[0]
        expect(corpo).toContain('activeTranscodes.size === 0')
        expect(corpo).toContain('castSession === null')
        for (const mapa of ['proxyUrls', 'transcodeUrls', 'proxySubtitles', 'castSubtitles']) {
            expect(corpo).toContain(mapa)
        }
    })
})
