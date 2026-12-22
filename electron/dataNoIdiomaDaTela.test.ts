/**
 * Datas que aparecem na tela seguem o idioma escolhido (languageService),
 * nao um 'pt-BR' cravado: quem le em ingles via 04/03 sem saber o mes (#N125).
 * Guarda estrutural: le a fonte (src/ nao tem tipos do Node).
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const raiz = path.resolve(__dirname, '..')
const ARQUIVOS = [
    'src/services/epgTestService.ts',
    'src/pages/EpgGuide.tsx',
    'src/pages/downloads/RecordingsPanel.tsx',
]

describe('datas no idioma da tela', () => {
    for (const rel of ARQUIVOS) {
        it(`${rel} nao crava pt-BR em toLocale*String`, () => {
            const fonte = fs.readFileSync(path.join(raiz, rel), 'utf8')
            expect(/toLocale(Date|Time)?String\(\s*'pt-BR'/.test(fonte)).toBe(false)
            expect(fonte).toContain('languageService.getLocale()')
        })
    }
})
