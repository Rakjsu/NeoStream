// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * O preload nao pode entregar o 'event' real do IPC ao renderer:
 * event.sender e o ipcRenderer inteiro e furaria a lista de canais.
 * Teste de comportamento: carrega o preload com o electron simulado.
 */
const exposto: Record<string, { on: (canal: string, fn: (...a: unknown[]) => void) => void }> = {}
const registrados: Array<{ canal: string; fn: (...a: unknown[]) => void }> = []
const ipcRendererFalso = {
    on: vi.fn((canal: string, fn: (...a: unknown[]) => void) => { registrados.push({ canal, fn }) }),
    off: vi.fn(),
    send: vi.fn(),
    invoke: vi.fn(),
}

vi.mock('electron', () => ({
    contextBridge: { exposeInMainWorld: (nome: string, api: (typeof exposto)[string]) => { exposto[nome] = api } },
    ipcRenderer: ipcRendererFalso,
}))

describe('preload nao entrega o event do IPC ao renderer', () => {
    beforeEach(() => { registrados.length = 0 })

    it('o listener recebe um event vazio (sem sender) e os args intactos', async () => {
        await import('./preload')
        const listener = vi.fn()
        exposto.ipcRenderer.on('update:checking', listener)
        const eventReal = { sender: ipcRendererFalso, senderId: 1, ports: [] }
        registrados[0].fn(eventReal, 'a', 2)
        expect(listener).toHaveBeenCalledTimes(1)
        const [evento, ...args] = listener.mock.calls[0]
        expect(evento).not.toBe(eventReal)
        expect((evento as { sender?: unknown }).sender).toBeUndefined()
        expect(Object.keys(evento)).toEqual([])
        expect(args).toEqual(['a', 2])
    })
})
