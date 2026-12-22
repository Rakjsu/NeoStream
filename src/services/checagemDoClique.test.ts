import { describe, it, expect, beforeEach, vi } from 'vitest'

/** 🔒 A regra ÚNICA do clique: abrir ou tocar um título com o filtro valendo. */

const m = vi.hoisted(() => ({
    cache: new Map<string, string | null>(),
    ocultos: new Set<string>(),
    liberados: new Set<string>(),
    buscarFilme: vi.fn(),
    buscarSerie: vi.fn(),
    hideItem: vi.fn(async () => undefined),
    setCacheMovie: vi.fn(async () => undefined),
}))

vi.mock('./indexedDBCache', () => ({
    indexedDBCache: {
        getCachedMovie: async (n: string) => (m.cache.has(n) ? { certification: m.cache.get(n) } : null),
        getCachedSeries: async (n: string) => (m.cache.has(n) ? { certification: m.cache.get(n) } : null),
        setCacheMovie: m.setCacheMovie,
        setCacheSeries: vi.fn(async () => undefined),
        isItemHidden: async (_t: string, n: string) => m.ocultos.has(n),
        isItemLiberado: async (_t: string, n: string) => m.liberados.has(n),
        hideItem: m.hideItem,
    },
}))
vi.mock('./tmdb', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./tmdb')>()),
    searchMovieByName: m.buscarFilme,
    searchSeriesByName: m.buscarSerie,
}))

import { avisoDeBloqueio, checarClique, estadoDoPortao } from './checagemDoClique'
import { parentalService } from './parentalService'

const infantil = () => estadoDoPortao(true)
const adulto = () => estadoDoPortao(false)

beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    m.cache.clear(); m.ocultos.clear(); m.liberados.clear()
    m.buscarFilme.mockReset().mockResolvedValue(null)
    m.buscarSerie.mockReset().mockResolvedValue(null)
    m.hideItem.mockClear(); m.setCacheMovie.mockClear()
    parentalService.setConfig({ enabled: false, maxRating: '12', blockAdultCategories: true })
})

describe('checarClique', () => {
    it('sem filtro: pode, sem consultar nada', async () => {
        expect((await checarClique('movie', 'X', adulto())).pode).toBe(true)
        expect(m.buscarFilme).not.toHaveBeenCalled()
    })

    it('infantil: classificação infantil abre; imprópria barra e esconde', async () => {
        m.cache.set('Bom', 'L').set('Ruim', '16')
        expect((await checarClique('movie', 'Bom', infantil())).pode).toBe(true)
        expect(await checarClique('movie', 'Ruim', infantil())).toMatchObject({ pode: false, motivo: 'infantil', escondeu: true })
        expect(m.hideItem).toHaveBeenCalledExactlyOnceWith('movie', 'Ruim')
    })

    it('infantil sem classificação: barra AGORA, mas não esconde', async () => {
        expect(await checarClique('movie', 'Sem nota', infantil())).toMatchObject({ pode: false, escondeu: false })
        expect(m.hideItem).not.toHaveBeenCalled()
    })

    it('infantil: já oculto barra sem consultar; liberado pelo responsável abre', async () => {
        m.ocultos.add('Oculto'); m.cache.set('Liberado', '16'); m.liberados.add('Liberado')
        expect((await checarClique('movie', 'Oculto', infantil())).pode).toBe(false)
        expect(m.buscarFilme).not.toHaveBeenCalled()
        expect((await checarClique('movie', 'Liberado', infantil())).pode).toBe(true)
    })

    it('sem cache consulta a TMDB com o ano do nome, grava e decide na hora', async () => {
        m.buscarFilme.mockResolvedValue({ certification: '18', genres: [{ id: 1, name: 'Terror' }] })
        parentalService.setConfig({ enabled: true })
        expect(await checarClique('movie', 'Novo (2020)', adulto())).toMatchObject({ pode: false, motivo: 'parental', certification: '18', daTmdb: true })
        expect(m.buscarFilme).toHaveBeenCalledWith('Novo (2020)', '2020')
        expect(m.setCacheMovie).toHaveBeenCalledWith('Novo (2020)', '18', ['Terror'])
        expect(m.hideItem).not.toHaveBeenCalled()
    })

    it('parental: dentro do limite ou sem classificação, abre', async () => {
        parentalService.setConfig({ enabled: true })
        m.cache.set('Doze', '12')
        expect((await checarClique('movie', 'Doze', adulto())).pode).toBe(true)
        expect((await checarClique('movie', 'Sem nota', adulto())).pode).toBe(true)
    })

    it('erro na consulta com filtro valendo: fechado', async () => {
        m.buscarSerie.mockRejectedValue(new Error('rede'))
        expect(await checarClique('series', 'S', infantil())).toMatchObject({ pode: false, motivo: 'erro', escondeu: false })
    })
})

describe('avisoDeBloqueio', () => {
    const t = (_s: string, k: string) => (k === 'blockedByParental' ? '{name} é {rating}' : 'não disponível')
    it('nome com $ não vira padrão de substituição', () => {
        expect(avisoDeBloqueio(t, 'Ca$&h', { motivo: 'parental', certification: '18' })).toBe('Ca$&h é 18')
        expect(avisoDeBloqueio(t, 'X', { motivo: 'infantil', certification: null })).toBe('"X" não disponível')
    })
})
