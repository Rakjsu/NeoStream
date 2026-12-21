import { describe, it, expect, vi, afterEach } from 'vitest'
import { textoDoErroDeLista } from './xtreamLoginError'

/**
 * N045 — Filmes / Séries / Ao vivo mostravam o erro cru ('getaddrinfo
 * ENOTFOUND ...') na tela. Agora vira frase do idioma.
 */
const t = (secao: string, chave: string) => `${secao}.${chave}`

afterEach(() => vi.restoreAllMocks())

describe('textoDoErroDeLista', () => {
    it('DNS cru vira a frase de conexão, não o texto do Node', () => {
        expect(textoDoErroDeLista('getaddrinfo ENOTFOUND servidor.exemplo', t)).toBe('login.connectionError')
    })
    it('recusa, timeout e auth têm frase própria', () => {
        expect(textoDoErroDeLista('connect ECONNREFUSED 1.2.3.4:80', t)).toBe('login.connectionError')
        expect(textoDoErroDeLista('Tempo esgotado ao conectar em: http://x', t)).toBe('login.timeoutError')
        expect(textoDoErroDeLista('HTTP 401: Unauthorized', t)).toBe('login.authError')
    })
    it('URL inválida tem frase própria', () => {
        expect(textoDoErroDeLista('Invalid URL', t)).toBe('login.invalidUrl')
    })
    it('guia de certificado passa cru (a instrução não pode se perder)', () => {
        const guia = 'Certificado inválido: instale o certificado do servidor'
        expect(textoDoErroDeLista(guia, t)).toBe(guia)
    })
    it('Not authenticated continua traduzido', () => {
        expect(textoDoErroDeLista('Not authenticated', t)).toBe('login.notAuthenticated')
    })
    it('texto desconhecido vai para o log e a tela mostra o genérico', () => {
        const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
        expect(textoDoErroDeLista('Failed to load movies', t)).toBe('login.connectionError')
        expect(aviso).toHaveBeenCalled()
    })
})
