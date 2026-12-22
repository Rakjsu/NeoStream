import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { VOD } from './VOD'
import { resetStorageJsonCache } from '../services/storageJsonCache'
import { playbackService } from '../services/playbackService'
import { movieProgressService } from '../services/movieProgressService'
import type { PreferenciaDeAudio } from '../services/movieVersionService'
import { esperar } from '../test/esperar'

/**
 * Preferência dublado/legendado no card agrupado de filmes.
 *
 * O card único de um filme com várias versões era representado pela primeira
 * da lista, sem a pessoa poder dizer "prefiro legendado". Os casos montam a
 * página DE VERDADE e leem os cards e a ficha:
 *  (a) sem preferência a grade é a de sempre (mesmos cards, mesma ordem);
 *  (b) com preferência o card passa a ser da versão daquele áudio, NA MESMA
 *      posição do primeiro item do grupo;
 *  (c) o representante sai só do que passou no filtro (categoria): nunca a
 *      versão que o filtro escondeu;
 *  (d) versão em andamento ganha da preferência;
 *  (e) o clique no card abre a ficha da versão que representa o card.
 */

const PERFIL = 'p1'

function semear() {
    localStorage.clear()
    sessionStorage.clear()
    localStorage.setItem('neostream_active_playlist_id', 'pl1')
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: PERFIL,
        profiles: [{ id: PERFIL, name: 'Dono', avatar: '🙂', isKids: false, createdAt: 1 }],
    }))
    resetStorageJsonCache()
}

const CATEGORIAS = [
    { category_id: '1', category_name: 'Cat Um', parent_id: 0 },
    { category_id: '2', category_name: 'Cat Dois', parent_id: 0 },
]

// [id, nome, categoria] — a ordem aqui é a ordem da grade.
const ITENS: Array<[number, string, string]> = [
    [1, 'Alfa', '1'], [2, 'Alfa [L]', '1'],
    [3, 'Beta [L]', '1'], [4, 'Beta', '1'],
    [5, 'Gama', '1'],
    [6, 'Delta', '2'], [7, 'Delta [L]', '1'],
    [8, 'Eta', '1'], [9, 'Eta [L]', '1'],
]

const FILMES = ITENS.map(([id, name, cat], i) => ({
    num: i + 1, name, stream_type: 'movie', stream_id: id, stream_icon: 'img.example/p.jpg',
    container_extension: 'mp4', custom_sid: '', direct_source: '', added: '1600000000',
    category_id: cat, rating: '7', rating_5based: 3.5, backdrop_path: [], youtube_trailer: '',
    episode_run_time: '',
}))

function dublarIpc() {
    const invoke = vi.fn((canal: string) => {
        if (canal === 'streams:get-vod') return Promise.resolve({ success: true, data: FILMES })
        if (canal === 'categories:get-vod') return Promise.resolve({ success: true, data: CATEGORIAS })
        return Promise.resolve({ success: true, data: [] })
    })
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke, send: vi.fn(), on: vi.fn(), off: vi.fn(),
    }
}

let root: Root | null = null
let container: HTMLDivElement | null = null

const cards = () => Array.from(container!.querySelectorAll('.hover-preview-card')) as HTMLElement[]
const rotulos = () => cards().map(c => c.getAttribute('aria-label') ?? '')

async function montar(preferencia: PreferenciaDeAudio) {
    playbackService.setConfig({ preferredVersionAudio: preferencia })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<MemoryRouter><VOD /></MemoryRouter>) })
    await esperar(() => cards().length > 0, 'a grade aparecer')
}

async function escolherCategoria(nome: string) {
    const menu = container!.querySelector('button.toggle-btn') as HTMLButtonElement
    await act(async () => { menu.click() })
    const item = () => Array.from(container!.querySelectorAll('button.category-item'))
        .find(b => (b.textContent ?? '').includes(nome)) as HTMLButtonElement | undefined
    await esperar(() => item() !== undefined, `a categoria "${nome}" aparecer`)
    await act(async () => { item()!.click() })
}

beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    semear()
    dublarIpc()
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    document.body.innerHTML = ''
    playbackService.setConfig({ preferredVersionAudio: 'none' })
    vi.unstubAllGlobals()
})

describe('Filmes: versão preferida no card agrupado', () => {
    it('(a) sem preferência a grade é a de sempre: o primeiro de cada grupo', async () => {
        await montar('none')
        expect(rotulos()).toEqual(['Alfa', 'Beta [L]', 'Gama', 'Delta', 'Eta'])
    })

    it('(b) legendado: o card vira a versão legendada, na posição do primeiro do grupo', async () => {
        await montar('subtitled')
        expect(rotulos()).toEqual(['Alfa [L]', 'Beta [L]', 'Gama', 'Delta [L]', 'Eta [L]'])
    })

    it('(b) dublado: o card vira a versão dublada (nome sem marcador conta como dublado)', async () => {
        await montar('dubbed')
        // Eta [L] fica por último caso (d) não valesse; aqui ninguém está em andamento
        expect(rotulos()).toEqual(['Alfa', 'Beta', 'Gama', 'Delta', 'Eta'])
    })

    it('(c) nunca escolhe a versão que o filtro escondeu', async () => {
        await montar('dubbed')
        // "Delta" (dublado) é da Cat Dois; na Cat Um só "Delta [L]" passou no filtro
        await escolherCategoria('Cat Um')
        await esperar(() => rotulos().includes('Delta [L]'), 'a grade filtrar pela Cat Um')
        expect(rotulos()).not.toContain('Delta')
        expect(rotulos()).toEqual(['Alfa', 'Beta', 'Gama', 'Delta [L]', 'Eta'])
    })

    it('(d) versão em andamento ganha da preferência', async () => {
        movieProgressService.saveMovieTime('9', 'Eta [L]', 30, 100)
        await montar('dubbed')
        expect(rotulos()).toEqual(['Alfa', 'Beta', 'Gama', 'Delta', 'Eta [L]'])
    })

    it('(d) sem preferência o andamento NÃO mexe no card (resultado de hoje)', async () => {
        movieProgressService.saveMovieTime('9', 'Eta [L]', 30, 100)
        await montar('none')
        expect(rotulos()).toEqual(['Alfa', 'Beta [L]', 'Gama', 'Delta', 'Eta'])
    })

    it('(e) o clique abre a ficha da versão que representa o card', async () => {
        await montar('subtitled')
        const alvo = cards().find(c => c.getAttribute('aria-label') === 'Alfa [L]')!
        await act(async () => { alvo.click() })
        await esperar(() => document.querySelector('[data-overlay="modal"]') !== null, 'a ficha abrir')
        expect(document.querySelector('[data-overlay="modal"]')!.textContent).toContain('Alfa [L]')
    })
})
