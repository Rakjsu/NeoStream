import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Guarda da divisao do Home.tsx em hooks e pecas (src/pages/home/).
 * A divisao nao pode mudar comportamento; estas linhas eram o que nenhum outro
 * teste cobria depois que o codigo trocou de arquivo. Le o fonte porque o
 * repositorio nao monta a Home inteira so para isto.
 */
const raiz = path.resolve(__dirname, '..')
const ler = (rel: string) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n')

describe('Home dividida: o que mudou de arquivo continua igual', () => {
    it('as fileiras sao funcoes chamadas inline, nao componentes (a rolagem do carrossel sobrevive)', () => {
        const secao = ler('src/pages/home/renderContentSection.tsx')
        const card = ler('src/pages/home/renderContentCard.tsx')
        expect(secao).toContain('export function renderContentSection(ctx')
        expect(card).toContain('export function renderContentCard(ctx')
        expect(secao).toContain('return renderContentCard(ctx, {')
        const home = ler('src/pages/Home.tsx')
        expect(home).not.toMatch(/<RenderContent(Section|Card)/)
        expect(home).toContain('renderContentSection(ctxFileira, {')
    })

    it('o portao parental/infantil continua julgando CADA fileira, com o ocultos do clique', () => {
        const secao = ler('src/pages/home/renderContentSection.tsx')
        expect(secao).toContain('const alvo = descreverItemDaHome(item, type)')
        expect(secao).toContain('return passaNoPortao(alvo)')
        expect(secao).toContain('if (isKidsProfile && hiddenItems.has(`${alvo.kind}_${normalizeContentName(alvo.name)}`)) return false')
    })

    it('a Home entrega o portao, os ocultos e o clique ao contexto das fileiras', () => {
        const home = ler('src/pages/Home.tsx')
        expect(home).toContain('isVisible, isKidsProfile, hiddenItems, passaNoPortao, removeFromContinue, blockRecommendation,')
        expect(home).toContain('t, updatedSeriesIds, framePreviewTimer, setFramePreview, handleContentClick,')
    })

    it('a Home chama os hooks tirados dela, na mesma ordem dos efeitos de antes', () => {
        const home = ler('src/pages/Home.tsx')
        const ordem = [
            'useSaidasDoCatalogo(allMovies, allSeries)',
            'useExpiryBanner()',
            'useMiniPlayerExpand(allMovies, allSeries, setPlayingContent)',
            'useNovosEpisodios(allSeries, refreshTrigger, t)',
            'useRecomendacoes(allMovies, allSeries)',
        ].map(trecho => {
            const i = home.indexOf(trecho)
            expect(i, `Home.tsx nao chama ${trecho}`).toBeGreaterThan(-1)
            return i
        })
        expect([...ordem].sort((a, b) => a - b)).toEqual(ordem)
    })

    it('os efeitos tirados da Home guardam as dependencias de antes', () => {
        expect(ler('src/pages/home/useSaidasDoCatalogo.ts')).toContain('}, [allMovies, allSeries]);')
        expect(ler('src/pages/home/useNovosEpisodios.ts')).toContain('}, [allSeries.length, refreshTrigger]);')
        expect(ler('src/pages/home/useRecomendacoes.ts')).toContain('}, [allSeries.length, allMovies.length]);')
        expect(ler('src/pages/home/useMiniPlayerExpand.ts')).toContain("window.addEventListener('miniPlayerExpand'")
    })

    it('o cache do catalogo continua de modulo (sobrevive a remontar a Home)', () => {
        const cache = ler('src/pages/home/dataCache.ts')
        expect(cache).toContain('export const dataCache = {')
        expect(cache).toContain('TTL: 5 * 60 * 1000')
        expect(ler('src/pages/Home.tsx')).toContain("from './home/dataCache'")
    })

    it('a Home abaixo de 900 linhas (o motivo da divisao)', () => {
        expect(ler('src/pages/Home.tsx').split('\n').length).toBeLessThan(900)
    })
})
