import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { resetStorageJsonCache } from '../services/storageJsonCache'
import { parentalService } from '../services/parentalService'
import { contarCanaisDoPerfilInfantil } from '../hooks/useContagemDeCanaisInfantil'
import { estadoDoPortao } from '../services/checagemDoClique'
import { esperar } from '../test/esperar'

/**
 * 🔒 Perfil infantil num provedor SEM nenhuma categoria infantil.
 *
 * A whitelist vazia não filtra (a conta não pode ficar sem canal), e a grade
 * montava o bloqueio de adultas à mão, só com o parental ligado: os canais
 * adultos apareciam para a criança. Agora a grade usa `montarPortaoDeCanais`,
 * e a contagem de canais da Início usa a MESMA função, então os números batem.
 *
 * A página é montada DE VERDADE; dublês: o IPC e o player.
 */

vi.mock('../components/AsyncVideoPlayer', () => {
    const Duble = () => <div data-testid="player" />
    return { default: Duble, AsyncVideoPlayer: Duble }
})
vi.mock('../components/FavoritesMosaic', () => ({ FavoritesMosaic: () => <div /> }))

import { LiveTV } from './LiveTV'

const CATEGORIAS = [
    { category_id: '2', category_name: 'Adultos +18', parent_id: 0 },
    { category_id: '3', category_name: 'Esportes', parent_id: 0 },
    { category_id: '4', category_name: 'Notícias', parent_id: 0 },
]
const CANAIS = [
    [21, 'Canal Noite', '2'],
    [22, 'Jogo Ao Vivo', '3'],
    [23, 'Jornal Hoje', '4'],
].map(([id, name, cat], i) => ({
    num: i + 1, name, stream_type: 'live', stream_id: id, stream_icon: '', epg_channel_id: '',
    added: '1600000000', category_id: cat, custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0,
}))

let root: Root | null = null
let container: HTMLDivElement | null = null
let categorias: () => unknown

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
const texto = () => container!.textContent ?? ''

async function montar(espera: string) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<MemoryRouter><LiveTV /></MemoryRouter>) })
    await esperar(() => texto().includes(espera), `aparecer "${espera}"`)
}

beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    categorias = () => ({ success: true, data: CATEGORIAS })
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
        invoke: vi.fn((canal: string) => {
            if (canal === 'streams:get-live') return Promise.resolve({ success: true, data: CANAIS })
            if (canal === 'categories:get-live') return Promise.resolve(categorias())
            return Promise.resolve({ success: true, data: [] })
        }),
        send: vi.fn(), on: vi.fn(), off: vi.fn(),
    }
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

describe('TV ao vivo: perfil infantil e provedor sem categoria infantil', () => {
    it('os canais adultos NÃO aparecem, mesmo sem parental ligado', async () => {
        semear(true)
        await montar('Jogo Ao Vivo')
        await esperar(() => !texto().includes('Canal Noite'), 'o filtro chegar')
        expect(texto()).toContain('Jornal Hoje')
    })

    it('a contagem da Início bate com a grade (mesma função)', async () => {
        semear(true)
        await montar('Jogo Ao Vivo')
        await esperar(() => !texto().includes('Canal Noite'), 'o filtro chegar')
        const naGrade = ['Jogo Ao Vivo', 'Jornal Hoje', 'Canal Noite'].filter(n => texto().includes(n)).length
        const contagem = contarCanaisDoPerfilInfantil({
            canais: CANAIS, categorias: CATEGORIAS, kidsAllowedChannelIds: new Set(), estado: estadoDoPortao(true),
        })
        expect(contagem).toBe(2)
        expect(naGrade).toBe(contagem)
    })

    it('categorias que não carregam: continua a tela de erro (falha fecha)', async () => {
        semear(true)
        categorias = () => ({ success: false, error: 'sem categorias' })
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => { root!.render(<MemoryRouter><LiveTV /></MemoryRouter>) })
        // a mensagem de erro é o parágrafo vermelho da LiveTvError
        await esperar(() => container!.querySelector('p[style*="248, 113, 113"]') !== null, 'a tela de erro aparecer')
        expect(texto()).not.toContain('Jogo Ao Vivo')
    })

    /** Canais já chegaram, categorias seguradas até o teste soltar. */
    async function montarSemCategorias() {
        let soltar: (v: unknown) => void = () => undefined
        categorias = () => new Promise(r => { soltar = r })
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => { root!.render(<MemoryRouter><LiveTV /></MemoryRouter>) })
        await act(async () => { await new Promise(r => setTimeout(r, 0)) })
        return () => act(async () => { soltar({ success: true, data: CATEGORIAS }) })
    }
    const guias = () => (window.ipcRenderer.send as unknown as ReturnType<typeof vi.fn>).mock.calls
        .filter(c => c[0] === 'web-remote:guide').flatMap(c => (c[1] as { channels: { name: string }[] }).channels.map(x => x.name))

    it('enquanto as categorias não chegam, nenhum canal sai: nem na grade, nem no guia do celular', async () => {
        semear(true)
        const soltar = await montarSemCategorias()
        expect(texto()).not.toContain('Canal Noite')
        expect(texto()).not.toContain('Jogo Ao Vivo')
        expect(guias()).toEqual([])
        await soltar()
        await esperar(() => texto().includes('Jogo Ao Vivo'), 'a grade aparecer')
        expect(guias()).toContain('Jogo Ao Vivo')
        expect(guias()).not.toContain('Canal Noite')
    })

    it('sem filtro, a grade não espera as categorias', async () => {
        semear(false)
        await montarSemCategorias()
        await esperar(() => texto().includes('Canal Noite'), 'a grade aparecer sem as categorias')
    })

    it('provedor que manda a categoria como NÚMERO: o parental continua escondendo a adulta', async () => {
        semear(false)
        parentalService.setConfig({ enabled: true, blockAdultCategories: true })
        const invoke = window.ipcRenderer.invoke as unknown as ReturnType<typeof vi.fn>
        invoke.mockImplementation((canal: string) => {
            if (canal === 'streams:get-live') return Promise.resolve({ success: true, data: CANAIS.map(c => ({ ...c, category_id: Number(c.category_id) })) })
            if (canal === 'categories:get-live') return Promise.resolve({ success: true, data: CATEGORIAS.map(c => ({ ...c, category_id: Number(c.category_id) })) })
            return Promise.resolve({ success: true, data: [] })
        })
        await montar('Jogo Ao Vivo')
        expect(texto()).not.toContain('Canal Noite')
    })

    it('sem filtro nenhum: todos os canais, como sempre', async () => {
        semear(false)
        await montar('Canal Noite')
        expect(texto()).toContain('Jogo Ao Vivo')
        expect(texto()).toContain('Jornal Hoje')
    })
})
