import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { resetStorageJsonCache } from '../services/storageJsonCache'
import { esperar } from '../test/esperar'

/**
 * 🔒 Ficha de SÉRIE pedida de fora da grade (busca global, Parecidos, aviso de
 * episódio novo): passa pela checagem do clique, e só depois de o filtro
 * (categorias, ocultos) ter chegado. Sem filtro, abre na hora como sempre.
 *
 * A página é montada DE VERDADE (react-dom/client + act) com a ficha real.
 * Dublês: o IPC do catálogo, o IndexedDB das classificações e a TMDB.
 */

vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>()
    return {
        ...real,
        searchSeriesByName: vi.fn(async () => null),
        resolveSeriesDetails: vi.fn(async () => null),
        fetchSeriesDetails: vi.fn(async () => null),
    }
})

import { Series } from './Series'
import { indexedDBCache } from '../services/indexedDBCache'
import { parentalService } from '../services/parentalService'

const CATEGORIAS = [
    { category_id: '1', category_name: 'Series', parent_id: 0 },
    { category_id: '2', category_name: 'Terror', parent_id: 0 },
]
const ITENS: Array<[number, string, string]> = [
    [1, 'Serie Alfa', '1'], [2, 'Serie Beta', '1'], [3, 'Serie de Terror', '2'],
]
const SERIES = ITENS.map(([id, name, cat], i) => ({
    num: i + 1, name, series_id: id, stream_icon: '', cover: 'img.example/p.jpg', plot: '', cast: '',
    director: '', genre: '', release_date: '2020-01-01', last_modified: '0', rating: '7',
    rating_5based: 3.5, backdrop_path: [], youtube_trailer: '', episode_run_time: '', category_id: cat,
}))

let root: Root | null = null
let container: HTMLDivElement | null = null
let classificacao: Record<string, string | null>
let categoriasPresas: Array<() => void>
let segurarCategorias: boolean

function semear(infantil: boolean) {
    localStorage.clear()
    sessionStorage.clear()
    localStorage.setItem('neostream_active_playlist_id', 'pl1')
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{ id: 'p1', name: 'Perfil', avatar: '🙂', isKids: infantil, createdAt: 1 }],
    }))
    resetStorageJsonCache()
}

const cards = () => Array.from(container!.querySelectorAll('.hover-preview-card')) as HTMLElement[]
const ficha = () => document.querySelector('[data-overlay="modal"]') as HTMLElement | null
const aviso = () => container!.querySelector('.kids-block-toast')?.textContent ?? ''
const pedirFicha = (id: number) =>
    sessionStorage.setItem('neostream_global_search_open', JSON.stringify({ kind: 'series', id: String(id) }))
const pausa = () => act(async () => { await new Promise(r => setTimeout(r, 60)) })

async function montar(esperarGrade = true) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<MemoryRouter><Series /></MemoryRouter>) })
    if (esperarGrade) await esperar(() => cards().length > 0, 'a grade aparecer')
}

beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    categoriasPresas = []
    segurarCategorias = false
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke: vi.fn((canal: string) => {
            if (canal === 'streams:get-series') return Promise.resolve({ success: true, data: SERIES })
            if (canal === 'categories:get-series') {
                if (!segurarCategorias) return Promise.resolve({ success: true, data: CATEGORIAS })
                return new Promise(resolve => { categoriasPresas.push(() => resolve({ success: true, data: CATEGORIAS })) })
            }
            return Promise.resolve({ success: false, data: [] })
        }),
        send: vi.fn(), on: vi.fn(), off: vi.fn(),
    }
    classificacao = { 'Serie Alfa': 'L', 'Serie Beta': 'L', 'Serie de Terror': 'L' }
    vi.spyOn(indexedDBCache, 'getHiddenItems').mockImplementation(async () => [])
    vi.spyOn(indexedDBCache, 'getAllCachedSeries').mockImplementation(async () => new Map())
    vi.spyOn(indexedDBCache, 'getCachedSeries').mockImplementation(async (name: string) => (
        name in classificacao ? { name, certification: classificacao[name], genres: [], cachedAt: Date.now() } : null
    ))
    vi.spyOn(indexedDBCache, 'hideItem').mockResolvedValue(undefined)
    vi.spyOn(indexedDBCache, 'isItemLiberado').mockResolvedValue(false)
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    document.body.innerHTML = ''
    parentalService.setConfig({ enabled: false })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

describe('perfil infantil', () => {
    beforeEach(() => semear(true))

    it('série com classificação imprópria que ninguém abriu ainda: não abre a ficha e avisa', async () => {
        classificacao['Serie Beta'] = '18'
        pedirFicha(2)
        await montar()
        await esperar(() => aviso().includes('Serie Beta'), 'o aviso de bloqueio aparecer')
        expect(ficha()).toBeNull()
    })

    it('série liberada abre a ficha', async () => {
        pedirFicha(1)
        await montar()
        await esperar(() => (ficha()?.textContent ?? '').includes('Serie Alfa'), 'a ficha abrir')
    })

    it('categoria bloqueada que ainda não chegou: nada abre antes do filtro, nem depois; a grade não pisca', async () => {
        segurarCategorias = true
        pedirFicha(3)
        await montar(false)
        await pausa()
        expect(cards()).toEqual([])
        expect(container!.textContent).not.toContain('Serie de Terror')
        expect(ficha()).toBeNull()
        await act(async () => { categoriasPresas.forEach(liberar => liberar()) })
        await esperar(() => cards().length > 0, 'a grade aparecer')
        await pausa()
        expect(ficha()).toBeNull()
        expect(container!.textContent).not.toContain('Serie de Terror')
    })
})

describe('sem filtro nenhum: nada muda', () => {
    beforeEach(() => semear(false))

    it('a ficha pedida abre na hora, sem consulta de classificação nem leitura do filtro', async () => {
        pedirFicha(3)
        await montar()
        await esperar(() => (ficha()?.textContent ?? '').includes('Serie de Terror'), 'a ficha abrir')
        expect(indexedDBCache.getCachedSeries).not.toHaveBeenCalled()
        expect(indexedDBCache.getHiddenItems).not.toHaveBeenCalled()
    })
})
