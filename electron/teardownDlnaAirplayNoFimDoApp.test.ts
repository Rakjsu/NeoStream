/**
 * Fechar o app encerra o DLNA e o AirPlay (N006).
 *
 * O proxy de mídia do DLNA escuta em 0.0.0.0 e cada remux é um ffmpeg; o
 * AirPlay mantém um socket mDNS (bonjour). O `before-quit` só encerrava o
 * Chromecast, então o main saía deixando ffmpeg órfão e porta aberta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const estado = vi.hoisted(() => ({
    servidores: [] as { fechou: number; cortouConexoes: number }[],
    bonjour: { destruiu: 0, parou: 0 },
}))

vi.mock('electron', () => ({ ipcMain: { handle: () => undefined, on: () => undefined } }))
vi.mock('./logger', () => ({
    default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('./certificatePolicy', () => ({
    resolveProviderHttpsAgent: async () => undefined,
    getCertificateSettings: () => ({ approvedProviderHosts: [] }),
}))
vi.mock('./ffmpegPath', () => ({ resolveFfmpegPath: () => null }))
vi.mock('bonjour-service', () => ({
    Bonjour: class {
        find() {
            return { on: () => undefined, update: () => undefined, stop: () => { estado.bonjour.parou++ } }
        }
        destroy() { estado.bonjour.destruiu++ }
    },
}))
vi.mock('http', async () => {
    const { EventEmitter } = await import('node:events')
    function createServer() {
        const registro = { fechou: 0, cortouConexoes: 0 }
        estado.servidores.push(registro)
        const s = new EventEmitter() as InstanceType<typeof EventEmitter> & Record<string, unknown>
        s.listen = (_p: number, _h: string, pronto: () => void) => { pronto(); return s }
        s.address = () => ({ port: 45678 })
        s.close = () => { registro.fechou++ }
        s.closeAllConnections = () => { registro.cortouConexoes++ }
        return s
    }
    return { default: { createServer }, createServer }
})

beforeEach(() => {
    estado.servidores.length = 0
    estado.bonjour.destruiu = 0
    estado.bonjour.parou = 0
})

describe('teardownDlna', () => {
    it('fecha o proxy de mídia e a próxima necessidade sobe um novo', async () => {
        const dlna = await import('./dlnaHandlers')
        await dlna.createLanProxyUrlFor('http://127.0.0.1:47000/a.m3u8', '192.168.0.42')
        expect(estado.servidores).toHaveLength(1)

        dlna.teardownDlna()
        expect(estado.servidores[0].fechou).toBe(1)
        expect(estado.servidores[0].cortouConexoes).toBe(1)

        // idempotente: segundo teardown não fecha de novo
        dlna.teardownDlna()
        expect(estado.servidores[0].fechou).toBe(1)

        await dlna.createLanProxyUrlFor('http://127.0.0.1:47000/b.m3u8', '192.168.0.42')
        expect(estado.servidores).toHaveLength(2)
    })
})

describe('teardownAirplay', () => {
    it('para a busca mDNS e destrói o bonjour, uma vez só', async () => {
        const airplay = await import('./airplayHandlers')
        airplay.setupAirPlayHandlers()

        airplay.teardownAirplay()
        airplay.teardownAirplay()

        expect(estado.bonjour.parou).toBe(1)
        expect(estado.bonjour.destruiu).toBe(1)
    })
})

describe('before-quit do main', () => {
    it('chama teardownDlna e teardownAirplay', () => {
        const fonte = fs.readFileSync(path.join(__dirname, 'main.ts'), 'utf8')
        const linha = fonte.split('\n').find(l => l.includes("app.on('before-quit'")) ?? ''
        expect(linha).toContain('teardownDlna()')
        expect(linha).toContain('teardownAirplay()')
    })
})
