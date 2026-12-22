/* eslint-disable @typescript-eslint/no-explicit-any -- mocks de electron/electron-updater: os handlers tem assinaturas livres */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
    const listeners = new Map<string, (...args: any[]) => void>()
    const handlers = new Map<string, (...args: any[]) => any>()
    const updater: Record<string, any> = {
        autoDownload: true,
        autoInstallOnAppQuit: false,
        allowDowngrade: true,
        disableWebInstaller: false,
        currentVersion: { version: '4.51.0' },
        on: (evento: string, fn: (...args: any[]) => void) => { listeners.set(evento, fn) },
        checkForUpdates: vi.fn(),
        downloadUpdate: vi.fn(),
        quitAndInstall: vi.fn(),
    }
    return {
        listeners,
        handlers,
        updater,
        app: { isPackaged: true, getAppPath: vi.fn(() => 'C:\\app') },
        shell: { openExternal: vi.fn() },
        store: { data: {} as Record<string, unknown> },
        fsState: { yml: '' as string | null, existe: false },
        tocando: false,
    }
})

vi.mock('electron-updater', () => ({ autoUpdater: h.updater }))
vi.mock('electron', () => ({
    app: h.app,
    shell: h.shell,
    BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { isCurrentlyAudible: () => h.tocando } }] },
    ipcMain: { handle: (canal: string, fn: (...args: any[]) => any) => { h.handlers.set(canal, fn) } },
}))
vi.mock('node:fs', () => {
    const api = {
        readFileSync: () => {
            if (h.fsState.yml === null) throw new Error('ENOENT')
            return h.fsState.yml
        },
        existsSync: () => h.fsState.existe,
    }
    return { default: api, ...api }
})
vi.mock('./store', () => ({
    default: {
        get: (k: string) => h.store.data[k],
        set: (k: string, v: unknown) => { h.store.data[k] = v },
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
// Dependências que o autoUpdater pode consultar antes de instalar sozinho
// (reprodução, gravação, cast). Sem elas o import carrega electron-store real.
vi.mock('./trayMode', () => ({ hasMediaOpen: () => false }))
vi.mock('./dvrHandlers', () => ({ activeRecordingCount: () => 0 }))
vi.mock('./castHandlers', () => ({ isCastSessionActive: () => false }))
vi.mock('./pipHandlers', () => ({ hasDetachedPlaybackWindow: () => false }))
vi.mock('./mpvPlayer', () => ({ isMpvRunning: () => false }))

import { initializeAutoUpdater } from './autoUpdater'

const YML_OK = 'provider: github\nowner: Rakjsu\nrepo: NeoStream\n'
const SHA = `${'A'.repeat(86)}==`
const infoBoa = { version: '4.52.0', files: [{ url: 'NeoStream.exe', sha512: SHA }] }

const janela = { isDestroyed: () => false, webContents: { send: vi.fn() } }
const invoca = (canal: string, ...args: unknown[]) => h.handlers.get(canal)!({}, ...args)
const emite = (evento: string, ...args: unknown[]) => h.listeners.get(evento)!(...args)
const plataformaOriginal = Object.getOwnPropertyDescriptor(process, 'platform')!

function iniciar() {
    initializeAutoUpdater(janela as never)
}

beforeEach(() => {
    // Sem isso o path.join do feed lança e o yml sempre parece ausente.
    ;(process as unknown as { resourcesPath: string }).resourcesPath = 'C:\\app\\resources'
    vi.useFakeTimers()
    h.listeners.clear()
    h.handlers.clear()
    h.store.data = {}
    h.fsState.yml = YML_OK
    h.fsState.existe = false
    h.app.isPackaged = true
    Object.assign(h.updater, { autoDownload: true, autoInstallOnAppQuit: false, allowDowngrade: true, disableWebInstaller: false })
    h.updater.checkForUpdates.mockReset().mockResolvedValue(null)
    h.updater.downloadUpdate.mockReset().mockResolvedValue(undefined)
    h.updater.quitAndInstall.mockReset()
    h.shell.openExternal.mockReset()
    janela.webContents.send.mockReset()
})

afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(process, 'platform', plataformaOriginal)
})

describe('autoUpdater: flags de seguranca', () => {
    it('desliga download automatico, downgrade e web installer', () => {
        iniciar()
        expect(h.updater.autoDownload).toBe(false)
        expect(h.updater.allowDowngrade).toBe(false)
        expect(h.updater.disableWebInstaller).toBe(true)
    })
})

describe('autoUpdater: feed nao confiavel', () => {
    it('app-update.yml ausente: nao consulta, nao baixa e avisa o erro', async () => {
        h.fsState.yml = null
        iniciar()
        const r = await invoca('update:check-now')
        expect(r.updateAvailable).toBe(false)
        expect(r.error).toMatch(/não confiável/)
        expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
        expect((await invoca('update:download')).success).toBe(false)
        expect(h.updater.downloadUpdate).not.toHaveBeenCalled()
    })

    it('feed apontando para outro repo e recusado', async () => {
        h.fsState.yml = 'provider: github\nowner: Outro\nrepo: NeoStream\n'
        iniciar()
        const r = await invoca('update:check-now')
        expect(r.error).toMatch(/owner inesperado/)
        expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
    })

    it('a checagem agendada tambem e cancelada', async () => {
        h.fsState.yml = null
        iniciar()
        await vi.advanceTimersByTimeAsync(5000)
        expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
    })
})

describe('autoUpdater: integridade do artefato', () => {
    it('atualizacao sem sha512 e recusada e o download e barrado', async () => {
        iniciar()
        emite('update-available', { version: '4.52.0', files: [{ url: 'x.exe' }] })
        expect(janela.webContents.send).toHaveBeenCalledWith('update:error', expect.objectContaining({ message: expect.stringContaining('recusada') }))
        expect(janela.webContents.send).not.toHaveBeenCalledWith('update:available', expect.anything())
        const r = await invoca('update:download')
        expect(r.success).toBe(false)
        expect(h.updater.downloadUpdate).not.toHaveBeenCalled()
    })

    it('atualizacao com sha512 valido e anunciada e o download roda', async () => {
        iniciar()
        emite('update-available', infoBoa)
        expect(janela.webContents.send).toHaveBeenCalledWith('update:available', infoBoa)
        expect(await invoca('update:download')).toEqual({ success: true })
        expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    })

    it('versao marcada para pular nao e anunciada', () => {
        h.store.data.updateConfig = { skippedVersion: '4.52.0' }
        iniciar()
        emite('update-available', infoBoa)
        expect(janela.webContents.send).not.toHaveBeenCalledWith('update:available', expect.anything())
    })
})

describe('autoUpdater: instalacao', () => {
    it('recusa instalar sem download verificado nesta sessao', () => {
        iniciar()
        const r = invoca('update:install')
        expect(r.success).toBe(false)
        expect(h.updater.quitAndInstall).not.toHaveBeenCalled()
    })

    it('instala em silencio depois de update-downloaded', () => {
        iniciar()
        emite('update-downloaded', infoBoa)
        expect(invoca('update:install')).toEqual({ success: true })
        expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true)
    })

    it('autoInstall espera 5 s antes de instalar', async () => {
        h.store.data.updateConfig = { autoInstall: true }
        iniciar()
        emite('update-downloaded', infoBoa)
        expect(h.updater.quitAndInstall).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(4999)
        expect(h.updater.quitAndInstall).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true)
    })

    it('autoInstall nao reinicia com som tocando numa janela (mini player, painel de Canais)', async () => {
        h.store.data.updateConfig = { autoInstall: true }
        h.tocando = true
        try {
            iniciar()
            emite('update-downloaded', infoBoa)
            await vi.advanceTimersByTimeAsync(6000)
            expect(h.updater.quitAndInstall).not.toHaveBeenCalled()
            expect(janela.webContents.send).toHaveBeenCalledWith('update:install-deferred', infoBoa)
        } finally { h.tocando = false }
    })

    it('autoInstall fora do mac baixa sozinho ao anunciar a versao', () => {
        h.store.data.updateConfig = { autoInstall: true }
        iniciar()
        emite('update-available', infoBoa)
        expect(h.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    })
})

describe('autoUpdater: macOS sem assinatura (#443)', () => {
    beforeEach(() => {
        Object.defineProperty(process, 'platform', { value: 'darwin' })
        h.app.getAppPath.mockReturnValue('/Applications/NeoStream.app/Contents/Resources/app.asar')
        h.fsState.existe = false // sem _CodeSignature
    })

    it('informa que nao instala sozinho e devolve a pagina da release', async () => {
        iniciar()
        emite('update-available', infoBoa)
        expect(await invoca('update:auto-install-supported')).toEqual({
            supported: false,
            releaseUrl: 'https://github.com/Rakjsu/NeoStream/releases/tag/v4.52.0',
        })
    })

    it('download abre a pagina da release em vez de baixar', async () => {
        iniciar()
        emite('update-available', infoBoa)
        const r = await invoca('update:download')
        expect(r).toEqual({ success: true, manual: true, url: 'https://github.com/Rakjsu/NeoStream/releases/tag/v4.52.0' })
        expect(h.shell.openExternal).toHaveBeenCalledWith(r.url)
        expect(h.updater.downloadUpdate).not.toHaveBeenCalled()
    })

    it('autoInstall nao dispara download automatico', () => {
        h.store.data.updateConfig = { autoInstall: true }
        iniciar()
        emite('update-available', infoBoa)
        expect(h.updater.downloadUpdate).not.toHaveBeenCalled()
    })

    it('mac assinado baixa normalmente', async () => {
        h.fsState.existe = true
        iniciar()
        emite('update-available', infoBoa)
        expect(await invoca('update:auto-install-supported')).toMatchObject({ supported: true })
        expect(await invoca('update:download')).toEqual({ success: true })
        expect(h.shell.openExternal).not.toHaveBeenCalled()
    })
})

describe('autoUpdater: erros de rede nao derrubam', () => {
    it('check-now devolve o erro em vez de lancar', async () => {
        h.updater.checkForUpdates.mockRejectedValue(new Error('ENOTFOUND github.com'))
        iniciar()
        const r = await invoca('update:check-now')
        expect(r).toMatchObject({ updateAvailable: false, currentVersion: '4.51.0', error: 'ENOTFOUND github.com' })
    })

    it('download com falha devolve success:false', async () => {
        h.updater.downloadUpdate.mockRejectedValue(new Error('rede caiu'))
        iniciar()
        emite('update-available', infoBoa)
        expect(await invoca('update:download')).toEqual({ success: false, error: 'rede caiu' })
    })

    it('checagem agendada que rejeita e engolida', async () => {
        h.updater.checkForUpdates.mockRejectedValue(new Error('offline'))
        iniciar()
        await expect(vi.advanceTimersByTimeAsync(5000)).resolves.not.toThrow()
        expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1)
    })

    it('evento error repassa a mensagem para a tela', () => {
        iniciar()
        emite('error', new Error('boom'))
        expect(janela.webContents.send).toHaveBeenCalledWith('update:error', expect.objectContaining({ message: 'boom' }))
    })
})

describe('autoUpdater: check-now e config', () => {
    it('detecta versao nova e grava lastCheck', async () => {
        h.updater.checkForUpdates.mockResolvedValue({ updateInfo: infoBoa })
        iniciar()
        const r = await invoca('update:check-now')
        expect(r).toMatchObject({ updateAvailable: true, latestVersion: '4.52.0' })
        expect((h.store.data.updateConfig as { lastCheck: number }).lastCheck).toBeGreaterThan(0)
    })

    it('update-not-available avisa a tela e grava lastCheck', () => {
        iniciar()
        emite('update-not-available')
        expect(janela.webContents.send).toHaveBeenCalledWith('update:not-available')
        expect((h.store.data.updateConfig as { lastCheck: number }).lastCheck).toBeGreaterThan(0)
    })

    it('mesma versao nao e atualizacao', async () => {
        h.updater.checkForUpdates.mockResolvedValue({ updateInfo: { ...infoBoa, version: '4.51.0' } })
        iniciar()
        expect((await invoca('update:check-now')).updateAvailable).toBe(false)
    })

    it('skip-version e set-config persistem', async () => {
        iniciar()
        await invoca('update:skip-version', '4.52.0')
        await invoca('update:set-config', { checkFrequency: '1-week' })
        expect(await invoca('update:get-config')).toMatchObject({ skippedVersion: '4.52.0', checkFrequency: '1-week', autoInstall: false })
    })

    it('frequencia de 1 dia sem vencer nao agenda checagem', async () => {
        h.store.data.updateConfig = { checkFrequency: '1-day', lastCheck: Date.now() }
        iniciar()
        await vi.advanceTimersByTimeAsync(5000)
        expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
    })
})

describe('autoUpdater: update:set-config so grava o que reconhece', () => {
    it('ignora chaves estranhas e valores de tipo errado', () => {
        iniciar()
        invoca('update:set-config', { checkFrequency: 'toda-hora', autoInstall: 'sim', lastCheck: 5, lixo: 1, skippedVersion: 'x'.repeat(500) })
        expect(h.store.data.updateConfig).toMatchObject({ checkFrequency: 'on-open', autoInstall: false, lastCheck: 0 })
        expect(h.store.data.updateConfig).not.toHaveProperty('lixo')
        invoca('update:set-config', { checkFrequency: '1-week', autoInstall: true, lixo: 1 })
        expect(h.store.data.updateConfig).toMatchObject({ checkFrequency: '1-week', autoInstall: true })
        expect(h.store.data.updateConfig).not.toHaveProperty('lixo')
    })
})

describe('autoUpdater: janela por getter (macOS sem janela)', () => {
    it('janela destruida ou ausente nao quebra os avisos', () => {
        let atual: unknown = { isDestroyed: () => true, webContents: { send: vi.fn() } }
        initializeAutoUpdater((() => atual) as never)
        expect(() => emite('checking-for-update')).not.toThrow()
        expect((atual as { webContents: { send: ReturnType<typeof vi.fn> } }).webContents.send).not.toHaveBeenCalled()
        atual = null
        expect(() => emite('update-not-available')).not.toThrow()
    })
    it('usa a janela nova depois que a antiga some', () => {
        const nova = { isDestroyed: () => false, webContents: { send: vi.fn() } }
        let atual: unknown = null
        initializeAutoUpdater((() => atual) as never)
        atual = nova
        emite('checking-for-update')
        expect(nova.webContents.send).toHaveBeenCalledWith('update:checking')
    })
})
