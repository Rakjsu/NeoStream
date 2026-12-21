import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * "Mais recentes" em Filmes e Séries ORDENA pela data de entrada.
 *
 * As telas devolviam a lista crua quando o filtro era "Mais recentes" — ou
 * seja, a ordem em que o provedor mandou. Em vários painéis essa ordem é
 * alfabética, e o usuário via A-Z com o filtro marcado em "Mais recentes".
 * A regra (added do filme / last_modified da série, epoch ou data por
 * extenso) mora em `src/utils/catalogSort.ts`, com teste próprio; o que esta
 * guarda prende é a FIAÇÃO: a tela tem de passar a lista pelo comparador.
 */
const raiz = path.resolve(__dirname, '..')
const ler = (rel: string) => fs.readFileSync(path.join(raiz, rel), 'utf-8')

describe('Filmes, Séries e Ao vivo: "Mais recentes" ordena pela data de entrada', () => {
    for (const tela of ['src/pages/VOD.tsx', 'src/pages/Series.tsx', 'src/pages/LiveTV.tsx']) {
        it(tela, () => {
            const fonte = ler(tela)
            expect(fonte).not.toMatch(/sortBy === 'recent' \? (base|streams) :/)
            // nenhum atalho que devolva a lista crua quando for 'recent'
            expect(fonte).not.toMatch(/sortBy\s*===\s*'recent'/)
            expect(fonte).toMatch(/\[\.\.\.(base|streams)\]\.sort\(\(a, b\) => compareCatalogItems\(sortBy, a, b\)\)/)
        })
    }
})
