import { describe, it, expect } from 'vitest'
import { categoriaLembradaExiste, chaveDaGrade, validarCategoria, validarOrdenacao } from './preferenciasDaGrade'

/** N143 — o que a grade lembra (ordenacao e categoria) e validado ao ler. */
describe('preferenciasDaGrade', () => {
    it('a chave separa tela, campo e perfil', () => {
        expect(chaveDaGrade('vod', 'sort', 'p1')).not.toBe(chaveDaGrade('series', 'sort', 'p1'))
        expect(chaveDaGrade('vod', 'sort', 'p1')).not.toBe(chaveDaGrade('vod', 'category', 'p1'))
        expect(chaveDaGrade('vod', 'sort', 'p1')).not.toBe(chaveDaGrade('vod', 'sort', 'p2'))
        expect(chaveDaGrade('vod', 'sort', undefined)).toBe(chaveDaGrade('vod', 'sort', null))
    })

    it('ordenacao: so as que existem', () => {
        expect(validarOrdenacao('name')).toBe('name')
        expect(validarOrdenacao('mywatch')).toBe('mywatch')
        expect(validarOrdenacao('banana')).toBeUndefined()
        expect(validarOrdenacao(3)).toBeUndefined()
        expect(validarOrdenacao(null)).toBeUndefined()
    })

    it('categoria: aceita virtual e id simples, recusa lixo', () => {
        expect(validarCategoria('', false)).toBe('')
        expect(validarCategoria('FAVORITES', false)).toBe('FAVORITES')
        expect(validarCategoria('123', false)).toBe('123')
        expect(validarCategoria('<script>', false)).toBeUndefined()
        expect(validarCategoria('x'.repeat(100), false)).toBeUndefined()
        expect(validarCategoria(12, false)).toBeUndefined()
    })

    it('perfil infantil nao reabre numa categoria real (so nas virtuais)', () => {
        expect(validarCategoria('123', true)).toBeUndefined()
        expect(validarCategoria('CONTINUE_WATCHING', true)).toBe('CONTINUE_WATCHING')
        expect(validarCategoria('', true)).toBe('')
    })

    it('categoria lembrada que sumiu do catalogo (outra lista) e detectada', () => {
        const itens = [{ category_id: '10' }, { category_id: ['20', '30'] }]
        expect(categoriaLembradaExiste('10', itens)).toBe(true)
        expect(categoriaLembradaExiste('30', itens)).toBe(true)
        expect(categoriaLembradaExiste('99', itens)).toBe(false)
        expect(categoriaLembradaExiste('FAVORITES', itens)).toBe(true)
        expect(categoriaLembradaExiste('99', [])).toBe(true)
    })
})
