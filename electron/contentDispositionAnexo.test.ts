import { describe, it, expect } from 'vitest'
import { contentDispositionAnexo } from './enviarArquivo'

describe('contentDispositionAnexo', () => {
    it('nome simples vira filename e filename* iguais', () => {
        expect(contentDispositionAnexo('jogo.ts')).toBe(`attachment; filename="jogo.ts"; filename*=UTF-8''jogo.ts`)
    })

    it('espaco e acento nao ficam percent-encoded dentro das aspas', () => {
        const h = contentDispositionAnexo('Jogo Final ação.ts')
        expect(h).toContain('filename="Jogo Final a__o.ts"')
        expect(h).toContain("filename*=UTF-8''Jogo%20Final%20a%C3%A7%C3%A3o.ts")
    })

    it('aspas, barra e ponto e virgula nao escapam do cabecalho', () => {
        const h = contentDispositionAnexo('a";b\\c%.ts')
        expect(h.startsWith('attachment; filename="a__b_c_.ts"')).toBe(true)
    })
})
