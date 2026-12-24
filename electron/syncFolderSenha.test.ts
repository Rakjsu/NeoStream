/**
 * Sincronização: senha só no main, arquivo cifrado passa pelo leitor, e o
 * laço de escrita (A grava → watcher de B → B grava → ...) é cortado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const h = vi.hoisted(() => ({
    handlers: new Map<string, (...a: unknown[]) => unknown>(),
    saved: {} as Record<string, unknown>,
}))

vi.mock('electron', () => ({
    app: { getPath: () => '.' },
    dialog: {},
    BrowserWindow: {},
    ipcMain: { handle: (c: string, fn: (...a: unknown[]) => unknown) => h.handlers.set(c, fn) },
}))
vi.mock('electron-store', () => ({
    default: class {
        get(k: string) { return h.saved[k] }
        set(k: string, v: unknown) { h.saved[k] = v }
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { setupSyncFolder } from './syncFolder'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (canal: string, ...args: unknown[]) => (h.handlers.get(canal) as (...a: unknown[]) => Promise<any>)({}, ...args)

describe('syncFolder: senha e laço de escrita', () => {
    let dir: string
    let send: ReturnType<typeof vi.fn>

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-sync-senha-'))
        h.handlers.clear()
        h.saved.syncFolder = { enabled: true, dirPath: dir, machineId: 'eu-1234', lastSyncAt: 0 }
        send = vi.fn()
        vi.spyOn(fs, 'watch').mockImplementation((() => ({ on: vi.fn(), close: vi.fn() })) as never)
        setupSyncFolder(() => ({ isDestroyed: () => false, webContents: { send } }) as never)
    })
    afterEach(() => {
        vi.restoreAllMocks()
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 })
    })

    const meuArquivo = () => path.join(dir, 'neostream-sync-eu-1234.json')

    it('a tela só recebe "tem senha", nunca a senha', async () => {
        const r = await call('sync:password-set', { password: 'segredo-forte' })
        expect(r.success).toBe(true)
        expect(r.config.hasPassword).toBe(true)
        expect(JSON.stringify(r)).not.toContain('segredo-forte')
        expect(JSON.stringify(await call('sync:config-get'))).not.toContain('segredo-forte')
        expect((await call('sync:config-get')).config.hasPassword).toBe(true)
    })

    it('senha curta é recusada e nada muda', async () => {
        const r = await call('sync:password-set', { password: '123' })
        expect(r).toEqual({ success: false, error: 'short' })
        expect((await call('sync:config-get')).config.hasPassword).toBe(false)
    })

    it('trocar a senha dispara ciclo com a senha nova e tirar volta a ficar sem', async () => {
        await call('sync:password-set', { password: 'segredo-forte' })
        await vi.waitFor(() => expect(send).toHaveBeenCalled())
        expect(send.mock.calls.at(-1)![1]).toMatchObject({ password: 'segredo-forte' })
        await call('sync:password-set', { password: null })
        await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
        expect(send.mock.calls.at(-1)![1].password).toBeNull()
    })

    it('leitor deixa passar arquivo cifrado e ainda descarta JSON pela metade', async () => {
        fs.writeFileSync(path.join(dir, 'neostream-sync-b-1.json'), 'NEOENC3:600000:abcd')
        fs.writeFileSync(path.join(dir, 'neostream-sync-c-1.json'), '{"app":"neostr')
        fs.writeFileSync(path.join(dir, 'neostream-sync-d-1.json'), '{"app":"neostream","data":{}}')
        await call('sync:run-now')
        await vi.waitFor(() => expect(send).toHaveBeenCalled())
        const ids = (send.mock.calls[0][1].files as { machineId: string }[]).map(f => f.machineId).sort()
        expect(ids).toEqual(['b-1', 'd-1'])
    })

    it('mesmo conteúdo em claro: não regrava o arquivo (corta o laço) e atualiza lastSyncAt', async () => {
        const r1 = await call('sync:save', { json: 'A', contentKey: 'p:1', epoch: 0 })
        expect(r1.skipped).toBeUndefined()
        const mtime1 = fs.statSync(meuArquivo()).mtimeMs
        const r2 = await call('sync:save', { json: 'B-outro-sal', contentKey: 'p:1', epoch: 0 })
        expect(r2).toMatchObject({ success: true, skipped: true })
        expect(fs.readFileSync(meuArquivo(), 'utf-8')).toBe('A')
        expect(fs.statSync(meuArquivo()).mtimeMs).toBe(mtime1)
        expect(r2.config.lastSyncAt).toBeGreaterThan(0)
        const r3 = await call('sync:save', { json: 'C', contentKey: 'p:2', epoch: 0 })
        expect(r3.skipped).toBeUndefined()
        expect(fs.readFileSync(meuArquivo(), 'utf-8')).toBe('C')
    })

    it('arquivo sumiu da pasta: regrava mesmo com o conteúdo igual', async () => {
        await call('sync:save', { json: 'A', contentKey: 'p:1', epoch: 0 })
        fs.rmSync(meuArquivo())
        const r = await call('sync:save', { json: 'A', contentKey: 'p:1', epoch: 0 })
        expect(r.skipped).toBeUndefined()
        expect(fs.existsSync(meuArquivo())).toBe(true)
    })

    it('trocar a senha força regravar, e ciclo da senha antiga não grava depois dela', async () => {
        await call('sync:save', { json: 'A', contentKey: 'p:1', epoch: 0 })
        await call('sync:password-set', { password: 'segredo-forte' }) // epoch 1
        const velho = await call('sync:save', { json: 'velho', contentKey: 'p:1', epoch: 0 })
        expect(velho).toMatchObject({ success: false, error: 'stale' })
        expect(fs.readFileSync(meuArquivo(), 'utf-8')).toBe('A')
        const novo = await call('sync:save', { json: 'cifrado', contentKey: 'p:1', epoch: 1 })
        expect(novo.skipped).toBeUndefined()
        expect(fs.readFileSync(meuArquivo(), 'utf-8')).toBe('cifrado')
    })
})
