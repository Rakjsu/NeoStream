/**
 * pip:getNextEpisode: canal de resposta por contador (nunca repete), timer
 * limpo quando a resposta chega e resposta de outra janela ignorada.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { BrowserWindow } from 'electron'

type Manipulador = (event: unknown, ...args: unknown[]) => unknown

const e = vi.hoisted(() => ({
    handlers: new Map<string, Manipulador>(),
    ouvintes: new Map<string, (ev: unknown, r: unknown) => void>(),
}))

vi.mock('electron', () => ({
    BrowserWindow: class { },
    ipcMain: {
        handle: (c: string, fn: Manipulador) => { e.handlers.set(c, fn) },
        on: (c: string, fn: (ev: unknown, r: unknown) => void) => { e.ouvintes.set(c, fn) },
        removeListener: (c: string) => { e.ouvintes.delete(c) },
    },
    screen: { getPrimaryDisplay: () => ({}), getAllDisplays: () => [] },
    globalShortcut: { register: () => true, unregister: () => undefined },
}))
vi.mock('electron-store', () => ({ default: class { get() { return undefined } set() { /* noop */ } delete() { /* noop */ } } }))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const DADOS = { seriesId: '1', currentSeason: 1, currentEpisode: 1 }

describe('pip:getNextEpisode', () => {
    const enviados: { canal: string; carga: { responseChannel: string } }[] = []
    const webContents = { send: (canal: string, carga: { responseChannel: string }) => { enviados.push({ canal, carga }) } }
    const principal = { isDestroyed: () => false, webContents }

    beforeEach(async () => {
        vi.useFakeTimers()
        vi.resetModules()
        e.handlers.clear()
        e.ouvintes.clear()
        enviados.length = 0
        const mod = await import('./pipHandlers')
        mod.setupPipHandlers(principal as unknown as BrowserWindow)
    })
    afterEach(() => { vi.useRealTimers() })

    const pedir = () => e.handlers.get('pip:getNextEpisode')!(null, DADOS) as Promise<unknown>

    it('dois pedidos no mesmo instante usam canais diferentes', async () => {
        const a = pedir()
        const b = pedir()
        expect(enviados[0].carga.responseChannel).not.toBe(enviados[1].carga.responseChannel)
        expect(enviados[0].carga.responseChannel).toMatch(/^pip:nextEpisodeResponse:\d+$/)
        vi.advanceTimersByTime(10000)
        await Promise.all([a, b])
    })

    it('resposta da janela principal resolve e limpa o timer', async () => {
        const p = pedir()
        const canal = enviados[0].carga.responseChannel
        e.ouvintes.get(canal)!({ sender: webContents }, { ok: 1 })
        expect(await p).toEqual({ ok: 1 })
        expect(vi.getTimerCount()).toBe(0)
        expect(e.ouvintes.has(canal)).toBe(false)
    })

    it('resposta de outra janela e ignorada', async () => {
        const p = pedir()
        const canal = enviados[0].carga.responseChannel
        e.ouvintes.get(canal)!({ sender: {} }, { falso: true })
        expect(e.ouvintes.has(canal)).toBe(true)
        vi.advanceTimersByTime(10000)
        expect(await p).toBeNull()
        expect(e.ouvintes.has(canal)).toBe(false)
    })
})

describe('pip com janela principal por getter', () => {
    it('sem janela principal o pedido responde null e pip:state nao quebra', async () => {
        vi.resetModules()
        e.handlers.clear()
        const mod = await import('./pipHandlers')
        mod.setupPipHandlers((() => null) as never)
        expect(await (e.handlers.get('pip:getNextEpisode')!(null, DADOS) as Promise<unknown>)).toBeNull()
        const destruida = { isDestroyed: () => true, webContents: { send: vi.fn() } }
        mod.setupPipHandlers((() => destruida) as never)
        expect(await (e.handlers.get('pip:getNextEpisode')!(null, DADOS) as Promise<unknown>)).toBeNull()
        expect(destruida.webContents.send).not.toHaveBeenCalled()
    })
})
