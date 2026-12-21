import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * N042: o useMemo que filtra a grade de Filmes/Séries tem que listar nas deps
 * o que chega assíncrono (ocultos, categorias bloqueadas, classificações),
 * senão o filtro de visibilidade fica velho. N027: a grade monta o filtro uma
 * vez por passada (criarFiltroDeVisibilidade), não chama isItemVisible por item.
 */
const paginas: Array<[string, RegExp]> = [
    ['src/pages/VOD.tsx', /\}, \[sortedStreams,[^\]]*\]\);/],
    ['src/pages/Series.tsx', /\}, \[sortedSeries,[^\]]*\]\);/],
]

describe('filtro de visibilidade das grades', () => {
    for (const [arquivo, reDeps] of paginas) {
        const fonte = readFileSync(join(__dirname, '..', arquivo), 'utf8')

        it(`${arquivo}: deps incluem hiddenItems, blockedCategoryIds e cachedRatings (e isKidsProfile)`, () => {
            const deps = fonte.match(reDeps)?.[0] ?? ''
            expect(deps).toContain('hiddenItems')
            expect(deps).toContain('blockedCategoryIds')
            expect(deps).toContain('cachedRatings')
            expect(deps).toContain('categoriesFailed')
            expect(deps).toContain('isKidsProfile')
        })

        it(`${arquivo}: o filter usa o filtro montado uma vez, não isItemVisible por item`, () => {
            expect(fonte).toContain('criarFiltroDeVisibilidade()')
            expect(fonte).not.toMatch(/\.filter\([^)]*=>\s*\{[\s\S]{0,900}if \(!isItemVisible\(/)
        })
    }
})
