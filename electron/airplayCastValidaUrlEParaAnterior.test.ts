/**
 * airplay:cast valida a URL e encerra a sessao anterior (N069).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Manipulador = (event: unknown, ...args: unknown[]) => unknown

const h = await vi.hoisted(async () => {
    const { Readable } = await import('node:stream')
    const state = {
        handlers: new Map<string, Manipulador>(),
        ouvintes: new Map<string, (service: unknown) => void>(),
        pedidos: [] as { host: string; path: string; body: string; timeout?: number }[],
        revogados: [] as string[],
    }
    interface Opcoes { host?: string; path?: string; timeout?: number }
    class FakeRequest {
        constructor(private options: Opcoes, private cb: (res: unknown) => void) {}
        on() { return this }
        destroy() { /* noop */ }
        end(body?: string) {
            state.pedidos.push({
                host: String(this.options.host), path: String(this.options.path),
                body: String(body ?? ''), timeout: this.options.timeout,
            })
            const r = Readable.from([]) as unknown as { statusCode: number }
            r.statusCode = 200
            this.cb(r)
        }
    }
    return { state, request: (o: Opcoes, cb: (res: unknown) => void) => new FakeRequest(o, cb) }
})

vi.mock('http', () => ({ default: { request: h.request } }))
vi.mock('electron', () => ({
    ipcMain: { handle: (c: string, fn: Manipulador) => { h.state.handlers.set(c, fn) }, on: () => undefined },
}))
vi.mock('bonjour-service', () => ({
    Bonjour: class {
        find() {
            return { on: (e: string, fn: (s: unknown) => void) => { h.state.ouvintes.set(e, fn) }, update: () => undefined, stop: () => undefined }
        }
        destroy() { /* noop */ }
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./dlnaHandlers', () => ({
    isLoopbackUrl: () => false,
    createLanProxyUrlFor: async (url: string) => url,
    revokeProxyTokensFor: (host: string) => { h.state.revogados.push(host) },
}))

const TV1 = 'tv1._airplay._tcp.local'
const TV2 = 'tv2._airplay._tcp.local'
const invocar = (canal: string, carga?: unknown) => (h.state.handlers.get(canal) as Manipulador)(null, carga)

describe('airplay:cast', () => {
    beforeEach(async () => {
        vi.resetModules()
        h.state.handlers.clear()
        h.state.pedidos.length = 0
        h.state.revogados.length = 0
        const mod = await import('./airplayHandlers')
        mod.setupAirPlayHandlers()
        for (const [id, ip] of [[TV1, '192.168.0.50'], [TV2, '192.168.0.51']]) {
            h.state.ouvintes.get('up')?.({ fqdn: id, name: id, addresses: [ip], port: 7000, txt: { model: 'AppleTV14,1' } })
        }
    })

    it('recusa URL com quebra de linha ou protocolo estranho, sem mandar nada a TV', async () => {
        for (const url of ['http://a.tv/f.mp4\nStart-Position: 99', 'file:///etc/passwd', 'javascript:1', '', 'http://a b/']) {
            const r = await invocar('airplay:cast', { deviceId: TV1, url, title: 'x' }) as { success: boolean }
            expect(r.success).toBe(false)
        }
        expect(h.state.pedidos).toHaveLength(0)
    })

    it('aceita espaco no caminho (nao injeta campo e ja funcionava)', async () => {
        const r = await invocar('airplay:cast', { deviceId: TV1, url: 'http://a.tv/meu filme.mp4', title: 'x' }) as { success: boolean }
        expect(r.success).toBe(true)
    })

    it('segundo cast para outra TV manda /stop curto na anterior e revoga os tokens dela', async () => {
        await invocar('airplay:cast', { deviceId: TV1, url: 'http://a.tv/1.mp4', title: 'a' })
        expect(await invocar('airplay:cast', { deviceId: TV2, url: 'http://a.tv/2.mp4', title: 'b' })).toEqual({ success: true })

        const stop = h.state.pedidos.find(p => p.path === '/stop')
        expect(stop).toMatchObject({ host: '192.168.0.50', timeout: 1500 })
        expect(h.state.revogados).toEqual(['192.168.0.50'])
        const ordem = h.state.pedidos.map(p => `${p.host}${p.path}`)
        expect(ordem).toEqual(['192.168.0.50/play', '192.168.0.50/stop', '192.168.0.51/play'])
    })

    it('mesma TV: sem /stop (o /play troca), mas revoga os tokens antigos', async () => {
        await invocar('airplay:cast', { deviceId: TV1, url: 'http://a.tv/1.mp4', title: 'a' })
        await invocar('airplay:cast', { deviceId: TV1, url: 'http://a.tv/2.mp4', title: 'b' })
        expect(h.state.pedidos.map(p => p.path)).toEqual(['/play', '/play'])
        expect(h.state.revogados).toEqual(['192.168.0.50'])
    })
})
