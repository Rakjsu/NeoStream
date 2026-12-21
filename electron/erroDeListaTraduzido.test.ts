import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/** N045 — as três telas passam o erro por textoDoErroDeLista, nunca cru. */
const telas = ['src/pages/VOD.tsx', 'src/pages/Series.tsx', 'src/pages/liveTv/LiveTvError.tsx']

describe('erro das listas traduzido', () => {
    for (const arquivo of telas) {
        it(`${arquivo} usa textoDoErroDeLista`, () => {
            const fonte = readFileSync(arquivo, 'utf8')
            expect(fonte).toContain('textoDoErroDeLista(error, t)')
            expect(fonte).not.toMatch(/\{error === 'Not authenticated'/)
        })
    }
})
