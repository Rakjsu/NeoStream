import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { resetStorageJsonCache } from '../services/storageJsonCache'
import { parentalService } from '../services/parentalService'
import { esperar } from '../test/esperar'

/**
 * 🔒 A janela destacada de múltiplos canais (/multiview) é uma rota própria:
 * não passa pela grade da TV ao vivo e listava o catálogo cru. Agora só entra
 * o canal que `isLiveChannelVisible` deixa ver; o canal inicial (?initial=)
 * também passa pelo portão; categorias que não carregam = lista vazia.
 *
 * A janela é montada DE VERDADE. Dublê: o mosaico (anota o que recebe) e o IPC.
 */

interface Canal { id: string | number; name: string }
const mosaico: { canais: Canal[] | null; inicial: unknown } = { canais: null, inicial: undefined }

vi.mock('../components/MultiView', () => ({
    MultiView: (props: { channels: Canal[]; initialChannelId?: string }) => {
        mosaico.canais = props.channels
        mosaico.inicial = props.initialChannelId
        return <div data-testid="mosaico" />
    },
}))

import MultiViewWindow from './MultiViewWindow'

const CATEGORIAS = [
    { category_id: '1', category_name: 'Infantil' },
    { category_id: '2', category_name: 'Adultos' },
    { category_id: '3', category_name: 'Esportes' },
]
const CANAIS = [
    { stream_id: 11, name: 'Desenho', stream_icon: '', category_id: '1' },
    { stream_id: 12, name: 'Canal Noite', stream_icon: '', category_id: '2' },
    { stream_id: 13, name: 'Jogo', stream_icon: '', category_id: '3' },
]

let root: Root | null = null
let container: HTMLDivElement | null = null
let invoke: ReturnType<typeof vi.fn>
let categorias: () => unknown

function semear(infantil: boolean, marcados: string[] = []) {
    localStorage.clear()
    sessionStorage.clear()
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: 'p1',
        profiles: [{
            id: 'p1', name: 'Perfil', avatar: '🙂', isKids: infantil, createdAt: 1,
            ...(marcados.length > 0 ? { allowedChannelIds: marcados } : {}),
        }],
    }))
    resetStorageJsonCache()
}

async function montar(busca = '') {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<MemoryRouter initialEntries={[`/multiview${busca}`]}><MultiViewWindow /></MemoryRouter>) })
    await esperar(() => mosaico.canais !== null, 'o mosaico abrir')
}
const ids = () => (mosaico.canais ?? []).map(c => Number(c.id))

beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    categorias = () => ({ success: true, data: CATEGORIAS })
    invoke = vi.fn((canal: string) => {
        if (canal === 'streams:get-live') return Promise.resolve({ success: true, data: CANAIS })
        if (canal === 'categories:get-live') return Promise.resolve(categorias())
        return Promise.resolve({ success: true, data: [] })
    })
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn() }
    mosaico.canais = null
    mosaico.inicial = undefined
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    parentalService.setConfig({ enabled: false })
})

describe('janela destacada de múltiplos canais com o filtro', () => {
    it('infantil: só as categorias infantis entram', async () => {
        semear(true)
        await montar()
        expect(ids()).toEqual([11])
    })

    it('infantil com 👶: só o canal marcado', async () => {
        semear(true, ['11'])
        await montar()
        expect(ids()).toEqual([11])
    })

    it('infantil: o canal inicial de categoria escondida não abre', async () => {
        semear(true)
        await montar('?initial=12')
        expect(ids()).toEqual([11])
        // o mosaico recebe o id, mas ele não está na lista: não há como abrir
        expect(ids()).not.toContain(12)
    })

    it('parental valendo: categoria adulta sai', async () => {
        semear(false)
        parentalService.setConfig({ enabled: true, blockAdultCategories: true })
        await montar()
        expect(ids()).toEqual([11, 13])
    })

    it('parental destravado por PIN na janela principal: a destacada mostra tudo; no infantil o destrave não vale', async () => {
        semear(false)
        parentalService.setConfig({ enabled: true, blockAdultCategories: true })
        await montar('?initial=12&liberado=1')
        expect(ids()).toEqual([11, 12, 13])
        await act(async () => { root!.unmount() })
        container!.remove()
        mosaico.canais = null
        semear(true)
        await montar('?liberado=1')
        expect(ids()).toEqual([11])
    })

    it('categorias que não carregam com o filtro valendo: lista vazia', async () => {
        semear(true)
        categorias = () => ({ success: false })
        await montar()
        expect(ids()).toEqual([])
    })

    it('sem filtro: tudo como sempre, sem pedir categorias', async () => {
        semear(false)
        await montar('?initial=12')
        expect(ids()).toEqual([11, 12, 13])
        expect(mosaico.inicial).toBe('12')
        expect(invoke.mock.calls.some(c => c[0] === 'categories:get-live')).toBe(false)
    })
})
