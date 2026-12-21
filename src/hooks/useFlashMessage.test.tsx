// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useFlashMessage } from './useFlashMessage'

/** N141 — um timer so: aviso novo cancela o velho, e sair da tela limpa o timer. */

type Api = ReturnType<typeof useFlashMessage>
const ponte: { api: Api | null } = { api: null }
const api = {
    show: (...a: Parameters<Api['show']>) => ponte.api!.show(...a),
    clear: () => ponte.api!.clear(),
}
function Sonda({ ms }: { ms: number }) {
    const h = useFlashMessage(ms)
    useEffect(() => { ponte.api = h })
    return <span>{h.message ?? ''}</span>
}

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
    ; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    if (root) act(() => root!.unmount())
    root = null
    container.remove()
    vi.useRealTimers()
})

const montar = (ms: number) => act(() => { root!.render(<Sonda ms={ms} />) })

describe('useFlashMessage', () => {
    it('mostra o aviso e apaga depois da duracao pedida', () => {
        montar(3000)
        act(() => api.show('oi'))
        expect(container.textContent).toBe('oi')
        act(() => { vi.advanceTimersByTime(2999) })
        expect(container.textContent).toBe('oi')
        act(() => { vi.advanceTimersByTime(1) })
        expect(container.textContent).toBe('')
    })

    it('o timer do aviso velho nao apaga o aviso novo', () => {
        montar(3000)
        act(() => api.show('primeiro'))
        act(() => { vi.advanceTimersByTime(2000) })
        act(() => api.show('segundo'))
        act(() => { vi.advanceTimersByTime(2000) })
        expect(container.textContent).toBe('segundo')
        act(() => { vi.advanceTimersByTime(1000) })
        expect(container.textContent).toBe('')
    })

    it('duracao 0 deixa o aviso fixo ate o proximo', () => {
        montar(3000)
        act(() => api.show('convertendo', 0))
        act(() => { vi.advanceTimersByTime(60000) })
        expect(container.textContent).toBe('convertendo')
        act(() => api.show('pronto'))
        act(() => { vi.advanceTimersByTime(3000) })
        expect(container.textContent).toBe('')
    })

    it('sair da tela cancela o timer pendente', () => {
        montar(3000)
        act(() => api.show('oi'))
        expect(vi.getTimerCount()).toBe(1)
        act(() => root!.unmount())
        root = null
        expect(vi.getTimerCount()).toBe(0)
    })

    it('clear apaga na hora e cancela o timer', () => {
        montar(3000)
        act(() => api.show('oi'))
        act(() => api.clear())
        expect(container.textContent).toBe('')
        expect(vi.getTimerCount()).toBe(0)
    })
})
