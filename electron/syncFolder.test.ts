/**
 * Pasta de sync: o watcher que morre no erro volta no próximo ciclo (#N071) e
 * o leitor/watcher ignoram o `.tmp` da gravação atômica (#N070).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'

const h = vi.hoisted(() => ({
    handlers: new Map<string, (...a: unknown[]) => unknown>(),
}))

vi.mock('electron', () => ({
    app: { getPath: () => '.' },
    dialog: {},
    BrowserWindow: {},
    ipcMain: { handle: (c: string, fn: (...a: unknown[]) => unknown) => h.handlers.set(c, fn) },
}))
vi.mock('electron-store', () => ({
    default: class {
        get() { return { enabled: true, dirPath: 'C:/pasta-sync', machineId: 'eu-1234', lastSyncAt: 0 } }
        set() { /* nada */ }
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { setupSyncFolder, machineIdFromFileName } from './syncFolder'

class FakeWatcher extends EventEmitter {
    closed = false
    close() { this.closed = true }
}

describe('syncFolder', () => {
    let watchers: FakeWatcher[]

    beforeEach(() => {
        vi.useFakeTimers()
        h.handlers.clear()
        watchers = []
        vi.spyOn(fs, 'watch').mockImplementation((() => {
            const w = new FakeWatcher()
            watchers.push(w)
            return w
        }) as unknown as typeof fs.watch)
        vi.spyOn(fs.promises, 'readdir').mockResolvedValue([] as never)
        setupSyncFolder(() => ({ isDestroyed: () => false, webContents: { send: vi.fn() } }) as never)
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    it('watcher que deu erro é armado de novo no próximo ciclo (#N071)', async () => {
        await vi.advanceTimersByTimeAsync(21_000) // boot: 1º ciclo + watcher
        expect(watchers).toHaveLength(1)

        watchers[0].emit('error', new Error('pasta de rede caiu'))
        expect(watchers[0].closed).toBe(true)

        await (h.handlers.get('sync:run-now') as () => unknown)()
        expect(watchers).toHaveLength(2)

        // com o watcher vivo, os ciclos seguintes não criam outro
        await (h.handlers.get('sync:run-now') as () => unknown)()
        expect(watchers).toHaveLength(2)
    })

    it('.tmp da gravação atômica não conta como arquivo de máquina (#N070)', () => {
        expect(machineIdFromFileName('neostream-sync-outra-ab12.json')).toBe('outra-ab12')
        expect(machineIdFromFileName('neostream-sync-outra-ab12.json.tmp')).toBeNull()
    })
})
