import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { resetStorageJsonCache } from '../services/storageJsonCache'
import { esperar } from '../test/esperar'

/**
 * 🔒 A versão que o filtro infantil/parental esconde não pode voltar pelo
 * seletor de versões.
 *
 * O card único junta as versões do mesmo filme (4K, legendado…). A grade só
 * mostrava o que passava no filtro, mas a ficha, o contador 🎞️ e o menu de
 * versões do PLAYER montavam a lista pelo catálogo cru: a versão de uma
 * categoria bloqueada (ou já escondida do perfil infantil) aparecia ali e
 * abria com um clique, sem nenhuma checagem.
 *
 * A página é montada DE VERDADE, com a ficha real. Dublês: o IPC do catálogo,
 * o IndexedDB das classificações, a busca na TMDB e o player (que só anota as
 * props — é por elas que a lista de versões chega nele).
 */

interface Filme { stream_id: number; name: string }
interface PropsDoPlayer {
    movie: Filme
    allMovies?: Filme[]
    resumeTime?: number | null
    onSwitchVersion: (filme: Filme, tempo: number) => void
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

const CATEGORIAS = [
    { category_id: '1', category_name: 'Filmes', parent_id: 0 },
    { category_id: '2', category_name: 'Terror 4K', parent_id: 0 },
]

// Um filme, três versões; a 4K mora numa categoria que o filtro bloqueia.
const ALFA = 1, ALFA_4K = 2, ALFA_LEG = 3, BETA = 4
const ITENS: Array<[number, string, string]> = [
    [ALFA, 'Alfa', '1'], [ALFA_4K, 'Alfa 4K', '2'], [ALFA_LEG, 'Alfa [L]', '1'], [BETA, 'Beta', '1'],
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
let escondidos: string[]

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
const ROTULOS = ['Dublado', 'Legendado', '4K Dublado']
const botoesDeVersao = () => Array.from(ficha()?.querySelectorAll('button') ?? [])
    .filter(b => ROTULOS.includes((b.textContent ?? '').trim()))
const versoes = () => botoesDeVersao().map(b => (b.textContent ?? '').trim())

async function montar() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<MemoryRouter><VOD /></MemoryRouter>) })
    await esperar(() => cards().length > 0, 'a grade aparecer')
}

async function abrirFicha(nome: string) {
    await act(async () => { card(nome).click() })
    await esperar(() => ficha() !== null, `a ficha de "${nome}" abrir`)
}

async function tocar(id: number) {
    await act(async () => {
        window.dispatchEvent(new CustomEvent('miniPlayerExpand', {
            detail: { contentId: String(id), contentType: 'movie', currentTime: 5 },
        }))
    })
    await esperar(() => player.props !== null, 'o player abrir')
}
const noPlayer = () => (player.props!.allMovies ?? []).map(f => f.stream_id)
const tocando = () => container!.querySelector('[data-testid="player"]')?.textContent ?? null
const filme = (id: number) => FILMES.find(f => f.stream_id === id)!

beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke: vi.fn((canal: string) => {
            if (canal === 'streams:get-vod') return Promise.resolve({ success: true, data: FILMES })
            if (canal === 'categories:get-vod') return Promise.resolve({ success: true, data: CATEGORIAS })
            return Promise.resolve({ success: true, data: [] })
        }),
        send: vi.fn(), on: vi.fn(), off: vi.fn(),
    }
    player.props = null
    escondidos = []
    classificacao = { 'Alfa': 'L', 'Alfa [L]': 'L', 'Alfa 4K': 'L', 'Beta': 'L' }
    vi.spyOn(indexedDBCache, 'getHiddenItems').mockImplementation(async () => escondidos)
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

describe('perfil infantil: a versão escondida não aparece no seletor', () => {
    beforeEach(() => semear(true))

    it('ficha e contador do card só contam as versões que passaram no filtro', async () => {
        await montar()
        await esperar(() => (card('Alfa').textContent ?? '').includes('🎞️ 2'), 'o contador mostrar 2 versões')
        await abrirFicha('Alfa')
        expect(versoes()).toEqual(['Dublado', 'Legendado'])
    })

    it('player: o menu de versões não recebe a versão da categoria bloqueada', async () => {
        await montar()
        await esperar(() => (card('Alfa').textContent ?? '').includes('🎞️ 2'), 'o filtro chegar')
        await tocar(ALFA)
        expect(noPlayer()).toEqual([ALFA, ALFA_LEG, BETA])
    })

    it('versão já escondida pelo nome (oculta do perfil) também sai', async () => {
        escondidos = ['alfa l']
        await montar()
        await esperar(() => !(card('Alfa').textContent ?? '').includes('🎞️'), 'sobrar uma versão só')
        await abrirFicha('Alfa')
        expect(versoes()).toEqual([])
    })
})

describe('perfil infantil: trocar de versão passa pela checagem do card', () => {
    beforeEach(() => semear(true))

    it('na ficha, versão imprópria não abre, avisa e some do seletor', async () => {
        classificacao['Alfa [L]'] = '18'
        await montar()
        await abrirFicha('Alfa')
        await esperar(() => versoes().length === 2, 'o seletor aparecer')
        await act(async () => { botoesDeVersao().find(b => b.textContent!.trim() === 'Legendado')!.click() })
        await esperar(() => aviso().includes('Alfa [L]'), 'o aviso de bloqueio aparecer')
        expect(ficha()!.textContent).not.toContain('Alfa [L]')
        expect(versoes()).toEqual([])
    })

    it('na ficha, versão liberada abre', async () => {
        await montar()
        await abrirFicha('Alfa')
        await esperar(() => versoes().length === 2, 'o seletor aparecer')
        await act(async () => { botoesDeVersao().find(b => b.textContent!.trim() === 'Legendado')!.click() })
        await esperar(() => (ficha()?.textContent ?? '').includes('Alfa [L]'), 'a ficha trocar de versão')
    })

    it('no player, versão imprópria não toca e avisa; o filme atual segue', async () => {
        classificacao['Alfa [L]'] = '18'
        await montar()
        await tocar(ALFA)
        await act(async () => { player.props!.onSwitchVersion(filme(ALFA_LEG), 42) })
        await esperar(() => aviso().includes('Alfa [L]'), 'o aviso de bloqueio aparecer')
        expect(tocando()).toBe('Alfa')
        expect(player.props!.resumeTime).toBe(5)
    })

    it('no player, versão liberada troca e mantém o tempo', async () => {
        await montar()
        await tocar(ALFA)
        await act(async () => { player.props!.onSwitchVersion(filme(ALFA_LEG), 42) })
        await esperar(() => tocando() === 'Alfa [L]', 'o player trocar de versão')
        expect(player.props!.resumeTime).toBe(42)
    })

    it('duas trocas durante a checagem: vale a última pedida, não a que responde primeiro', async () => {
        await montar()
        await tocar(BETA)
        const soltar: Record<string, () => void> = {}
        vi.spyOn(indexedDBCache, 'getCachedMovie').mockImplementation((name: string) => new Promise(resolve => {
            soltar[name] = () => resolve({ name, certification: 'L', genres: [], cachedAt: Date.now() })
        }))
        await act(async () => { player.props!.onSwitchVersion(filme(ALFA), 42) })
        await act(async () => { player.props!.onSwitchVersion(filme(ALFA_LEG), 43) })
        await act(async () => { soltar['Alfa'](); await new Promise(r => setTimeout(r, 0)) })
        expect(tocando()).toBe('Beta')
        await act(async () => { soltar['Alfa [L]'](); await new Promise(r => setTimeout(r, 0)) })
        expect(tocando()).toBe('Alfa [L]')
        expect(player.props!.resumeTime).toBe(43)
    })

    it('fechar o player durante a checagem não o reabre', async () => {
        let soltar: () => void = () => undefined
        await montar()
        await tocar(ALFA)
        vi.spyOn(indexedDBCache, 'getCachedMovie').mockImplementation((name: string) => new Promise(resolve => {
            soltar = () => resolve({ name, certification: 'L', genres: [], cachedAt: Date.now() })
        }))
        await act(async () => { player.props!.onSwitchVersion(filme(ALFA_LEG), 42) })
        await act(async () => { player.props!.onClose() })
        expect(tocando()).toBeNull()
        await act(async () => { soltar(); await new Promise(r => setTimeout(r, 0)) })
        expect(tocando()).toBeNull()
        expect(ficha()).toBeNull()
    })
})

describe('perfil adulto', () => {
    beforeEach(() => semear(false))

    it('sem filtro nenhum vê e troca todas as versões, na hora', async () => {
        await montar()
        expect(card('Alfa').textContent).toContain('🎞️ 3')
        await abrirFicha('Alfa')
        expect(versoes()).toEqual(['Dublado', '4K Dublado', 'Legendado'])
        await act(async () => { botoesDeVersao().find(b => b.textContent!.trim() === '4K Dublado')!.click() })
        expect(ficha()!.textContent).toContain('Alfa 4K')
        await tocar(ALFA)
        expect(noPlayer()).toEqual([ALFA, ALFA_4K, ALFA_LEG, BETA])
        await act(async () => { player.props!.onSwitchVersion(filme(ALFA_4K), 42) })
        expect(tocando()).toBe('Alfa 4K')
    })

    it('com o parental valendo, a versão da categoria bloqueada sai da ficha e do player', async () => {
        parentalService.setConfig({ enabled: true, blockAdultCategories: true })
        await montar()
        await esperar(() => (card('Alfa').textContent ?? '').includes('🎞️ 2'), 'o filtro chegar')
        await abrirFicha('Alfa')
        expect(versoes()).toEqual(['Dublado', 'Legendado'])
        await tocar(ALFA)
        expect(noPlayer()).toEqual([ALFA, ALFA_LEG, BETA])
    })
})
