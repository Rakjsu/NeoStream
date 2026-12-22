/**
 * 🔒 Trocar para um perfil infantil (ou com parental) fecha o PiP e o
 * multi-view destacado: o reload só recarrega a janela principal, e as outras
 * seguiam tocando o conteúdo do perfil anterior. O renderer pede pelos canais
 * `pip:close` e `multiview:close`; aqui se prova que o main FECHA de verdade e
 * que o preload deixa a janela principal chamar o canal novo.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { BrowserWindow } from 'electron'

type Manipulador = (event: unknown, ...args: unknown[]) => unknown

const estado = vi.hoisted(() => {
    const criadas: JanelaFalsa[] = []
    class JanelaFalsa {
        fechou = false
        carregou: unknown[] = []
        private destruida = false
        readonly webContents = { on: () => undefined, send: () => undefined }
        constructor() { criadas.push(this) }
        on() { return this }
        close() { this.fechou = true; this.destruida = true }
        isDestroyed() { return this.destruida }
        focus() { /* noop */ }
        getBounds() { return { x: 0, y: 0, width: 400, height: 250 } }
        setPosition() { /* noop */ }
        setAlwaysOnTop() { /* noop */ }
        setMenuBarVisibility() { /* noop */ }
        setIgnoreMouseEvents() { /* noop */ }
        loadURL(...args: unknown[]) { this.carregou = args; return Promise.resolve() }
        loadFile(...args: unknown[]) { this.carregou = args; return Promise.resolve() }
        show() { /* noop */ }
        moveTop() { /* noop */ }
        isAlwaysOnTop() { return true }
    }
    const TELA = { id: 1, label: 'M', size: { width: 1920, height: 1080 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
    return { criadas, JanelaFalsa, TELA, handlers: new Map<string, Manipulador>() }
})

vi.mock('electron', () => ({
    BrowserWindow: estado.JanelaFalsa,
    ipcMain: { handle: (canal: string, fn: Manipulador) => { estado.handlers.set(canal, fn) }, on: () => undefined },
    screen: { getPrimaryDisplay: () => estado.TELA, getAllDisplays: () => [estado.TELA] },
    globalShortcut: { register: () => true, unregister: () => undefined },
}))
vi.mock('electron-store', () => ({ default: class { get() { return undefined } set() { /* noop */ } delete() { /* noop */ } } }))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const invocar = (canal: string, carga?: unknown) => (estado.handlers.get(canal) as Manipulador)(null, carga)

describe('multi-view destacado', () => {
    beforeEach(async () => {
        vi.resetModules()
        estado.handlers.clear()
        estado.criadas.length = 0
        const principal = new estado.JanelaFalsa()
        const mod = await import('./pipHandlers')
        mod.setupPipHandlers(principal as unknown as BrowserWindow)
        estado.criadas.length = 0
    })

    it('multiview:close fecha a janela aberta e some do "há janela destacada"', async () => {
        const mod = await import('./pipHandlers')
        await invocar('multiview:open', { initialChannelId: 1 })
        const janela = estado.criadas[0]
        expect(janela.fechou).toBe(false)
        expect(mod.hasDetachedPlaybackWindow()).toBe(true)

        await invocar('multiview:close')
        expect(janela.fechou).toBe(true)
        expect(mod.hasDetachedPlaybackWindow()).toBe(false)
    })

    it('leva para a janela nova o destrave por PIN da principal (e só quando houve)', async () => {
        await invocar('multiview:open', { initialChannelId: 7, parentalLiberado: true })
        expect(JSON.stringify(estado.criadas[0].carregou)).toContain('/multiview?initial=7&liberado=1')
        await invocar('multiview:close')
        await invocar('multiview:open', { initialChannelId: 7, parentalLiberado: false })
        expect(JSON.stringify(estado.criadas[1].carregou)).toContain('/multiview?initial=7"')
    })

    it('multiview:close sem janela aberta não quebra', async () => {
        await expect(Promise.resolve(invocar('multiview:close'))).resolves.toBe(true)
    })

    it('o preload deixa a janela principal pedir o canal', () => {
        const fonte = fs.readFileSync(path.join(__dirname, 'preload.ts'), 'utf8')
        const invoke = /const invokeChannels = new Set\(\[([\s\S]*?)\]\)/.exec(fonte)
        expect(invoke?.[1]).toContain("'multiview:close'")
    })
})
