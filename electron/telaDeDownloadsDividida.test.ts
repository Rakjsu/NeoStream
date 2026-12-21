import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 🧩 A tela de Downloads não volta a ser um arquivo gigante.
 *
 * Ela chegou a 2261 linhas (página, estilos, painel de gravações, cartão da
 * fila e dois modais num arquivo só). Hoje a página fica em `Downloads.tsx` e
 * cada pedaço mora em `src/pages/downloads/`. Este guarda trava o teto da
 * página e a existência dos pedaços: se alguém colar o código de volta, o
 * teste avisa. Estrutural porque `src/` não tem os tipos do Node.
 */
const PAGINAS = path.join(__dirname, '..', 'src', 'pages')

function linhas(arquivo: string): number {
    return fs.readFileSync(arquivo, 'utf-8').split(/\r?\n/).length
}

describe('tela de Downloads dividida em pedaços', () => {
    it('a página fica abaixo de 900 linhas', () => {
        expect(linhas(path.join(PAGINAS, 'Downloads.tsx'))).toBeLessThan(900)
    })

    it.each([
        'RecordingsPanel.tsx',
        'QueueSettingsCard.tsx',
        'SeriesDetailModal.tsx',
        'MovieDetailModal.tsx',
        'downloadsStyles.ts',
        'tipos.ts',
    ])('o pedaço %s existe e a página o usa', (nome) => {
        expect(fs.existsSync(path.join(PAGINAS, 'downloads', nome))).toBe(true)
        const pagina = fs.readFileSync(path.join(PAGINAS, 'Downloads.tsx'), 'utf-8')
        expect(pagina.includes(`./downloads/${nome.replace(/\.tsx?$/, '')}`)).toBe(true)
    })
})
