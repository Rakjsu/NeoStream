/**
 * Dois cast:play seguidos nao deixam sessao Chromecast orfa (N132).
 *
 * A sessao em partida (LAUNCH/LOAD, ate 15 s) ainda nao era a `activeSession`,
 * entao o segundo cast:play nao achava nada para encerrar.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/** TLS falso: o `connectTransport` roda de verdade, sem rede. */
const tlsFake = await vi.hoisted(async () => {
    const { EventEmitter } = await import('node:events')
    const sockets: FakeTlsSocket[] = []

    class FakeTlsSocket extends EventEmitter {
        destroyed = false
        encerrado = false
        escritas = 0
        readonly enviado: Uint8Array[] = []
        setTimeout() { return this }
        write(b: Uint8Array) { this.escritas++; this.enviado.push(b); return true }
        end() { this.encerrado = true; this.emit('close') }
        destroy() {
            if (this.destroyed) return
            this.destroyed = true
            this.emit('close')
        }
    }

    return {
        sockets,
        connect: (_options: unknown, onConnect: () => void) => {
            const socket = new FakeTlsSocket()
            sockets.push(socket)
            onConnect()
            return socket
        },
    }
})

vi.mock('node:tls', () => ({ default: { connect: tlsFake.connect } }))

type Manipulador = (event: unknown, ...args: unknown[]) => unknown

const estado = vi.hoisted(() => ({
    handlers: new Map<string, Manipulador>(),
    ouvintesDoBrowser: new Map<string, (service: unknown) => void>(),
}))

vi.mock('electron', () => ({
    ipcMain: {
        handle: (canal: string, fn: Manipulador) => { estado.handlers.set(canal, fn) },
        on: () => undefined,
    },
}))
vi.mock('bonjour-service', () => ({
    Bonjour: class {
        find() {
            return {
                on: (evento: string, fn: (service: unknown) => void) => { estado.ouvintesDoBrowser.set(evento, fn) },
                update: () => undefined,
                stop: () => undefined,
            }
        }
        destroy() { /* noop */ }
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./dlnaHandlers', () => ({
    isLoopbackUrl: () => false,
    createLanProxyUrlFor: async (url: string) => url,
    registerCastSubtitleVtt: async () => 'http://192.168.0.2/legenda.vtt',
    revokeProxyTokensFor: () => undefined,
}))

type Manipulador2 = Manipulador

const ESPERA_DO_LAUNCH = 15000

const invocar = (canal: string, carga?: unknown) =>
    (estado.handlers.get(canal) as Manipulador2)(null, carga)

describe('cast:play enquanto outro ainda esta partindo', () => {
    beforeEach(async () => {
        vi.resetModules()
        vi.useFakeTimers()
        estado.handlers.clear()
        estado.ouvintesDoBrowser.clear()
        tlsFake.sockets.length = 0
        const mod = await import('./castHandlers')
        mod.setupCastHandlers()
        estado.ouvintesDoBrowser.get('up')?.({
            fqdn: 'sala._googlecast._tcp.local',
            name: 'Chromecast-sala',
            addresses: ['192.168.0.42'],
            txt: { fn: 'TV da Sala', md: 'Chromecast Ultra' },
        })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('o segundo cast:play fecha a sessao do primeiro que ainda esperava a TV', async () => {
        const carga = { deviceId: 'sala._googlecast._tcp.local', url: 'http://prov.tv/filme.mp4', title: 'Filme' }
        const primeiro = invocar('cast:play', carga) as Promise<{ success: boolean }>
        await vi.advanceTimersByTimeAsync(0)
        expect(tlsFake.sockets).toHaveLength(1)
        expect(tlsFake.sockets[0].encerrado).toBe(false)

        const segundo = invocar('cast:play', carga) as Promise<{ success: boolean }>
        await vi.advanceTimersByTimeAsync(0)
        expect(tlsFake.sockets).toHaveLength(2)
        expect(tlsFake.sockets[0].encerrado).toBe(true)
        expect(tlsFake.sockets[1].encerrado).toBe(false)

        await vi.advanceTimersByTimeAsync(ESPERA_DO_LAUNCH + 100)
        expect((await primeiro).success).toBe(false)
        expect((await segundo).success).toBe(false)
    })
})
