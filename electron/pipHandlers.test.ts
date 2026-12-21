/**
 * A janela PiP fantasma.
 *
 * `pip:open` fecha a janela anterior e cria a nova na sequência. O 'closed' da
 * antiga só chega DEPOIS — e zerava a referência do módulo, que a essa altura
 * já apontava pra janela nova. Resultado: uma janela sem moldura, sempre no
 * topo, tocando, que o app não conseguia mais fechar nem trazer de volta.
 *
 * O `close()` da janela falsa imita essa folga: enfileira o 'closed' em vez de
 * emitir na hora. Sem isso o teste não consegue ver o bug.
 *
 * O estado do PiP é lido pelo `pip:close-and-get` — o único canal de leitura
 * que o preload deixa uma janela chamar (o VideoPlayer usa pra retomar o que
 * tocava no PiP). O antigo `pip:getState` saiu no #D122: estava fora da
 * whitelist e nenhuma janela o alcançava.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { BrowserWindow } from 'electron'

type Manipulador = (event: unknown, ...args: unknown[]) => unknown

const estado = vi.hoisted(() => {
    const pendentes: (() => void)[] = []
    const criadas: JanelaFalsa[] = []

    class JanelaFalsa {
        fechou = false
        readonly enviados: string[] = []
        readonly webContents = {
            on: () => undefined,
            send: (canal: string) => { this.enviados.push(canal) },
        }
        private destruida = false
        private readonly ouvintes = new Map<string, (() => void)[]>()

        constructor() { criadas.push(this) }

        on(evento: string, fn: () => void) {
            const lista = this.ouvintes.get(evento) ?? []
            lista.push(fn)
            this.ouvintes.set(evento, lista)
            return this
        }

        /** O Electron entrega 'closed' num tick posterior ao close(). */
        close() {
            this.fechou = true
            pendentes.push(() => {
                this.destruida = true
                for (const fn of this.ouvintes.get('closed') ?? []) fn()
            })
        }

        isDestroyed() { return this.destruida }
        getBounds() { return { x: 0, y: 0, width: 400, height: 250 } }
        isAlwaysOnTop() { return true }
        setPosition() { /* noop */ }
        setBounds() { /* noop */ }
        setAlwaysOnTop() { /* noop */ }
        moveTop() { /* noop */ }
        loadURL() { return Promise.resolve() }
        loadFile() { return Promise.resolve() }
        show() { /* noop */ }
        focus() { /* noop */ }
        setMenuBarVisibility() { /* noop */ }
        setIgnoreMouseEvents(ativo: boolean) { ignorados.push(ativo) }
    }

    const TELA = {
        id: 1,
        label: 'Monitor 1',
        size: { width: 1920, height: 1080 },
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    }

    // Atalhos globais: teclas -> callback, como o globalShortcut do Electron.
    const atalhos = new Map<string, () => void>()
    const ocupadas = new Set<string>()
    const ignorados: boolean[] = []
    const registros: string[] = []

    return { pendentes, criadas, TELA, JanelaFalsa, atalhos, ocupadas, ignorados, registros, handlers: new Map<string, Manipulador>() }
})

vi.mock('electron', () => ({
    BrowserWindow: estado.JanelaFalsa,
    ipcMain: {
        handle: (canal: string, fn: Manipulador) => { estado.handlers.set(canal, fn) },
        on: () => undefined,
    },
    screen: {
        getPrimaryDisplay: () => estado.TELA,
        getAllDisplays: () => [estado.TELA],
    },
    globalShortcut: {
        register: (tecla: string, fn: () => void) => {
            estado.registros.push(tecla)
            if (estado.ocupadas.has(tecla)) return false
            estado.atalhos.set(tecla, fn)
            return true
        },
        unregister: (tecla: string) => { estado.atalhos.delete(tecla) },
    },
}))
vi.mock('electron-store', () => ({
    default: class {
        get() { return undefined }
        set() { /* noop */ }
        delete() { /* noop */ }
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const CANAL_A = { src: 'http://prov.tv/a.ts', title: 'Canal A', contentId: '1', contentType: 'live' as const }
const CANAL_B = { src: 'http://prov.tv/b.ts', title: 'Canal B', contentId: '2', contentType: 'live' as const }

const invocar = (canal: string, carga?: unknown) =>
    (estado.handlers.get(canal) as Manipulador)(null, carga)

/** Entrega os 'closed' que o Electron entregaria no tick seguinte. */
const entregarFechamentos = () => {
    for (const fn of estado.pendentes.splice(0)) fn()
}

describe('janela PiP', () => {
    let principal: InstanceType<typeof estado.JanelaFalsa>

    beforeEach(async () => {
        vi.resetModules()
        estado.handlers.clear()
        estado.pendentes.length = 0
        estado.criadas.length = 0
        estado.atalhos.clear()
        estado.ocupadas.clear()
        estado.ignorados.length = 0
        estado.registros.length = 0
        principal = new estado.JanelaFalsa()
        estado.criadas.length = 0 // a janela principal não é uma janela de PiP
        const mod = await import('./pipHandlers')
        mod.setupPipHandlers(principal as unknown as BrowserWindow)
    })

    it('abrir o PiP de novo não deixa uma janela fantasma na tela', async () => {
        // Acontece de verdade: destacar uma segunda célula do multi-view, ou
        // mandar outro conteúdo pro PiP, chama `pip:open` sem nenhum
        // `pip:close` no meio.
        await invocar('pip:open', CANAL_A)
        await invocar('pip:open', CANAL_B)
        entregarFechamentos()

        expect(estado.criadas).toHaveLength(2)
        expect(estado.criadas[0].fechou).toBe(true)

        // E o app não pode se achar sem PiP com um tocando na tela.
        expect(principal.enviados.filter(c => c === 'pip:closed')).toHaveLength(0)

        // A janela nova continua sendo a do app: o "retomar no player", o ✕
        // dela e o F9 falam com ela.
        const situacao = await invocar('pip:close-and-get') as { isOpen: boolean; content: { title: string } | null }
        expect(situacao.isOpen).toBe(true)
        expect(situacao.content?.title).toBe('Canal B')
        expect(estado.criadas[1].fechou).toBe(true)
    })

    it('fechar pelo ✕ avisa a janela principal e limpa o estado', async () => {
        await invocar('pip:open', CANAL_A)
        await invocar('pip:close')
        entregarFechamentos()

        expect(estado.criadas[0].fechou).toBe(true)
        expect(principal.enviados).toContain('pip:closed')
        expect(await invocar('pip:close-and-get')).toEqual({ isOpen: false, content: null })
    })

    it('janela fechada por fora também avisa e some do estado', async () => {
        await invocar('pip:open', CANAL_A)
        estado.criadas[0].close()
        entregarFechamentos()

        expect(principal.enviados).toContain('pip:closed')
        expect(await invocar('pip:close-and-get')).toEqual({ isOpen: false, content: null })
    })

    it('F9/F10 só existem enquanto há PiP aberto', async () => {
        expect(estado.atalhos.size).toBe(0)

        await invocar('pip:open', CANAL_A)
        expect([...estado.atalhos.keys()].sort()).toEqual(['F10', 'F9'])

        // Trocar o conteúdo (fecha a antiga, abre a nova) mantém os atalhos.
        await invocar('pip:open', CANAL_B)
        entregarFechamentos()
        expect(estado.atalhos.size).toBe(2)

        await invocar('pip:close')
        entregarFechamentos()
        expect(estado.atalhos.size).toBe(0)
    })

    it('janela fechada por fora também solta F9/F10', async () => {
        await invocar('pip:open', CANAL_A)
        estado.criadas[0].close()
        entregarFechamentos()
        expect(estado.atalhos.size).toBe(0)
    })

    it('tecla já usada por outro app não derruba a abertura do PiP', async () => {
        estado.ocupadas.add('F9')
        await expect(invocar('pip:open', CANAL_A)).resolves.toBe(true)
        expect(estado.atalhos.has('F9')).toBe(false)
        expect(estado.atalhos.has('F10')).toBe(true)
    })

    it('click-through não sobrevive ao fechamento: o F9 da reabertura liga, não desliga', async () => {
        await invocar('pip:open', CANAL_A)
        await invocar('pip:clickThrough', true)
        await invocar('pip:close')
        entregarFechamentos()

        await invocar('pip:open', CANAL_B)
        estado.ignorados.length = 0
        estado.atalhos.get('F9')?.()
        expect(estado.ignorados).toEqual([true])
    })

    it('trocar o conteúdo não registra F9/F10 de novo (register duplicado falha no Electron)', async () => {
        await invocar('pip:open', CANAL_A)
        await invocar('pip:open', CANAL_B)
        expect(estado.registros).toEqual(['F9', 'F10'])
    })

    it('janela nova nasce sem click-through mesmo se a anterior ainda não terminou de fechar', async () => {
        await invocar('pip:open', CANAL_A)
        await invocar('pip:clickThrough', true)
        await invocar('pip:open', CANAL_B) // o 'closed' da A ainda não chegou
        estado.ignorados.length = 0
        estado.atalhos.get('F9')?.()
        expect(estado.ignorados).toEqual([true])
    })
})
