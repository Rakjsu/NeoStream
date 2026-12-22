// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { Settings } from '../Settings'
import { SECTION_IDS, secaoDaUrl } from './secaoDaUrl'

/**
 * N087 — `?section=` invalido deixava o painel em branco, e um deep-link
 * com a tela ja aberta era ignorado (o estado so lia a URL na montagem).
 */

const ipcFalso = { invoke: vi.fn(async () => ({ success: true })), send: vi.fn(), on: vi.fn(), off: vi.fn(), removeListener: vi.fn(), removeAllListeners: vi.fn() }

let root: Root | null = null
let container: HTMLDivElement | null = null
const ponte: { navegar: ((to: string) => void) | null } = { navegar: null }
const ir = (to: string) => ponte.navegar!(to)

function Ponte() {
    const navigate = useNavigate()
    useEffect(() => { ponte.navegar = (to) => navigate(to) })
    return null
}

beforeEach(() => {
    ; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
        ; (window as unknown as { ipcRenderer: unknown }).ipcRenderer = ipcFalso
        ; (window as unknown as { electronAPI: unknown }).electronAPI = ipcFalso
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
})

async function montar(url: string) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(<MemoryRouter initialEntries={[url]}><Ponte /><Settings /></MemoryRouter>)
    })
    return container
}

const ativos = (c: HTMLElement) => c.querySelectorAll('.nav-item.active').length
const temPainel = (c: HTMLElement) => c.querySelector('.settings-content .section-card, .settings-content > *') !== null

describe('N087 — secao pela URL', () => {
    it('a funcao valida contra a lista e cai em updates', () => {
        expect(secaoDaUrl('apis')).toBe('apis')
        expect(secaoDaUrl('banana')).toBe('updates')
        expect(secaoDaUrl('')).toBe('updates')
        expect(secaoDaUrl(null)).toBe('updates')
    })

    it('a lista cobre exatamente os itens do menu', async () => {
        const c = await montar('/')
        expect(c.querySelectorAll('.nav-item').length).toBe(SECTION_IDS.length)
    })

    it('secao invalida abre Atualizacoes com painel, nao em branco', async () => {
        const c = await montar('/?section=banana')
        expect(ativos(c)).toBe(1)
        expect(c.querySelector('.nav-item')!.classList.contains('active')).toBe(true)
        expect(temPainel(c)).toBe(true)
    })

    it('deep-link com a tela aberta troca a secao', async () => {
        const c = await montar('/')
        expect(c.querySelectorAll('.nav-item')[0].classList.contains('active')).toBe(true)
        await act(async () => { ir('/?section=playback') })
        const itens = Array.from(c.querySelectorAll('.nav-item'))
        expect(itens[3].classList.contains('active')).toBe(true)
        expect(ativos(c)).toBe(1)
    })
})
