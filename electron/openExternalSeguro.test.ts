import { describe, it, expect, vi } from 'vitest'
import { abrirLinkExterno } from './openExternalSeguro'

describe('abrirLinkExterno', () => {
    it('abre https e responde sucesso', async () => {
        const abrir = vi.fn().mockResolvedValue(undefined)
        expect(await abrirLinkExterno('https://exemplo.com/a?b=1', abrir)).toEqual({ success: true })
        expect(abrir).toHaveBeenCalledWith('https://exemplo.com/a?b=1')
    })
    it('recusa outros protocolos e lixo sem abrir nada', async () => {
        const abrir = vi.fn()
        for (const u of ['http://x.com', 'file:///c:/a', 'javascript:alert(1)', 'nao e url', undefined, 'https://']) {
            expect((await abrirLinkExterno(u, abrir)).success).toBe(false)
        }
        expect(abrir).not.toHaveBeenCalled()
    })
    it('devolve success:false quando o sistema falha ao abrir', async () => {
        const r = await abrirLinkExterno('https://exemplo.com', () => Promise.reject(new Error('sem navegador')))
        expect(r).toEqual({ success: false, error: 'sem navegador' })
    })
})
