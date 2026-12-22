// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { languageService } from '../../services/languageService'
import pt from '../../locales/ui/pt.json'

/**
 * N085 — o login do Trakt (codigo no site) ficava perguntando "ja autorizou?"
 * pra sempre depois de sair das Configuracoes, porque o timer nao era limpo.
 * Aqui o app monta a secao de verdade, inicia o login e confere que a consulta
 * para ao sair da tela e ao apertar Cancelar.
 */

const consultas = vi.fn(async (): Promise<'pending' | 'ok'> => 'pending')
const iniciar = vi.fn(async () => ({
    deviceCode: 'dev', userCode: 'ABC123', verificationUrl: 'https://exemplo.invalid/ativar',
    intervalSec: 0.01, expiresIn: 600,
}))

vi.mock('../../services/traktService', () => ({
    disconnectTrakt: vi.fn(),
    fetchTraktProfile: vi.fn(async () => ''),
    getTraktCreds: () => ({ clientId: 'id', clientSecret: 'segredo' }),
    isTraktConnected: () => false,
    pollDeviceToken: () => consultas(),
    setTraktCreds: vi.fn(),
    startDeviceAuth: () => iniciar(),
}))
vi.mock('../../services/traktBackfillService', () => ({ runTraktBackfill: vi.fn(async () => null) }))

import { runTraktBackfill } from '../../services/traktBackfillService'
import { ApiKeysSection } from './ApiKeysSection'

let root: Root | null = null
let container: HTMLDivElement | null = null

beforeAll(async () => {
    ; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    languageService.setLanguage('pt')
    await vi.waitFor(() => expect(languageService.t('apiKeys', 'traktCancel')).toBe(pt.apiKeys.traktCancel))
})

beforeEach(() => {
    consultas.mockClear()
    iniciar.mockClear()
    vi.mocked(runTraktBackfill).mockClear()
    ; (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke: vi.fn(async () => ({})), on: vi.fn(), off: vi.fn(), send: vi.fn() }
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
})

const espera = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)) })

async function montarEConectar() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(<ApiKeysSection />) })
    const conectar = Array.from(container.querySelectorAll('button')).find(b => b.textContent === pt.apiKeys.traktConnect)!
    await act(async () => { conectar.click() })
    await vi.waitFor(() => expect(consultas.mock.calls.length).toBeGreaterThan(1))
    return container
}

describe('N085 — login do Trakt', () => {
    it('para de consultar quando a tela e fechada', async () => {
        await montarEConectar()
        await act(async () => { root!.unmount() })
        root = null
        await espera(20)
        const depois = consultas.mock.calls.length
        await espera(120)
        expect(consultas.mock.calls.length).toBe(depois)
    })

    it('o botao Cancelar para a consulta e volta ao botao Conectar', async () => {
        const c = await montarEConectar()
        const cancelar = Array.from(c.querySelectorAll('button')).find(b => b.textContent === pt.apiKeys.traktCancel)!
        expect(cancelar).toBeTruthy()
        await act(async () => { cancelar.click() })
        await espera(20)
        const depois = consultas.mock.calls.length
        await espera(120)
        expect(consultas.mock.calls.length).toBe(depois)
        expect(Array.from(c.querySelectorAll('button')).some(b => b.textContent === pt.apiKeys.traktConnect)).toBe(true)
    })

    it('consulta ja em andamento que volta autorizada depois do Cancelar nao conecta nem manda historico', async () => {
        let liberar: (r: 'ok') => void = () => undefined
        consultas.mockImplementationOnce(() => new Promise<'pending' | 'ok'>(res => { liberar = res }))
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => { root!.render(<ApiKeysSection />) })
        const conectar = Array.from(container.querySelectorAll('button')).find(b => b.textContent === pt.apiKeys.traktConnect)!
        await act(async () => { conectar.click() })
        await vi.waitFor(() => expect(consultas.mock.calls.length).toBe(1))
        const cancelar = Array.from(container.querySelectorAll('button')).find(b => b.textContent === pt.apiKeys.traktCancel)!
        await act(async () => { cancelar.click() })
        await act(async () => { liberar('ok') })
        await espera(120)
        expect(consultas.mock.calls.length).toBe(1)
        expect(vi.mocked(runTraktBackfill)).not.toHaveBeenCalled()
    })
})
