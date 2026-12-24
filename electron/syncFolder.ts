/**
 * Multi-machine sync over a user-chosen synced folder (Dropbox/Drive/etc).
 *
 * Each machine owns one file, `neostream-sync-<machineId>.json`, holding the
 * same payload as the backup export. A cycle is: main reads the OTHER
 * machines' files and hands them to the renderer ('sync:apply-remote') → the
 * renderer merges them into localStorage (src/services/syncMerge.ts), then
 * collects a fresh payload and invokes 'sync:save' → main rewrites our file.
 * Cycles run shortly after boot and every 30 minutes while enabled.
 */

import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import Store from 'electron-store'
import log from './logger'
import { getErrorMessage } from './errorMessage'
import { writeFileAtomic } from './atomicWrite'

interface SyncFolderConfig {
    enabled: boolean
    dirPath: string
    machineId: string
    lastSyncAt: number
    /** Senha de sincronização (opcional). Fica só nesta máquina: nunca vai ao arquivo nem volta inteira à tela. */
    syncPassword?: string
}

/** O que a tela recebe: nunca a senha, só se existe. */
function publicConfig(config: SyncFolderConfig) {
    const { syncPassword, ...rest } = config
    return { ...rest, hasPassword: !!syncPassword }
}

/** Mesmo mínimo exigido na tela (src/services/syncCipher.ts). */
const PASSWORD_MIN_LENGTH = 6
const ENCRYPTED_RE = /^NEOENC[23]:/

export interface RemoteSyncFile {
    machineId: string
    json: string
}

const store = new Store<{ syncFolder: SyncFolderConfig }>({ name: 'sync-folder' })

const FILE_PREFIX = 'neostream-sync-'
const CYCLE_EVERY_MS = 30 * 60 * 1000
const BOOT_DELAY_MS = 20 * 1000

function newMachineId(): string {
    const host = os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'maquina'
    const suffix = Math.random().toString(36).slice(2, 6)
    return `${host}-${suffix}`
}

function getConfig(): SyncFolderConfig {
    const saved = store.get('syncFolder') as Partial<SyncFolderConfig> | undefined
    const config: SyncFolderConfig = {
        enabled: false,
        dirPath: '',
        machineId: '',
        lastSyncAt: 0,
        ...saved,
    }
    if (!config.machineId) {
        config.machineId = newMachineId()
        store.set('syncFolder', config)
    }
    return config
}

function setConfig(partial: Partial<SyncFolderConfig>): SyncFolderConfig {
    const next = { ...getConfig(), ...partial }
    store.set('syncFolder', next)
    return next
}

/** Parse `neostream-sync-<machineId>.json` → machineId, or null. */
export function machineIdFromFileName(name: string): string | null {
    if (!name.startsWith(FILE_PREFIX) || !name.endsWith('.json')) return null
    const id = name.slice(FILE_PREFIX.length, -'.json'.length)
    return id ? id : null
}

async function readRemoteFiles(config: SyncFolderConfig): Promise<RemoteSyncFile[]> {
    const files: RemoteSyncFile[] = []
    const entries = await fsp.readdir(config.dirPath)
    for (const name of entries) {
        const machineId = machineIdFromFileName(name)
        if (!machineId || machineId === config.machineId) continue
        try {
            const json = await fsp.readFile(path.join(config.dirPath, name), 'utf-8')
            try {
                // Cifrado passa (a tela abre com a senha); JSON pela metade continua descartado.
                if (!ENCRYPTED_RE.test(json)) JSON.parse(json)
            } catch {
                log.warn('[Sync] JSON inválido (ainda sendo gravado?) em', name, '— ignorado neste ciclo')
                continue
            }
            files.push({ machineId, json })
        } catch (error) {
            log.warn('[Sync] read failed for', name, error)
        }
    }
    return files
}

export function setupSyncFolder(getWin: () => BrowserWindow | null) {
    // Laço de escrita: gravar dispara o watcher do outro computador, que grava o
    // dele... Só se regrava quando o CONTEÚDO em claro mudou (a cifra muda o
    // arquivo toda vez, a data de exportação também). `epoch` sobe a cada troca de
    // senha: um ciclo que começou com a senha antiga não pode gravar depois dela.
    let lastWrittenKey: string | null = null
    let epoch = 0

    const startCycle = () => {
        const config = getConfig()
        if (!config.enabled || !config.dirPath) return
        // O watcher morre no erro (pasta de rede desconectada, OneDrive reiniciou)
        // e nada o religava: cada ciclo confere e arma de novo se preciso.
        if (watcher === null) startWatcher()
        const win = getWin()
        if (!win || win.isDestroyed()) return
        // Época e senha são lidas JUNTAS, antes de qualquer await: trocar a senha no
        // meio do ciclo faz este ciclo (senha antiga) voltar como 'stale' em sync:save.
        const cicloEpoch = epoch
        const senha = config.syncPassword ?? null
        void readRemoteFiles(config)
            .then(files => {
                win.webContents.send('sync:apply-remote', { files, password: senha, epoch: cicloEpoch })
            })
            .catch(error => log.warn('[Sync] cycle read failed:', error))
    }

    // Near-realtime: watch the synced folder and run a cycle shortly after
    // another machine's file changes. Synced-folder clients (Dropbox, Drive,
    // OneDrive) write files in bursts, so changes are debounced; our own
    // file's events are filtered out to avoid write→watch→write loops.
    let watcher: fs.FSWatcher | null = null
    let watchDebounce: NodeJS.Timeout | null = null
    const WATCH_DEBOUNCE_MS = 5000

    const stopWatcher = () => {
        if (watchDebounce) {
            clearTimeout(watchDebounce)
            watchDebounce = null
        }
        watcher?.close()
        watcher = null
    }

    const startWatcher = () => {
        stopWatcher()
        const config = getConfig()
        if (!config.enabled || !config.dirPath) return
        try {
            watcher = fs.watch(config.dirPath, (_event, fileName) => {
                const machineId = fileName ? machineIdFromFileName(String(fileName)) : null
                if (!machineId || machineId === config.machineId) return
                if (watchDebounce) clearTimeout(watchDebounce)
                watchDebounce = setTimeout(() => {
                    watchDebounce = null
                    log.info('[Sync] mudança detectada na pasta (', machineId, ') — sincronizando')
                    startCycle()
                }, WATCH_DEBOUNCE_MS)
            })
            watcher.on('error', error => {
                log.warn('[Sync] watcher error (desligado até o próximo ciclo):', error)
                stopWatcher()
            })
            log.info('[Sync] watching', config.dirPath)
        } catch (error) {
            log.warn('[Sync] fs.watch indisponível para a pasta:', error)
        }
    }

    ipcMain.handle('sync:config-get', () => ({ success: true, config: publicConfig(getConfig()) }))

    ipcMain.handle('sync:config-set', (_e, partial: { enabled?: boolean }) => {
        const next = setConfig({ enabled: partial?.enabled === true })
        if (next.enabled) {
            startCycle()
            startWatcher()
        } else {
            stopWatcher()
        }
        return { success: true, config: publicConfig(next) }
    })

    // Define, troca ou tira (password vazio/null) a senha. O arquivo desta máquina é regravado logo.
    ipcMain.handle('sync:password-set', (_e, { password }: { password?: string | null }) => {
        const nova = typeof password === 'string' ? password.trim() : ''
        if (nova && nova.length < PASSWORD_MIN_LENGTH) return { success: false, error: 'short' }
        const next = setConfig({ syncPassword: nova || undefined })
        epoch++
        lastWrittenKey = null
        startCycle()
        return { success: true, config: publicConfig(next) }
    })

    ipcMain.handle('sync:choose-dir', async () => {
        const result = await dialog.showOpenDialog({
            title: 'Pasta sincronizada entre máquinas',
            defaultPath: app.getPath('documents'),
            properties: ['openDirectory', 'createDirectory'],
        })
        if (result.canceled || result.filePaths.length === 0) {
            return { success: false, canceled: true }
        }
        const config = setConfig({ dirPath: result.filePaths[0] })
        lastWrittenKey = null
        startWatcher()
        return { success: true, config: publicConfig(config) }
    })

    ipcMain.handle('sync:run-now', () => {
        startCycle()
        return { success: true }
    })

    // Renderer hands back the merged payload; main writes our machine's file.
    // Sem `json` é só a pergunta "precisa gravar?" (antes de gastar a cifra): responde
    // { precisa: true } ou já conta o ciclo como feito ({ skipped: true }). Quem decide
    // de verdade continua sendo esta função, de novo, na hora de gravar.
    ipcMain.handle('sync:save', async (_e, { json, contentKey, epoch: ciclo }: { json?: string; contentKey?: string; epoch?: number }) => {
        try {
            const config = getConfig()
            if (!config.enabled || !config.dirPath) return { success: false, error: 'sync disabled' }
            if (ciclo !== undefined && ciclo !== epoch) return { success: false, error: 'stale' }
            // A chave carrega a época: trocar a senha muda a chave mesmo com o mesmo conteúdo em claro.
            const chave = contentKey ? `${epoch}|${contentKey}` : null
            await fsp.mkdir(config.dirPath, { recursive: true })
            const filePath = path.join(config.dirPath, `${FILE_PREFIX}${config.machineId}.json`)
            const existe = await fsp.access(filePath).then(() => true, () => false)
            if (existe && chave && chave === lastWrittenKey) {
                // Nada mudou desde a última gravação: o ciclo conta como feito, mas o arquivo fica quieto.
                const parado = setConfig({ lastSyncAt: Date.now() })
                return { success: true, skipped: true, path: filePath, config: publicConfig(parado) }
            }
            if (json === undefined) return { success: true, precisa: true }
            // Atômico: outra máquina pode ler a qualquer instante e não pode pegar JSON pela metade.
            await writeFileAtomic(filePath, json)
            lastWrittenKey = chave
            const next = setConfig({ lastSyncAt: Date.now() })
            log.info('[Sync] saved', filePath)
            return { success: true, path: filePath, config: publicConfig(next) }
        } catch (error) {
            log.error('[Sync] save failed:', error)
            return { success: false, error: getErrorMessage(error) }
        }
    })

    setTimeout(() => {
        startCycle()
        if (watcher === null) startWatcher()
    }, BOOT_DELAY_MS)
    setInterval(startCycle, CYCLE_EVERY_MS)

    log.info('[Sync] folder sync initialized')
}
