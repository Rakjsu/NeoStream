import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { resetStorageJsonCache } from '../services/storageJsonCache'
import { esperar } from '../test/esperar'

/**
 * 🔒 Dois caminhos até um filme que pulavam a checagem do clique.
 *
 * (a) Ficha pedida de FORA da grade (busca global, Parecidos, Histórico): a
 *     página só conferia `isItemVisible`, que julga pelo que já se sabe. Um
 *     filme que ninguém classificou abria a ficha sem consultar a
 *     classificação. E, pior, o filtro (categorias, ocultos) chega DEPOIS da
 *     lista: abrir antes dele entregava a ficha de uma categoria bloqueada.
 * (b) "A seguir" no fim do filme: o próximo da fila tocava depois de passar só
 *     por `isItemVisible`.
 *
 * A página é montada DE VERDADE (react-dom/client + act), com a ficha real.
 * Dublês: o IPC do catálogo, o IndexedDB das classificações, a TMDB e o player.
 */

interface Filme { stream_id: number; name: string }
interface PropsDoPlayer {
    movie: Filme
    canGoNext?: boolean
    onNextEpisode?: () => void
    onClose: () => void
}
const player: { props: PropsDoPlayer | null } = { props: null }

vi.mock('../components/AsyncVideoPlayer', () => {
    const Duble = (props: PropsDoPlayer) => {
        player.props = props
        return <div data-testid="player">{props.movie.name}</div>
    }
    return { default: Duble, AsyncVideoPlayer: Duble }
})
vi.mock('../services/tmdb', async (importOriginal) => {
    const real = await importOriginal<typeof import('../services/tmdb')>()
    return { ...real, searchMovieByName: vi.fn(async () => null), fetchMovieDetails: vi.fn(async () => null) }
})

import { VOD } from './VOD'
import { indexedDBCache } from '../services/indexedDBCache'
import { parentalService } from '../services/parentalService'
import { queueService } from '../services/queueService'

const CATEGORIAS = [
    { category_id: '1', category_name: 'Filmes', parent_id: 0 },
    { category_id: '2', category_name: 'Terror 4K', parent_id: 0 },
]
const ALFA = 1, BETA = 4, GAMA = 5, TERROR = 6
const ITENS: Array<[number, string, string]> = [
    [ALFA, 'Alfa', '1'], [BETA, 'Beta', '1'], [GAMA, 'Gama', '1'], [TERROR, 'Filme de Terror', '2'],
]
const FILMES = ITENS.map(([id, name, cat], i) => ({
    num: i + 1, name, stream_type: 'movie', stream_id: id, stream_icon: 'img.example/p.jpg',
    container_extension: 'mp4', custom_sid: '', direct_source: '', added: '1600000000',
    category_id: cat, rating: '7', rating_5based: 3.5, backdrop_path: [], youtube_trailer: '',
    episode_run_time: '',
}))

let root: Root | null = null
let container: HTMLDivElement | null = null
/** nome → classificação que o cache devolve no clique. */
let classificacao: Record<string, string | null>
/** Quando preenchido, a categoria só chega depois de liberada. */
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
const card = (nome: string) => cards().find(c => c.getAttribute('aria-label') === nome)!
const ficha = () => document.querySelector('[data-overlay="modal"]') as HTMLElement | null
const aviso = () => container!.querySelector('.kids-block-toast')?.textContent ?? ''
const tocando = () => container!.querySelector('[data-testid="player"]')?.textContent ?? null
const pedirFicha = (id: number) =>
    sessionStorage.setItem('neostream_global_search_open', JSON.stringify({ kind: 'vod', id: String(id) }))
const pausa = () => act(async () => { await new Promise(r => setTimeout(r, 60)) })

async function montar(esperarGrade = true) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<MemoryRouter><VOD /></MemoryRouter>) })
    if (esperarGrade) await esperar(() => cards().length > 0, 'a grade aparecer')
}

async function tocar(id: number) {
    await act(async () => {
        window.dispatchEvent(new CustomEvent('miniPlayerExpand', {
            detail: { contentId: String(id), contentType: 'movie', currentTime: 5 },
        }))
    })
    await esperar(() => player.props !== null, 'o player abrir')
}

beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    categoriasPresas = []
    segurarCategorias = false
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke: vi.fn((canal: string) => {
            if (canal === 'streams:get-vod') return Promise.resolve({ success: true, data: FILMES })
            if (canal === 'categories:get-vod') {
                if (!segurarCategorias) return Promise.resolve({ success: true, data: CATEGORIAS })
                return new Promise(resolve => { categoriasPresas.push(() => resolve({ success: true, data: CATEGORIAS })) })
            }
            return Promise.resolve({ success: true, data: [] })
        }),
        send: vi.fn(), on: vi.fn(), off: vi.fn(),
    }
    player.props = null
    classificacao = { 'Alfa': 'L', 'Beta': 'L', 'Gama': 'L', 'Filme de Terror': 'L' }
    vi.spyOn(indexedDBCache, 'getHiddenItems').mockImplementation(async () => [])
    vi.spyOn(indexedDBCache, 'getAllCachedMovies').mockImplementation(async () => new Map())
    vi.spyOn(indexedDBCache, 'getCachedMovie').mockImplementation(async (name: string) => (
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

describe('ficha pedida de fora da grade, perfil infantil', () => {
    beforeEach(() => semear(true))

    it('filme com classificação imprópria que ninguém abriu ainda: não abre a ficha e avisa', async () => {
        classificacao['Beta'] = '18'
        pedirFicha(BETA)
        await montar()
        await esperar(() => aviso().includes('Beta'), 'o aviso de bloqueio aparecer')
        expect(ficha()).toBeNull()
    })

    it('filme liberado abre a ficha', async () => {
        pedirFicha(ALFA)
        await montar()
        await esperar(() => ficha() !== null, 'a ficha abrir')
        expect(ficha()!.textContent).toContain('Alfa')
    })

    it('categoria bloqueada que ainda não chegou: não abre a ficha antes do filtro, nem depois', async () => {
        segurarCategorias = true
        pedirFicha(TERROR)
        await montar(false)
        await pausa()
        // Com o filtro ainda a caminho a grade não mostra card nenhum (nem o que será escondido).
        expect(cards()).toEqual([])
        expect(ficha()).toBeNull()
        await act(async () => { categoriasPresas.forEach(liberar => liberar()) })
        await esperar(() => cards().length > 0, 'a grade aparecer')
        await pausa()
        expect(ficha()).toBeNull()
        expect(container!.textContent).not.toContain('Filme de Terror')
        // E a checagem do clique nem foi consultada para ele: o portão da grade já o barrou.
        expect(indexedDBCache.getCachedMovie).not.toHaveBeenCalledWith('Filme de Terror')
    })

    it('a grade não pisca o que será escondido enquanto o filtro chega', async () => {
        segurarCategorias = true
        await montar(false)
        await pausa()
        expect(container!.textContent).not.toContain('Filme de Terror')
        expect(cards()).toEqual([])
        await act(async () => { categoriasPresas.forEach(liberar => liberar()) })
        await esperar(() => cards().length > 0, 'a grade aparecer')
        expect(cards().map(c => c.getAttribute('aria-label')).sort()).toEqual(['Alfa', 'Beta', 'Gama'])
    })

    it('ficha aberta pela pessoa durante a checagem não é trocada quando a checagem termina', async () => {
        const soltar: Record<string, () => void> = {}
        ;(indexedDBCache.getCachedMovie as ReturnType<typeof vi.fn>).mockImplementation((name: string) => {
            if (name !== 'Alfa') return Promise.resolve({ name, certification: 'L', genres: [], cachedAt: Date.now() })
            return new Promise(resolve => { soltar[name] = () => resolve({ name, certification: 'L', genres: [], cachedAt: Date.now() }) })
        })
        pedirFicha(ALFA)
        await montar()
        await esperar(() => !!soltar['Alfa'], 'a checagem do pedido começar')
        await act(async () => { card('Beta').click() })
        await esperar(() => (ficha()?.textContent ?? '').includes('Beta'), 'a ficha do Beta abrir')
        await act(async () => { soltar['Alfa'](); await new Promise(r => setTimeout(r, 0)) })
        expect(ficha()!.textContent).toContain('Beta')
        expect(ficha()!.textContent).not.toContain('Alfa')
    })
})

describe('"A seguir" no fim do filme, perfil infantil', () => {
    beforeEach(() => {
        semear(true)
        queueService.add({ id: String(BETA), name: 'Beta' })
    })

    it('próximo da fila com classificação imprópria: não toca, avisa e o filme atual segue', async () => {
        classificacao['Beta'] = '18'
        await montar()
        await tocar(ALFA)
        expect(player.props!.canGoNext).toBe(true)
        await act(async () => { player.props!.onNextEpisode!() })
        await esperar(() => aviso().includes('Beta'), 'o aviso de bloqueio aparecer')
        expect(tocando()).toBe('Alfa')
        // O filme que acabou continua na fila e o próximo segue lá (nada em laço).
        expect(queueService.has(String(ALFA))).toBe(false)
        expect(queueService.has(String(BETA))).toBe(true)
    })

    it('próximo liberado toca e o filme que acabou sai da fila', async () => {
        await montar()
        await tocar(ALFA)
        await act(async () => { player.props!.onNextEpisode!() })
        await esperar(() => tocando() === 'Beta', 'o próximo tocar')
    })

    it('player fechado durante a checagem: não reabre nada', async () => {
        let soltar: () => void = () => undefined
        await montar()
        await tocar(ALFA)
        ;(indexedDBCache.getCachedMovie as ReturnType<typeof vi.fn>).mockImplementation((name: string) =>
            new Promise(resolve => { soltar = () => resolve({ name, certification: 'L', genres: [], cachedAt: Date.now() }) }))
        await act(async () => { player.props!.onNextEpisode!() })
        await act(async () => { player.props!.onClose() })
        expect(tocando()).toBeNull()
        await act(async () => { soltar(); await new Promise(r => setTimeout(r, 0)) })
        expect(tocando()).toBeNull()
    })
})

describe('sem filtro nenhum: nada muda', () => {
    beforeEach(() => semear(false))

    it('a ficha pedida abre na hora, sem consulta de classificação nem leitura do filtro', async () => {
        pedirFicha(TERROR)
        await montar()
        await esperar(() => ficha() !== null, 'a ficha abrir')
        expect(ficha()!.textContent).toContain('Filme de Terror')
        expect(indexedDBCache.getCachedMovie).not.toHaveBeenCalled()
        expect(indexedDBCache.getHiddenItems).not.toHaveBeenCalled()
    })

    it('"A seguir" toca o próximo de forma síncrona, sem consulta', async () => {
        queueService.add({ id: String(BETA), name: 'Beta' })
        await montar()
        await tocar(ALFA)
        await act(async () => { player.props!.onNextEpisode!() })
        // Sem await de espera: abriu na mesma volta do act.
        expect(tocando()).toBe('Beta')
        expect(indexedDBCache.getCachedMovie).not.toHaveBeenCalled()
    })
})
