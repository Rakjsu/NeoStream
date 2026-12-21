// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ProfileSelector } from './ProfileSelector'
import { profileService } from '../services/profileService'
import { languageService } from '../services/languageService'

/**
 * N048 — a tela "Quem está assistindo?" não tinha teste de comportamento.
 *
 * Achado ao escrever: na montagem, a lista vinha direto de getAllProfiles()
 * SEM tirar o perfil convidado. Se o app foi fechado no meio de uma sessão de
 * convidado, o perfil temporário continuava gravado e aparecia como um cartão
 * "Convidado" comum (e ainda gastava uma das 5 vagas do cartão "+").
 */

let root: Root | null = null
let container: HTMLDivElement | null = null

async function montar(onProfileSelected: () => void = () => undefined) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(<ProfileSelector onProfileSelected={onProfileSelected} />)
    })
    // a tela mostra esqueletos por 500 ms antes dos cartões
    await vi.waitFor(() => {
        expect(container!.querySelector('.profile-card-skeleton')).toBe(null)
    }, { timeout: 3000 })
}

function nomesNaTela(): string[] {
    return Array.from(container!.querySelectorAll('.profile-card')).map(c => (c.textContent ?? '').trim())
}

function cartao(nome: string): HTMLElement {
    const achado = Array.from(container!.querySelectorAll<HTMLElement>('.profile-card'))
        .find(c => (c.textContent ?? '').includes(nome))
    if (!achado) throw new Error(`cartão "${nome}" não está na tela`)
    return achado
}

async function clicar(el: Element) {
    await act(async () => { (el as HTMLElement).click() })
}

beforeAll(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    languageService.setLanguage('pt')
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
})

describe('ProfileSelector — comportamento', () => {
    it('o perfil convidado que sobrou gravado não vira cartão na montagem', async () => {
        await profileService.createProfile({ name: 'Ana', avatar: '🙂' })
        profileService.startGuestSession()
        expect(profileService.getAllProfiles().some(p => p.isGuest)).toBe(true)

        await montar()

        const nomes = nomesNaTela()
        expect(nomes.length).toBe(1)
        expect(nomes[0]).toContain('Ana')
        expect(nomes.some(n => n.includes('Convidado'))).toBe(false)
    })

    it('perfil sem PIN entra direto e vira o perfil ativo', async () => {
        const ana = await profileService.createProfile({ name: 'Ana', avatar: '🙂' })
        const onSelected = vi.fn()
        await montar(onSelected)

        await clicar(cartao('Ana'))

        expect(onSelected).toHaveBeenCalledTimes(1)
        expect(profileService.getActiveProfile()?.id).toBe(ana!.id)
        expect(container!.querySelector('.pin-modal')).toBe(null)
    })

    it('perfil com PIN pede o PIN: errado recusa, certo entra', async () => {
        const bia = await profileService.createProfile({ name: 'Bia', avatar: '🙂', pin: '1234' })
        await profileService.createProfile({ name: 'Ana', avatar: '🙂' })
        profileService.setActiveProfile((profileService.getAllProfiles().find(p => p.name === 'Ana'))!.id)
        const onSelected = vi.fn()
        await montar(onSelected)

        await clicar(cartao('Bia'))
        expect(container!.querySelector('.pin-modal')).not.toBe(null)
        expect(onSelected).not.toHaveBeenCalled()

        const campo = container!.querySelector<HTMLInputElement>('#pin-hidden-input')!
        const botao = container!.querySelector<HTMLButtonElement>('.btn-submit')!
        expect(botao.disabled).toBe(true)

        async function digitar(pin: string) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
            await act(async () => {
                setter.call(campo, pin)
                campo.dispatchEvent(new Event('input', { bubbles: true }))
            })
        }

        await digitar('9999')
        await clicar(botao)
        await vi.waitFor(() => {
            expect(container!.querySelector('.pin-error')).not.toBe(null)
        })
        expect(onSelected).not.toHaveBeenCalled()
        expect(profileService.getActiveProfile()?.name).toBe('Ana')

        await digitar('1234')
        await clicar(botao)
        await vi.waitFor(() => {
            expect(onSelected).toHaveBeenCalledTimes(1)
        })
        expect(profileService.getActiveProfile()?.id).toBe(bia!.id)
    })

    it('o botão de convidado abre a sessão de convidado', async () => {
        await profileService.createProfile({ name: 'Ana', avatar: '🙂' })
        const onSelected = vi.fn()
        await montar(onSelected)

        const botao = container!.querySelector<HTMLButtonElement>('.guest-btn')!
        await clicar(botao)

        expect(onSelected).toHaveBeenCalledTimes(1)
        expect(profileService.isGuestActive()).toBe(true)
    })
})
