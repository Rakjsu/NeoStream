// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { usePersistedState } from './usePersistedState'
import { validarOrdenacao } from '../utils/preferenciasDaGrade'
import type { CatalogSort } from '../utils/catalogSort'

/** N143 — o valor volta depois de fechar e reabrir a tela, validado e por chave. */

type Par = [CatalogSort, (v: CatalogSort) => void]
const ponte: { par: Par | null } = { par: null }
function Sonda({ chave }: { chave: string }) {
    const par = usePersistedState<CatalogSort>(chave, 'recent', validarOrdenacao)
    useEffect(() => { ponte.par = par })
    return <span>{par[0]}</span>
}

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
    ; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    if (root) act(() => root!.unmount())
    root = null
    container.remove()
    localStorage.clear()
})

const montar = (chave: string) => act(() => { root!.render(<Sonda chave={chave} />) })

describe('usePersistedState', () => {
    it('lembra o valor ao reabrir a tela', () => {
        montar('k1')
        act(() => ponte.par![1]('name'))
        expect(container.textContent).toBe('name')
        act(() => root!.unmount())
        root = createRoot(container)
        montar('k1')
        expect(container.textContent).toBe('name')
    })

    it('valor invalido guardado volta ao padrao', () => {
        localStorage.setItem('k2', JSON.stringify('banana'))
        montar('k2')
        expect(container.textContent).toBe('recent')
        localStorage.setItem('k3', '{lixo')
        act(() => root!.unmount())
        root = createRoot(container)
        montar('k3')
        expect(container.textContent).toBe('recent')
    })

    it('nao grava na montagem e perfis (chaves) nao se misturam', () => {
        montar('perfilA')
        expect(localStorage.getItem('perfilA')).toBeNull()
        act(() => ponte.par![1]('rating'))
        montar('perfilB')
        expect(container.textContent).toBe('recent')
        montar('perfilA')
        expect(container.textContent).toBe('rating')
    })
})
