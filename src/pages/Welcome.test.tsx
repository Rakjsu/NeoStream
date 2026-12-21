// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Welcome } from './Welcome'
import { languageService } from '../services/languageService'
import { playlistService } from '../services/playlistService'

/**
 * N048 — a tela de primeiro uso (Welcome) não tinha teste de comportamento:
 * passo do idioma -> menu de conexão, e a falha/cancelamento da restauração
 * de backup (que não pode recarregar o app nem calar o erro).
 */

let root: Root | null = null
let container: HTMLDivElement | null = null

function mockIpc(carregarBackup: () => Promise<unknown>) {
    const invoke = vi.fn((canal: string) => {
        if (canal === 'backup:load-file') return carregarBackup()
        return Promise.resolve({ success: false })
    })
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn() }
    return invoke
}

async function montar() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(<MemoryRouter><Welcome /></MemoryRouter>)
    })
}

async function clicar(el: Element) {
    await act(async () => { (el as HTMLElement).click() })
}

const cartoes = () => container!.querySelectorAll('.welcome-card')

function cartaoComTexto(texto: string): HTMLElement {
    const c = Array.from(container!.querySelectorAll<HTMLElement>('.welcome-card'))
        .find(el => (el.textContent ?? '').includes(texto))
    if (!c) throw new Error(`cartão "${texto}" não está na tela`)
    return c
}

async function irParaOMenu() {
    await clicar(container!.querySelector('.welcome-continue')!)
    expect(cartoes().length).toBeGreaterThan(0)
}

beforeAll(async () => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    // injetado pelo Vite em build; o painel de configurações do Welcome lê
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
    languageService.setLanguage('en')
    await vi.waitFor(() => {
        expect(languageService.t('welcome', 'restoreBackup')).toBe('Restore backup')
    })
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    vi.restoreAllMocks()
    localStorage.clear()
})

describe('Welcome — primeiro uso', () => {
    it('abre no passo do idioma, sem cartões de conexão; Continuar leva ao menu e Voltar retorna', async () => {
        mockIpc(() => Promise.resolve({ success: false }))
        await montar()

        expect(container!.querySelectorAll('.welcome-lang-card').length).toBe(3)
        expect(cartoes().length).toBe(0)

        await irParaOMenu()
        expect(container!.querySelectorAll('.welcome-lang-card').length).toBe(0)

        await clicar(container!.querySelector('.welcome-back')!)
        expect(container!.querySelectorAll('.welcome-lang-card').length).toBe(3)
        expect(cartoes().length).toBe(0)
    })

    it('backup com arquivo inválido mostra o erro e NÃO recarrega o app', async () => {
        const reload = vi.spyOn(playlistService, 'reloadIntoDashboard').mockImplementation(() => undefined)
        mockIpc(() => Promise.resolve({ success: true, json: '{isto não é json' }))
        await montar()
        await irParaOMenu()

        await clicar(cartaoComTexto('Restore backup'))

        await vi.waitFor(() => {
            expect(container!.querySelector('.welcome-error')?.textContent).toContain('Could not restore the backup')
        })
        expect(reload).not.toHaveBeenCalled()
        // o botão volta a ficar utilizável (busy liberado no finally)
        expect((cartaoComTexto('Restore backup') as HTMLButtonElement).disabled).toBe(false)
    })

    it('falha do próprio IPC do backup também mostra o erro', async () => {
        const reload = vi.spyOn(playlistService, 'reloadIntoDashboard').mockImplementation(() => undefined)
        mockIpc(() => Promise.resolve({ success: false }))
        await montar()
        await irParaOMenu()

        await clicar(cartaoComTexto('Restore backup'))

        await vi.waitFor(() => {
            expect(container!.querySelector('.welcome-error')).not.toBe(null)
        })
        expect(reload).not.toHaveBeenCalled()
    })

    it('cancelar o diálogo do backup não mostra erro nem recarrega', async () => {
        const reload = vi.spyOn(playlistService, 'reloadIntoDashboard').mockImplementation(() => undefined)
        const invoke = mockIpc(() => Promise.resolve({ success: false, canceled: true }))
        await montar()
        await irParaOMenu()

        await clicar(cartaoComTexto('Restore backup'))

        await vi.waitFor(() => {
            expect(invoke).toHaveBeenCalledWith('backup:load-file')
        })
        expect(container!.querySelector('.welcome-error')).toBe(null)
        expect(reload).not.toHaveBeenCalled()
    })
})
