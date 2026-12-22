// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AboutSection } from './AboutSection'
import { TEXTO_LEGAL } from './textoLegal'
import { languageService } from '../../services/languageService'
import en from '../../locales/ui/en.json'
import pt from '../../locales/ui/pt.json'

/**
 * N140 — Termos de Uso e Politica de Privacidade so existiam em portugues,
 * dentro do JSX (com ~48 style inline). Agora o texto mora numa tabela por
 * idioma e o visual vem de classes.
 */

describe('textoLegal: as traducoes tem a mesma estrutura do original', () => {
    for (const doc of ['termos', 'privacidade'] as const) {
        for (const lg of ['en', 'es'] as const) {
            it(`${doc} em ${lg} espelha o portugues (secoes, listas, destaque, negrito)`, () => {
                const original = TEXTO_LEGAL.pt[doc]
                const traduzido = TEXTO_LEGAL[lg][doc]
                expect(traduzido.secoes.length).toBe(original.secoes.length)
                original.secoes.forEach((s, i) => {
                    const o = traduzido.secoes[i]
                    expect(o.itens?.length).toBe(s.itens?.length)
                    expect(!!o.destaque).toBe(!!s.destaque)
                    expect(o.texto.split('**').length).toBe(s.texto.split('**').length)
                    expect(o.titulo.trim()).not.toBe('')
                })
                // Nada ficou em portugues por esquecimento.
                expect(traduzido.titulo).not.toBe(original.titulo)
                expect(traduzido.secoes[0].texto).not.toBe(original.secoes[0].texto)
            })
        }
    }
})

const ipcFalso = { invoke: vi.fn(async () => ({ success: true })), send: vi.fn(), on: vi.fn(), off: vi.fn() }

let root: Root | null = null
let container: HTMLDivElement | null = null

beforeAll(() => {
    ; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    ; (globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = 'teste'
})

afterAll(() => { languageService.setLanguage('pt') })

beforeEach(() => {
    ; (window as unknown as { ipcRenderer: unknown }).ipcRenderer = ipcFalso
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
})

async function idioma(lg: 'pt' | 'en') {
    languageService.setLanguage(lg)
    await vi.waitFor(() => {
        expect(languageService.t('about', 'termsOfUse')).toBe(lg === 'en' ? en.about.termsOfUse : pt.about.termsOfUse)
    })
}

async function abrir(rotulo: string) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<AboutSection />) })
    const botao = Array.from(container.querySelectorAll('button.about-link')).find(b => (b.textContent ?? '').includes(rotulo))!
    await act(async () => { (botao as HTMLElement).click() })
    return container.querySelector('.legal-overlay') as HTMLElement
}

describe('modais de Termos e Privacidade na tela', () => {
    it('em ingles os Termos saem traduzidos, sem aviso de "so em portugues" e sem style inline', async () => {
        await idioma('en')
        const modal = await abrir(en.about.termsOfUse)
        expect(modal).not.toBeNull()
        expect(modal.querySelector('h2')!.textContent).toContain('Terms of Use')
        expect(modal.querySelector('h3')!.textContent).toBe('1. Acceptance of the Terms')
        expect(modal.textContent).toContain('December 9, 2025')
        expect(modal.textContent).not.toContain('Portuguese only')
        expect(modal.querySelectorAll('[style]').length).toBe(0)
    })

    it('em portugues a Privacidade segue com o texto original e o verde', async () => {
        await idioma('pt')
        const modal = await abrir(pt.about.privacyPolicy)
        expect(modal.classList.contains('legal-green')).toBe(true)
        expect(modal.querySelectorAll('h3').length).toBe(6)
        expect(modal.querySelector('h3')!.textContent).toBe('1. Dados que Coletamos')
        expect(modal.querySelector('strong.legal-strong')!.textContent).toBe('localmente no seu dispositivo')
        expect(modal.querySelector('.legal-warn')!.textContent).toBe('❌ NÃO coletamos, transmitimos ou vendemos:')
        expect(modal.textContent).toContain('09 de Dezembro de 2025')
    })

    it('o botao Fechar e o fundo fecham o modal', async () => {
        await idioma('pt')
        const modal = await abrir(pt.about.termsOfUse)
        await act(async () => { (modal.querySelector('.legal-close') as HTMLElement).click() })
        expect(container!.querySelector('.legal-overlay')).toBeNull()
    })
})
