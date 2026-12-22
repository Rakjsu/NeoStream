import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { resetStorageJsonCache } from '../services/storageJsonCache'
import { esperar } from '../test/esperar'

/**
 * 🔒 As outras qualidades de um canal também passam pelo filtro.
 *
 * "Canal FHD/HD/SD" viram um card só, e a grade conferia apenas o canal que
 * representa o card. Os botões de qualidade da ficha, o menu do player (que é
 * também a lista da troca AUTOMÁTICA quando o canal cai) e o mosaico de
 * favoritos saíam da lista crua: a variante de uma categoria escondida
 * aparecia e tocava por ali.
 *
 * A página é montada DE VERDADE. Dublês: o IPC, o player (anota as props) e o
 * mosaico (anota os canais que recebe).
 */

interface Canal { stream_id: number; name: string }
const player: { variantes: number[] | null } = { variantes: null }
const mosaico: { canais: number[] | null } = { canais: null }

vi.mock('../components/AsyncVideoPlayer', () => {
    const Duble = (props: { movie: Canal; liveQualityVariants?: { channel: Canal }[] }) => {
        player.variantes = (props.liveQualityVariants ?? []).map(v => v.channel.stream_id)
        return <div data-testid="player">{props.movie.name}</div>
    }
    return { default: Duble, AsyncVideoPlayer: Duble }
})
vi.mock('../components/FavoritesMosaic', () => ({
    FavoritesMosaic: (props: { channels: Canal[] }) => {
        mosaico.canais = props.channels.map(c => c.stream_id)
        return <div data-testid="mosaico" />
    },
}))

import { LiveTV } from './LiveTV'
import { favoritesService } from '../services/favoritesService'
import { parentalService } from '../services/parentalService'

const CATEGORIAS = [
    { category_id: '1', category_name: 'Infantil', parent_id: 0 },
    { category_id: '2', category_name: 'Adultos', parent_id: 0 },
]
const FHD = 11, HD = 12, SD = 13, OUTRO = 14, ADULTO = 15, UNICO = 16
const ITENS: Array<[number, string, string]> = [
    [FHD, 'Desenho [FHD]', '1'],
    [HD, 'Desenho [HD]', '2'], // a mesma "marca", numa categoria que o filtro esconde
    [SD, 'Desenho [SD]', '1'],
    [OUTRO, 'Outro Canal', '1'],
    [ADULTO, 'Canal Noite', '2'],
    [UNICO, 'Filmes [FHD]', '1'],
    [17, 'Filmes [HD]', '2'],
]
const CANAIS = ITENS.map(([id, name, cat], i) => ({
    num: i + 1, name, stream_type: 'live', stream_id: id, stream_icon: '', epg_channel_id: '',
    added: '1600000000', category_id: cat, custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0,
}))

let root: Root | null = null
let container: HTMLDivElement | null = null

function semear(infantil: boolean, marcados: number[] = []) {
    localStorage.clear()
    sessionStorage.clear()
    localStorage.setItem('neostream_active_playlist_id', 'pl1')
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{
            id: 'p1', name: 'Perfil', avatar: '🙂', isKids: infantil, createdAt: 1,
            ...(marcados.length > 0 ? { allowedChannelIds: marcados.map(String) } : {}),
        }],
    }))
    resetStorageJsonCache()
}

const texto = () => container!.textContent ?? ''
const botoes = () => Array.from(container!.querySelectorAll('button'))
/** Os botões de qualidade da ficha levam o nome do canal no title. */
const qualidadesDaFicha = () => botoes().map(b => b.getAttribute('title') ?? '').filter(t => t.startsWith('Desenho ['))

async function montar() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<MemoryRouter><LiveTV /></MemoryRouter>) })
    await esperar(() => texto().includes('Desenho [FHD]'), 'a grade aparecer')
}

async function tocar(id: number) {
    await act(async () => {
        window.dispatchEvent(new CustomEvent('miniPlayerExpand', {
            detail: { contentId: String(id), contentType: 'live', currentTime: 0 },
        }))
    })
    await esperar(() => player.variantes !== null, 'o player abrir')
}

async function abrirFichaDoCanal(nome: string, comQualidades = true) {
    const rotulo = Array.from(container!.querySelectorAll('.channels-grid *'))
        .find(el => el.children.length === 0 && el.textContent === nome) as HTMLElement
    await act(async () => { rotulo.click() })
    if (comQualidades) await esperar(() => qualidadesDaFicha().length > 0, 'os botões de qualidade aparecerem')
}

beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke: vi.fn((canal: string) => {
            if (canal === 'streams:get-live') return Promise.resolve({ success: true, data: CANAIS })
            if (canal === 'categories:get-live') return Promise.resolve({ success: true, data: CATEGORIAS })
            return Promise.resolve({ success: true, data: [] })
        }),
        send: vi.fn(), on: vi.fn(), off: vi.fn(),
    }
    player.variantes = null
    mosaico.canais = null
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    document.body.innerHTML = ''
    parentalService.setConfig({ enabled: false })
    vi.unstubAllGlobals()
})

describe('TV ao vivo: variante escondida pelo filtro', () => {
    it('infantil: a ficha e o player não oferecem a qualidade da categoria escondida', async () => {
        semear(true)
        await montar()
        await esperar(() => !texto().includes('Canal Noite'), 'o filtro chegar')
        await abrirFichaDoCanal('Desenho [FHD]')
        expect(qualidadesDaFicha()).toEqual(['Desenho [FHD]', 'Desenho [SD]'])
        await tocar(FHD)
        expect(player.variantes).toEqual([FHD, SD])
    })

    it('infantil: sobrando uma qualidade só, a ficha não mostra botão de qualidade', async () => {
        semear(true)
        await montar()
        await esperar(() => !texto().includes('Canal Noite'), 'o filtro chegar')
        const antes = botoes().length
        await abrirFichaDoCanal('Filmes [FHD]', false)
        await esperar(() => botoes().length > antes, 'a ficha abrir')
        expect(botoes().filter(b => (b.getAttribute('title') ?? '').startsWith('Filmes ['))).toHaveLength(0)
    })

    it('infantil com 👶 no card: as outras qualidades DELE continuam, menos a escondida', async () => {
        semear(true, [FHD])
        await montar()
        await esperar(() => !texto().includes('Outro Canal'), 'a marca 👶 valer')
        await tocar(FHD)
        expect(player.variantes).toEqual([FHD, SD])
    })

    it('infantil com o agrupamento desligado: só a qualidade marcada com 👶', async () => {
        semear(true, [FHD])
        localStorage.setItem('neostream_group_variants', 'off')
        await montar()
        await esperar(() => !texto().includes('Desenho [SD]'), 'a marca 👶 valer')
        await tocar(FHD)
        // uma opção só = nada a escolher, nem para onde cair
        expect(player.variantes).toEqual([])
    })

    it('parental valendo: some do player e o mosaico não mostra o favorito bloqueado', async () => {
        semear(false)
        for (const id of [ADULTO, OUTRO]) {
            favoritesService.add({ id: String(id), type: 'channel', title: 'x', poster: '' })
        }
        parentalService.setConfig({ enabled: true, blockAdultCategories: true })
        await montar()
        await esperar(() => !texto().includes('Canal Noite'), 'o filtro chegar')
        const abrirMosaico = botoes().find(b => /mosaic/i.test(`${b.getAttribute('title')} ${b.textContent}`))!
        await act(async () => { abrirMosaico.click() })
        await esperar(() => mosaico.canais !== null, 'o mosaico abrir')
        expect(mosaico.canais).toEqual([OUTRO])
        await tocar(FHD)
        expect(player.variantes).toEqual([FHD, SD])
    })

    it('sem filtro nenhum: todas as qualidades, como sempre', async () => {
        semear(false)
        await montar()
        await abrirFichaDoCanal('Desenho [FHD]')
        expect(qualidadesDaFicha()).toEqual(['Desenho [FHD]', 'Desenho [HD]', 'Desenho [SD]'])
        await tocar(FHD)
        expect(player.variantes).toEqual([FHD, HD, SD])
    })
})
