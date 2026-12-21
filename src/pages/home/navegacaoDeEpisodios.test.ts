import { describe, it, expect } from 'vitest'
import {
    canGoNextEpisode, canGoPreviousEpisode, episodioAnterior, proximoEpisodio,
    type DadosDosEpisodios,
} from './episodeNavigation'

const ep = (n: number) => ({ id: n, episode_num: n })
const dados: DadosDosEpisodios = {
    seriesId: '1',
    episodes: { '1': [ep(1), ep(2)], '2': [ep(1), ep(2)], '3': [] },
}
const tocando = (season: number, episode: number) => ({ type: 'series' as const, season, episode })

describe('navegacao de episodios da Home', () => {
    it('vai ao episodio seguinte da temporada', () => {
        expect(proximoEpisodio(tocando(1, 1), dados)).toEqual({ season: 1, episode: 2 })
        expect(canGoNextEpisode(tocando(1, 1), dados)).toBe(true)
    })

    it('no ultimo da temporada vai ao primeiro da proxima', () => {
        expect(proximoEpisodio(tocando(1, 2), dados)).toEqual({ season: 2, episode: 1 })
    })

    it('no ultimo da ultima temporada com episodios nao ha proximo (temporada vazia nao conta)', () => {
        expect(proximoEpisodio(tocando(2, 2), dados)).toBeNull()
        expect(canGoNextEpisode(tocando(2, 2), dados)).toBe(false)
    })

    it('volta ao anterior da temporada, ou ao ultimo da temporada anterior', () => {
        expect(episodioAnterior(tocando(1, 2), dados)).toEqual({ season: 1, episode: 1 })
        expect(episodioAnterior(tocando(2, 1), dados)).toEqual({ season: 1, episode: 2 })
        expect(canGoPreviousEpisode(tocando(1, 1), dados)).toBe(false)
    })

    it('filme, sem dados ou sem temporada/episodio: nada a navegar', () => {
        expect(proximoEpisodio({ type: 'movie' }, dados)).toBeNull()
        expect(proximoEpisodio(tocando(1, 1), null)).toBeNull()
        expect(episodioAnterior({ type: 'series' }, dados)).toBeNull()
        expect(proximoEpisodio(null, dados)).toBeNull()
    })
})
