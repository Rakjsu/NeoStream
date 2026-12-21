import { describe, it, expect } from 'vitest'
import { slugDeEpgCodificado } from './epgSlug'

describe('slugDeEpgCodificado', () => {
    it('mantem slugs normais e codifica espaco e acento', () => {
        expect(slugDeEpgCodificado('globo-sp')).toBe('globo-sp')
        expect(slugDeEpgCodificado('Canal Brasil')).toBe('Canal%20Brasil')
    })
    it('nao deixa o slug sair do caminho da URL', () => {
        expect(slugDeEpgCodificado('a/../b?x=1#y')).toBe('a%2F..%2Fb%3Fx%3D1%23y')
    })
    it('recusa nao-texto, vazio e gigante', () => {
        expect(slugDeEpgCodificado(undefined)).toBeNull()
        expect(slugDeEpgCodificado({})).toBeNull()
        expect(slugDeEpgCodificado('  ')).toBeNull()
        expect(slugDeEpgCodificado('a'.repeat(201))).toBeNull()
    })
})
