import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EXPIRY_SNOOZE_KEY } from '../../utils/expiryWarning';
import { useMiniPlayerExpand } from './useMiniPlayerExpand';
import { useExpiryBanner } from './useExpiryBanner';
import { useRecomendacoes } from './useRecomendacoes';
import type { MovieData, SeriesData } from './types';

/**
 * Hooks tirados da Home (N004). A divisao nao pode mudar comportamento; estes
 * casos travam o que os testes que montam a Home inteira nao alcancam:
 * a limpeza do ouvinte do mini player, o "dispensar por 24h" do banner de
 * expiracao e o "so uma vez" das recomendacoes.
 */
const getHomeRecommendations = vi.fn()
vi.mock('../../services/recommendationService', () => ({
    getHomeRecommendations: (...a: unknown[]) => getHomeRecommendations(...a),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

function montar<T>(usar: (p: T) => unknown, props: T) {
    const saida: { atual: unknown } = { atual: undefined }
    function Sonda({ p }: { p: T }) {
        saida.atual = usar(p)
        return null
    }
    act(() => { root.render(<Sonda p={props} />) })
    return {
        saida,
        rerender: (p: T) => act(() => { root.render(<Sonda p={p} />) }),
    }
}

beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    localStorage.clear()
    getHomeRecommendations.mockReset()
})
afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
})

const filme = (id: number) => ({ stream_id: id, name: `F${id}` }) as unknown as MovieData

describe('useMiniPlayerExpand', () => {
    it('reabre o filme do evento e, desmontado, para de ouvir', () => {
        const set = vi.fn()
        montar(({ f, s }: { f: MovieData[]; s: SeriesData[] }) => useMiniPlayerExpand(f, s, set), { f: [filme(7)], s: [] })
        act(() => { window.dispatchEvent(new CustomEvent('miniPlayerExpand', { detail: { contentId: '7', contentType: 'movie', currentTime: 42 } })) })
        expect(set).toHaveBeenCalledTimes(1)
        expect(set).toHaveBeenCalledWith({ id: '7', type: 'movie', name: 'F7', resumeTime: 42 })
        act(() => root.unmount())
        act(() => { window.dispatchEvent(new CustomEvent('miniPlayerExpand', { detail: { contentId: '7', contentType: 'movie' } })) })
        expect(set).toHaveBeenCalledTimes(1)
        root = createRoot(container)
    })

    it('serie fora da lista usa o titulo do evento', () => {
        const set = vi.fn()
        montar(() => useMiniPlayerExpand([], [], set), {})
        act(() => { window.dispatchEvent(new CustomEvent('miniPlayerExpand', { detail: { contentId: '9', contentType: 'series', title: 'Alheia', seasonNumber: 2, episodeNumber: 3 } })) })
        expect(set).toHaveBeenCalledWith({ id: '9', type: 'series', name: 'Alheia', season: 2, episode: 3, resumeTime: 0 })
    })
})

describe('useExpiryBanner', () => {
    it('dispensar grava 24h de adiamento e some com o banner', async () => {
        const dias = Math.floor(Date.now() / 1000) + 2 * 86400
        ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
            invoke: vi.fn(async () => ({ success: true, user: { exp_date: dias } })),
        }
        const h = montar(() => useExpiryBanner(), {})
        await act(async () => { await Promise.resolve() })
        const r = h.saida.atual as { expiryBanner: number | null; snoozeExpiry: () => void }
        expect(r.expiryBanner).toBe(1)
        const antes = Date.now()
        act(() => r.snoozeExpiry())
        const ate = Number(localStorage.getItem(EXPIRY_SNOOZE_KEY))
        expect(ate - antes).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000)
        expect(ate - antes).toBeLessThan(24 * 60 * 60 * 1000 + 5000)
        expect((h.saida.atual as { expiryBanner: number | null }).expiryBanner).toBeNull()
    })
})

describe('useRecomendacoes', () => {
    it('calcula uma vez: mudar o tamanho das listas com grupos prontos nao recalcula', async () => {
        getHomeRecommendations.mockResolvedValue([{ seedName: 'X', items: [] }])
        type P = { f: MovieData[]; s: SeriesData[] }
        const h = montar(({ f, s }: P) => useRecomendacoes(f, s), { f: [filme(1)], s: [] })
        await act(async () => { await Promise.resolve() })
        expect((h.saida.atual as [unknown[]])[0]).toHaveLength(1)
        expect(getHomeRecommendations).toHaveBeenCalledTimes(1)
        h.rerender({ f: [filme(1), filme(2)], s: [] })
        await act(async () => { await Promise.resolve() })
        expect(getHomeRecommendations).toHaveBeenCalledTimes(1)
    })
})
