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
 * "Limpar tudo" de Favoritos e de Assistir Depois apagava a lista inteira num
 * clique so, sem perguntar (o Historico ja pedia confirmacao). Aqui as telas
 * sao montadas de verdade, com o localStorage real do jsdom: o primeiro clique
 * so abre a confirmacao (nada some), Cancelar / Esc / fundo saem sem apagar, e
 * so o botao destrutivo do dialogo apaga.
 */

const PERFIL = 'p1'

function semear() {
    localStorage.clear()
    localStorage.setItem('neostream_active_playlist_id', 'pl1')
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: PERFIL,
        profiles: [{ id: PERFIL, name: 'Dono', avatar: '🙂', isKids: false, createdAt: 1 }],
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
        root!.render(
            <MemoryRouter>{tela === 'favoritos' ? <Favorites /> : <WatchLater />}</MemoryRouter>
        )
    })
}

function botoes(raiz: ParentNode = container!) {
    return Array.from(raiz.querySelectorAll('button')) as HTMLButtonElement[]
}
function botaoClasse(classe: string) {
    // Em Assistir Depois o botao de transmitir divide a classe: o de limpar e o ultimo.
    const todos = Array.from(container!.querySelectorAll(`button.${classe}`)) as HTMLButtonElement[]
    const b = todos[todos.length - 1]
    if (!b) throw new Error('botao ' + classe + ' nao achado')
    return b
}
function dialogo() {
    return container!.querySelector('[role="dialog"]') as HTMLElement | null
}
async function clicar(el: HTMLElement) {
    await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

const CASOS = [
    { nome: 'Favoritos', tela: 'favoritos' as const, abrir: 'clear-btn', restam: () => favoritesService.getAll().length },
    { nome: 'Assistir Depois', tela: 'depois' as const, abrir: 'clear-all-btn', restam: () => watchLaterService.getAll().length },
]

beforeEach(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    semear()
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke: vi.fn(() => Promise.resolve({ success: true, data: [] })),
        send: vi.fn(), on: vi.fn(), off: vi.fn(),
    }
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    localStorage.clear()
    resetStorageJsonCache()
    vi.restoreAllMocks()
})

for (const caso of CASOS) {
    describe(`${caso.nome}: limpar tudo`, () => {
        it('o primeiro clique so abre a confirmacao: nada e apagado', async () => {
            await montar(caso.tela)
            await clicar(botaoClasse(caso.abrir))
            expect(dialogo()).not.toBeNull()
            expect(caso.restam()).toBe(2)
        })

        it('Cancelar, Esc e o fundo fecham sem apagar', async () => {
            await montar(caso.tela)

            await clicar(botaoClasse(caso.abrir))
            await clicar(container!.querySelector('.history-confirm-cancel') as HTMLElement)
            expect(dialogo()).toBeNull()

            await clicar(botaoClasse(caso.abrir))
            await act(async () => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            })
            expect(dialogo()).toBeNull()

            await clicar(botaoClasse(caso.abrir))
            await clicar(container!.querySelector('.history-confirm-overlay') as HTMLElement)
            expect(dialogo()).toBeNull()

            expect(caso.restam()).toBe(2)
        })

        it('so o botao destrutivo do dialogo apaga a lista', async () => {
            await montar(caso.tela)
            await clicar(botaoClasse(caso.abrir))
            await clicar(botoes(dialogo()!.parentElement!).find(b => b.classList.contains('history-confirm-danger'))!)
            expect(caso.restam()).toBe(0)
            expect(dialogo()).toBeNull()
        })
    })
}
