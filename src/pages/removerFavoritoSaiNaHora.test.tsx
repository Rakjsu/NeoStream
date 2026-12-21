// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Favorites } from './Favorites'
import { WatchLater } from './WatchLater'
import { favoritesService } from '../services/favoritesService'
import { watchLaterService } from '../services/watchLater'
import { resetStorageJsonCache } from '../services/storageJsonCache'

/**
 * N092 — remover um item de Favoritos / Assistir Depois esperava 300 ms (a
 * animacao) para sair do servico, num setTimeout sem cleanup. Agora o item sai
 * do servico na hora e o atraso e so o card sumindo da tela.
 */

function semear() {
    localStorage.clear()
    localStorage.setItem('neostream_active_playlist_id', 'pl1')
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{ id: 'p1', name: 'Dono', avatar: '🙂', isKids: false, createdAt: 1 }],
    }))
    resetStorageJsonCache()
    favoritesService.add({ id: '1', type: 'movie', title: 'Filme Fav A', poster: '' })
    favoritesService.add({ id: '2', type: 'series', title: 'Serie Fav B', poster: '' })
    watchLaterService.add({ id: '10', type: 'movie', name: 'Filme Depois A', cover: '' }, { skipTrakt: true })
    watchLaterService.add({ id: '11', type: 'series', name: 'Serie Depois B', cover: '' }, { skipTrakt: true })
}

let root: Root | null = null
let container: HTMLDivElement | null = null

async function montar(tela: 'favoritos' | 'depois') {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(<MemoryRouter>{tela === 'favoritos' ? <Favorites /> : <WatchLater />}</MemoryRouter>)
    })
}

beforeEach(() => {
    ; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    semear()
        ; (window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
            invoke: vi.fn(() => Promise.resolve({ success: true, data: [] })),
            send: vi.fn(), on: vi.fn(), off: vi.fn(),
        }
})

afterEach(async () => {
    vi.useRealTimers()
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    localStorage.clear()
    resetStorageJsonCache()
})

const CASOS = [
    { nome: 'Favoritos', tela: 'favoritos' as const, cartao: '.card', restam: () => favoritesService.getAll().length },
    { nome: 'Assistir Depois', tela: 'depois' as const, cartao: '.item-card', restam: () => watchLaterService.getAll().length },
]

for (const caso of CASOS) {
    describe(`${caso.nome}: remover um item`, () => {
        it('sai do servico na hora e o card some depois da animacao', async () => {
            await montar(caso.tela)
            vi.useFakeTimers()
            const antes = container!.querySelectorAll(caso.cartao).length
            expect(antes).toBe(2)

            const botao = container!.querySelector('.remove-btn') as HTMLElement
            await act(async () => { botao.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

            expect(caso.restam()).toBe(1)
            expect(container!.querySelectorAll(`${caso.cartao}.removing`).length).toBe(1)
            expect(container!.querySelectorAll(caso.cartao).length).toBe(2)

            await act(async () => { vi.advanceTimersByTime(300) })
            expect(container!.querySelectorAll(caso.cartao).length).toBe(1)
            expect(container!.querySelectorAll(`${caso.cartao}.removing`).length).toBe(0)
        })

        it('sair da tela no meio da animacao nao deixa timer pendente', async () => {
            await montar(caso.tela)
            vi.useFakeTimers()
            const botao = container!.querySelector('.remove-btn') as HTMLElement
            await act(async () => { botao.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
            const pendentes = vi.getTimerCount()
            expect(pendentes).toBeGreaterThan(0)

            await act(async () => { root!.unmount() })
            root = null
            expect(vi.getTimerCount()).toBe(0)
            expect(caso.restam()).toBe(1)
        })
    })
}
