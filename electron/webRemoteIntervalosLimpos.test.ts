/**
 * Polling do controle web: intervalos limpos no teardown e sem empilhar
 * consultas SOAP (N061).
 */
import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => ({
    app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0-test', isPackaged: false },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { on: () => undefined, handle: () => undefined },
}))
vi.mock('electron-store', () => ({
    default: class {
        get() { return undefined }
        set() { /* noop */ }
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('./dvrHandlers', () => ({ recordingsDir: () => os.tmpdir() }))
vi.mock('./transferHandlers', () => ({ transfersDir: () => os.tmpdir(), recordReceivedTransfer: vi.fn() }))
vi.mock('./playlistManager', () => ({
    exportPlaylistsForSetup: () => [],
    getActivePlaylistIdPublic: () => null,
}))
vi.mock('./castHandlers', () => ({
    isCastSessionActive: () => false,
    castRemoteControl: vi.fn(),
    getCastStatus: () => ({ active: false }),
}))
vi.mock('./dlnaHandlers', () => ({
    dlnaRemoteControl: vi.fn(),
    isDlnaSessionActive: () => false,
    getDlnaStatusSnapshot: () => null,
}))
vi.mock('./airplayHandlers', () => ({
    airplayRemoteControl: vi.fn(),
    isAirplaySessionActive: () => false,
    getAirplayStatusSnapshot: () => null,
}))

describe('intervalos do controle web', () => {
    it('teardownWebRemote limpa o polling de status e o heartbeat', async () => {
        vi.useFakeTimers()
        try {
            const mod = await import('./webRemoteServer')
            mod.setupWebRemote()
            expect(vi.getTimerCount()).toBeGreaterThanOrEqual(2)
            mod.teardownWebRemote()
            expect(vi.getTimerCount()).toBe(0)
        } finally {
            vi.useRealTimers()
        }
    })

    it('pula o tick enquanto a consulta anterior nao voltou (guarda estrutural)', () => {
        const fonte = fs.readFileSync(path.join(__dirname, 'webRemoteServer.ts'), 'utf8')
        expect(fonte).toContain('if (statusEmVoo) return')
        expect(fonte.match(/statusEmVoo = true/g)).toHaveLength(2)
        expect(fonte.match(/statusEmVoo = false/g)?.length).toBeGreaterThanOrEqual(3)
    })
})
