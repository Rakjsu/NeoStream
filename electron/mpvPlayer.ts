/**
 * EXPERIMENTAL — MPV playback engine PoC.
 *
 * Spawns mpv.exe as its own window and controls it via mpv's JSON IPC over
 * a Windows named pipe (--input-ipc-server) — fora do Windows, um socket unix
 * na pasta temporária (ver buildPipeName). No libmpv embedding — that is
 * a possible hardening phase later (--wid). The pure/testable parts live in
 * mpvProtocol.ts; this module owns the process, the pipe and the ipcMain
 * surface exposed to the renderer.
 *
 * Channels:
 *   mpv:available      -> { path, configuredPath, downloadSupported } (o download automatico e so Windows)
 *   mpv:play           -> { success, reason? }   ({ url, title?, start?, hwdec?, escala? })
 *   mpv:pause / mpv:resume / mpv:stop -> { success }
 *   mpv:seek           -> { success }            ({ seconds })
 *   mpv:set-volume     -> { success }            ({ volume: 0..100 })
 *   mpv:set-fullscreen -> { success }            ({ fullscreen: boolean })
 *   mpv:status         -> MpvStatus snapshot (polled by the renderer)
 *   mpv:set-path       -> { path: string | null } (persists to electron-store)
 *   mpv:download-start -> MpvInstallResult (one-click install, see mpvDownloader.ts;
 *                         a 2nd call while one runs gets that same result)
 *   mpv:download-cancel-> { success: boolean }
 *   mpv:download-progress (main -> renderer) { percent, transferredMB, totalMB }
 *
 * Phase 2 pseudo-embedding: mpv is spawned borderless/ontop with --geometry
 * matching the caller window's client area minus the bottom controls strip
 * (see buildMpvArgs in mpvProtocol.ts for the design discussion). While a
 * session is active the main process listens to the app window's
 * move/resize/minimize/restore/show/hide events and mirrors them onto mpv
 * via the `geometry` and `window-minimized` properties.
 */

import { app, ipcMain, BrowserWindow, net as electronNet, screen, type WebContents } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import store from './store'
import log from './logger'
import { installMpv, type MpvInstallResult } from './mpvDownloader'
import { mpvDownloadSupported } from './mpvDownloaderProtocol'
import { getErrorMessage } from './errorMessage'
// A raiz das gravações vem de quem a criou, e a de downloads é a mesma linha
// que o storageManager já repete pra medir o disco — o par de pastas do app
// num lugar só.
import { recordingsDir } from './dvrHandlers'
import { midiaLocalAceita } from './midiaLocal'
import {
    applyIpcMessage,
    buildMpvArgs,
    buildObserveCommandLines,
    buildPathCandidates,
    buildPipeName,
    computeMpvGeometry,
    createInitialStatus,
    extractIpcLines,
    formatMpvGeometry,
    parseIpcLine,
    serializeIpcCommand,
    pareceLegendaNoDisco,
    type MpvStatus,
} from './mpvProtocol'

const PIPE_CONNECT_RETRY_MS = 300
const PIPE_CONNECT_MAX_ATTEMPTS = 30 // ~9s — mpv creates the pipe early in startup
const PATH_PROBE_TIMEOUT_MS = 3000

interface MpvSession {
    child: ChildProcess
    socket: net.Socket | null
    status: MpvStatus
    pipeName: string
    readBuffer: string
    stopRequested: boolean
    /** App window the mpv window follows (pseudo-embedding) — null when standalone. */
    followWindow: BrowserWindow | null
    /** Zoom da interface quando o vídeo abriu (não dá para mudar com ele aberto). */
    escala: number
    /** Removes the move/resize/minimize/... listeners from followWindow. */
    detachFollow: (() => void) | null
}

let session: MpvSession | null = null
let instanceCounter = 0
let resolvedPathCache: string | null | undefined // undefined = not probed yet

/** Prefixo dos temporarios de legenda: o nome e a varredura leem daqui. */
const PREFIXO_LEGENDA_TEMP = 'neostream-sub-'

/**
 * Os .vtt que `mpv:add-subtitle` grava no %TEMP% (o mpv so aceita legenda
 * externa por CAMINHO em disco). Ninguem mais no app conhece esses arquivos:
 * sem esta lista eles ficam no disco do usuario para sempre, um por clique em
 * "buscar legenda".
 */
const legendasTemporarias: string[] = []

/**
 * Apaga os .vtt criados para o mpv. So no fim da reproducao (ou na saida do
 * app): apagar logo depois do `sub-add` arriscaria sumir com o arquivo que o
 * mpv ainda rele num `sub-reload`.
 *
 * Sincrono de proposito — o 'will-quit' do Electron nao espera promessa
 * nenhuma terminar. O que FALHAR volta pra lista: no Windows o mpv ainda
 * segura o arquivo nos milissegundos entre o `quit` e a morte do processo, e
 * quem pega esse resto e a tentativa seguinte — o proximo teardown, a saida do
 * app, ou a varredura da proxima execucao.
 */
function apagarLegendasTemporarias(): void {
    for (const caminho of legendasTemporarias.splice(0)) {
        try {
            rmSync(caminho, { force: true })
        } catch {
            legendasTemporarias.push(caminho)
        }
    }
}

/**
 * Varre o %TEMP% atras de legendas de execucoes ANTERIORES: o app fechado com
 * o mpv ainda vivo (o `rmSync` acima perde a corrida contra o handle), um
 * crash, um kill — e tudo o que ja se acumulou ate hoje.
 *
 * Apagar TUDO o que casa com o prefixo e seguro porque `setupMpvHandlers` so
 * roda depois do lock de instancia unica: nenhum outro NeoStream pode estar
 * usando esses arquivos. Assincrona e solta porque o %TEMP% do usuario pode ter
 * milhares de entradas e isto e caminho de inicializacao.
 */
async function varrerLegendasDeExecucoesAnteriores(): Promise<void> {
    try {
        const fs = await import('node:fs/promises')
        const pasta = app.getPath('temp')
        for (const nome of await fs.readdir(pasta)) {
            if (nome.startsWith(PREFIXO_LEGENDA_TEMP) && nome.endsWith('.vtt')) {
                await fs.rm(path.join(pasta, nome), { force: true }).catch(() => undefined)
            }
        }
    } catch {
        // %TEMP% ilegivel nao e motivo pra atrapalhar o setup do mpv.
    }
}

const getConfiguredPath = (): string | null => {
    const value = store.get('settings')?.mpvPath
    return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Probe `mpv` on PATH by spawning `mpv --version`. */
function probeMpvOnPath(): Promise<boolean> {
    return new Promise((resolve) => {
        let settled = false
        const done = (found: boolean) => {
            if (!settled) {
                settled = true
                resolve(found)
            }
        }
        try {
            const child = spawn('mpv', ['--version'], { windowsHide: true, stdio: 'ignore' })
            const timer = setTimeout(() => {
                try { child.kill() } catch { /* already gone */ }
                done(false)
            }, PATH_PROBE_TIMEOUT_MS)
            child.on('error', () => {
                clearTimeout(timer)
                done(false)
            })
            child.on('exit', (code) => {
                clearTimeout(timer)
                done(code === 0)
            })
        } catch {
            done(false)
        }
    })
}

/**
 * Resolve the mpv executable: configured path > PATH > well-known dirs.
 * Result is cached for the session; mpv:set-path invalidates it.
 */
export async function resolveMpvPath(forceRefresh = false): Promise<string | null> {
    if (!forceRefresh && resolvedPathCache !== undefined) {
        return resolvedPathCache
    }

    const configured = getConfiguredPath()
    if (configured && existsSync(configured)) {
        resolvedPathCache = configured
        return configured
    }

    if (await probeMpvOnPath()) {
        resolvedPathCache = 'mpv'
        return 'mpv'
    }

    for (const candidate of buildPathCandidates(process.env, process.platform)) {
        if (existsSync(candidate)) {
            resolvedPathCache = candidate
            return candidate
        }
    }

    resolvedPathCache = null
    return null
}

function sendIpcLine(line: string): boolean {
    if (!session?.socket || session.socket.destroyed) return false
    try {
        session.socket.write(line)
        return true
    } catch (error) {
        log.warn(`[MPV] pipe write failed: ${getErrorMessage(error)}`)
        return false
    }
}

function sendCommand(command: ReadonlyArray<string | number | boolean>): boolean {
    return sendIpcLine(serializeIpcCommand(command))
}

/**
 * Geometry for the mpv window in PHYSICAL pixels. Electron bounds are DIP;
 * mpv interprets --geometry as physical pixels, so on displays with scaling
 * (e.g. 125%) the raw DIP values land the window offset and undersized.
 * The controls strip is subtracted in DIP (it's a CSS height) before the
 * conversion; dipToScreenRect handles per-monitor scale factors.
 */
function embeddedGeometryFor(win: BrowserWindow, escala: number) {
    const dip = computeMpvGeometry(win.getContentBounds(), escala)
    if (process.platform !== 'win32') return dip
    return screen.dipToScreenRect(win, { x: dip.x, y: dip.y, width: dip.width, height: dip.height })
}

/**
 * Re-position the mpv window over the app window's client area (minus the
 * controls strip). No-op while minimized (geometry would be stale) or while
 * mpv is fullscreen (mpv owns the whole screen; geometry is re-applied when
 * fullscreen is left / the window is restored).
 */
function applyGeometryFromWindow(current: MpvSession) {
    const win = current.followWindow
    if (!win || win.isDestroyed() || win.isMinimized()) return
    if (current.status.fullscreen) return
    sendCommand(['set_property', 'geometry', formatMpvGeometry(embeddedGeometryFor(win, current.escala))])
}

/**
 * Glue the mpv window to the app window for the lifetime of the session:
 * move/resize follow, minimize/hide mirror (window-minimized), close stops
 * playback. Listener removal happens in teardownSession via detachFollow.
 */
/**
 * Tira o mpv da frente enquanto um diálogo nativo está aberto e devolve a
 * função que o traz de volta.
 *
 * O mpv é lançado com `--ontop` (mpvProtocol.ts) pra ficar acima do app
 * mesmo quando os controles são clicados. Um `showOpenDialog` — com ou sem
 * janela pai, porque no Windows uma janela dona não vence WS_EX_TOPMOST —
 * nasceria ATRÁS do vídeo: o botão trava e não há nada na tela pra cancelar.
 * Usa o mesmo `window-minimized` do espelho de minimizar/restaurar.
 */
export function esconderMpvParaDialogo(): () => void {
    const atual = session
    if (!atual) return () => { /* nada tocando no mpv */ }
    sendCommand(['set_property', 'window-minimized', true])
    return () => {
        if (session !== atual) return
        sendCommand(['set_property', 'window-minimized', false])
        applyGeometryFromWindow(atual)
    }
}

function attachWindowFollow(current: MpvSession, win: BrowserWindow) {
    const onMoveResize = () => {
        if (session === current) applyGeometryFromWindow(current)
    }
    const onMinimizeOrHide = () => {
        if (session === current) sendCommand(['set_property', 'window-minimized', true])
    }
    const onRestoreOrShow = () => {
        if (session !== current) return
        sendCommand(['set_property', 'window-minimized', false])
        applyGeometryFromWindow(current)
    }
    const onClosed = () => {
        if (session === current) stopMpv()
    }

    win.on('move', onMoveResize)
    win.on('resize', onMoveResize)
    win.on('minimize', onMinimizeOrHide)
    win.on('hide', onMinimizeOrHide)
    win.on('restore', onRestoreOrShow)
    win.on('show', onRestoreOrShow)
    win.on('closed', onClosed)

    current.followWindow = win
    current.detachFollow = () => {
        current.followWindow = null
        current.detachFollow = null
        if (win.isDestroyed()) return
        win.off('move', onMoveResize)
        win.off('resize', onMoveResize)
        win.off('minimize', onMinimizeOrHide)
        win.off('hide', onMinimizeOrHide)
        win.off('restore', onRestoreOrShow)
        win.off('show', onRestoreOrShow)
        win.off('closed', onClosed)
    }
}

function connectPipe(current: MpvSession) {
    let attempts = 0

    const tryConnect = () => {
        if (session !== current || current.stopRequested) return
        attempts += 1

        const socket = net.connect(current.pipeName)

        socket.on('connect', () => {
            if (session !== current) {
                socket.destroy()
                return
            }
            current.socket = socket
            log.info('[MPV] IPC pipe connected')
            for (const line of buildObserveCommandLines()) {
                sendIpcLine(line)
            }
            // The app window may have moved/resized while mpv was starting.
            applyGeometryFromWindow(current)
        })

        socket.on('data', (data) => {
            if (session !== current) return
            const { lines, rest } = extractIpcLines(current.readBuffer, data.toString('utf8'))
            current.readBuffer = rest
            for (const line of lines) {
                const message = parseIpcLine(line)
                if (message) {
                    current.status = applyIpcMessage(current.status, message)
                }
            }
        })

        socket.on('error', () => {
            socket.destroy()
            if (session !== current || current.stopRequested) return
            if (current.socket === socket) {
                // Established connection dropped — mark not running.
                current.socket = null
                current.status = { ...current.status, running: false }
                return
            }
            if (attempts < PIPE_CONNECT_MAX_ATTEMPTS) {
                setTimeout(tryConnect, PIPE_CONNECT_RETRY_MS)
            } else {
                // O mpv segue tocando, mas nenhum controle chega nele: leva a
                // informacao ate a tela, que avisa e oferece o player interno.
                current.status = { ...current.status, ipcFailed: true }
                log.warn('[MPV] could not connect IPC pipe — playback continues without status/control')
            }
        })

        socket.on('close', () => {
            if (session === current && current.socket === socket) {
                current.socket = null
            }
        })
    }

    tryConnect()
}

function teardownSession(killProcess: boolean) {
    const current = session
    if (!current) return
    session = null

    current.stopRequested = true
    current.detachFollow?.()
    if (current.socket) {
        try { current.socket.destroy() } catch { /* noop */ }
        current.socket = null
    }
    if (killProcess && current.child.exitCode === null && !current.child.killed) {
        try { current.child.kill() } catch { /* noop */ }
    }
    // A reproducao acabou: as legendas buscadas pra ela nao servem mais.
    apagarLegendasTemporarias()
}

export async function launchMpv(
    options: { url: string; title?: string; start?: number; hwdec?: boolean; escala?: number },
    followWindow?: BrowserWindow | null,
): Promise<{ success: boolean; reason?: string }> {
    const mpvPath = await resolveMpvPath()
    if (!mpvPath) {
        return { success: false, reason: 'not-found' }
    }

    // One mpv at a time: politely quit any previous instance.
    stopMpv()

    instanceCounter += 1
    const pipeName = buildPipeName(process.pid, instanceCounter, process.platform, app.getPath('temp'))
    const embedTarget = followWindow && !followWindow.isDestroyed() ? followWindow : null
    const escala = options.escala ?? 1
    const args = buildMpvArgs(pipeName, {
        url: options.url,
        title: options.title,
        startSeconds: options.start,
        hwdec: options.hwdec,
        geometry: embedTarget ? embeddedGeometryFor(embedTarget, escala) : undefined,
    })

    try {
        const child = spawn(mpvPath, args, { windowsHide: false, stdio: 'ignore' })

        const current: MpvSession = {
            child,
            socket: null,
            status: createInitialStatus(true),
            pipeName,
            readBuffer: '',
            stopRequested: false,
            followWindow: null,
            escala,
            detachFollow: null,
        }
        session = current
        if (embedTarget) {
            attachWindowFollow(current, embedTarget)
        }

        child.on('error', (error) => {
            log.error(`[MPV] spawn error: ${error.message}`)
            if (session === current) {
                current.status = { ...current.status, running: false }
                teardownSession(false)
            }
        })

        child.on('exit', (code) => {
            log.info(`[MPV] process exited (code ${code})`)
            // Fora do Windows o IPC é um arquivo de socket na pasta temporária:
            // se o mpv não o apagou ao sair (morto, crash), tira aqui.
            if (process.platform !== 'win32') {
                try { rmSync(pipeName, { force: true }) } catch { /* já não existe */ }
            }
            if (session === current) {
                current.status = { ...current.status, running: false }
                teardownSession(false)
            }
        })

        connectPipe(current)
        log.info(`[MPV] launched ${mpvPath} (pipe ${pipeName})`)
        return { success: true }
    } catch (error) {
        log.error(`[MPV] launch failed: ${getErrorMessage(error)}`)
        session = null
        return { success: false, reason: 'spawn-failed' }
    }
}

/** O processo do mpv está vivo? (o atualizador não pode reiniciar o app no meio do filme) */
export function isMpvRunning(): boolean {
    return session !== null && session.child.exitCode === null
}

export function stopMpv(): void {
    const current = session
    if (!current) return
    // Ask mpv to quit cleanly first; fall back to kill shortly after.
    const quitSent = sendCommand(['quit'])
    const child = current.child
    teardownSession(!quitSent)
    if (quitSent) {
        setTimeout(() => {
            if (child.exitCode === null && !child.killed) {
                try { child.kill() } catch { /* noop */ }
            }
        }, 1500)
    }
}

function getStatusSnapshot(): MpvStatus {
    if (!session) return createInitialStatus(false)
    const exited = session.child.exitCode !== null || session.child.killed
    return { ...session.status, running: session.status.running && !exited }
}

/**
 * Pastas de mídia que o app controla — e as ÚNICAS de onde o `mpv:play`
 * aceita um arquivo do disco.
 *
 * A de gravações é a função do DVR, não uma cópia. A de downloads espelha o
 * `getDownloadsPath` de downloadHandlers.ts (que lá também CRIA a pasta; aqui
 * só queremos a raiz pra comparar prefixo) — o mesmo par, montado do mesmo
 * jeito, que o storageManager.ts usa.
 */
function pastasDeMidiaLocal(): string[] {
    return [recordingsDir(), path.join(app.getPath('userData'), 'downloads')]
}

/**
 * Gravação do DVR / download offline que o mpv pode abrir — ou null.
 *
 * O mpv é o único player do app que decodifica o `.ts` puro do DVR: o player
 * interno é o Chromium e o hls.js só entra quando a fonte tem `.m3u8`
 * (useHls.ts). Enquanto este handler recusava tudo o que não fosse http(s), a
 * reprodução local caía no player interno e o arquivo nunca tocava — uma
 * capacidade desperdiçada, não uma regressão do MPV.
 *
 * As checagens (forma, confinamento nas nossas pastas, existência) moram em
 * `midiaLocal.ts`, que o corte A–B do DVR também usa.
 */
const midiaLocalDoMpv = (url: string): string | null => midiaLocalAceita(url, pastasDeMidiaLocal())

export function setupMpvHandlers() {
    void varrerLegendasDeExecucoesAnteriores()

    ipcMain.handle('mpv:available', async () => {
        const path = await resolveMpvPath(true)
        // `downloadSupported` viaja junto porque o renderer nao tem como saber
        // a plataforma: o preload nao expoe `process.platform` e nao havia
        // canal pra isso. Este handler ja e chamado na montagem da tela.
        return { path, configuredPath: getConfiguredPath(), downloadSupported: mpvDownloadSupported(process.platform) }
    })

    ipcMain.handle('mpv:play', async (event, payload: { url?: string; title?: string; start?: number; hwdec?: boolean; escala?: number }) => {
        const url = typeof payload?.url === 'string' ? payload.url : ''
        // http(s) segue direto; o resto só passa se for arquivo NOSSO no disco.
        const alvo = /^https?:\/\//i.test(url) ? url : midiaLocalDoMpv(url)
        if (!alvo) {
            if (url) log.warn('[MPV] mpv:play recusou a fonte (nem http(s) nem arquivo nosso no disco)')
            return { success: false, reason: 'invalid-url' }
        }
        log.info(`[MPV] mpv:play requested (${payload?.title ?? 'sem título'})`)
        return launchMpv({
            url: alvo,
            title: typeof payload?.title === 'string' ? payload.title : undefined,
            start: typeof payload?.start === 'number' ? payload.start : undefined,
            // Só boolean vale; ausente ou qualquer outra coisa = ligada (o padrão).
            hwdec: payload?.hwdec === false ? false : true,
            // Fora da faixa que a tela de Aparência e o Modo TV produzem = 1.
            escala: typeof payload?.escala === 'number' && payload.escala >= 0.5 && payload.escala <= 3 ? payload.escala : undefined,
        }, BrowserWindow.fromWebContents(event.sender))
    })

    ipcMain.handle('mpv:pause', () => ({ success: sendCommand(['set_property', 'pause', true]) }))
    ipcMain.handle('mpv:resume', () => ({ success: sendCommand(['set_property', 'pause', false]) }))

    ipcMain.handle('mpv:set-volume', (_event, payload: { volume?: number }) => {
        const volume = typeof payload?.volume === 'number' && isFinite(payload.volume) ? payload.volume : null
        if (volume === null) return { success: false }
        const clamped = Math.round(Math.min(100, Math.max(0, volume)))
        return { success: sendCommand(['set_property', 'volume', clamped]) }
    })

    ipcMain.handle('mpv:set-fullscreen', (_event, payload: { fullscreen?: boolean }) => {
        const fullscreen = payload?.fullscreen === true
        const success = sendCommand(['set_property', 'fullscreen', fullscreen])
        if (success && !fullscreen && session) {
            // Leaving fullscreen: glue the window back over the app right away
            // (the observed `fullscreen` property may lag one poll behind).
            const current = session
            current.status = { ...current.status, fullscreen: false }
            applyGeometryFromWindow(current)
        }
        return { success }
    })

    ipcMain.handle('mpv:seek', (_event, payload: { seconds?: number }) => {
        const seconds = typeof payload?.seconds === 'number' ? payload.seconds : null
        if (seconds === null) return { success: false }
        return { success: sendCommand(['seek', seconds, 'absolute']) }
    })

    ipcMain.handle('mpv:stop', () => {
        log.info('[MPV] mpv:stop requested by renderer')
        stopMpv()
        return { success: true }
    })

    ipcMain.handle('mpv:status', () => getStatusSnapshot())

    // Track switching — the reason MPV beats the web player for MP4s
    // (Chromium can't switch embedded MP4 audio tracks).
    ipcMain.handle('mpv:set-audio-track', (_event, payload: { id?: number }) => {
        if (typeof payload?.id !== 'number') return { success: false }
        return { success: sendCommand(['set_property', 'aid', payload.id]) }
    })

    ipcMain.handle('mpv:set-subtitle-track', (_event, payload: { id?: number | null }) => {
        // null turns subtitles off.
        const value = typeof payload?.id === 'number' ? payload.id : 'no'
        return { success: sendCommand(['set_property', 'sid', value]) }
    })

    // Aspect override: -1 = source aspect; "16:9" / "4:3" stretch to ratio.
    ipcMain.handle('mpv:set-aspect', (_event, payload: { aspect?: string | number }) => {
        const aspect = payload?.aspect
        if (aspect !== -1 && aspect !== '16:9' && aspect !== '4:3') return { success: false }
        return { success: sendCommand(['set_property', 'video-aspect-override', aspect]) }
    })

    // Subtitle sync: nudge mpv's sub-delay (seconds; positive = later).
    ipcMain.handle('mpv:sub-delay', (_event, payload: { delta?: number }) => {
        const delta = typeof payload?.delta === 'number' && isFinite(payload.delta) ? payload.delta : null
        if (delta === null) return { success: false }
        return { success: sendCommand(['add', 'sub-delay', delta]) }
    })

    // External subtitle: um CAMINHO do disco (o mpv abre .srt/.ass/.vtt
    // nativamente e ainda resolve o codepage sozinho) ou o TEXTO já em VTT
    // (busca do OpenSubtitles), que vai pra um temporário.
    ipcMain.handle('mpv:add-subtitle', async (_event, payload: { content?: string; title?: string; lang?: string; path?: string }) => {
        try {
            if (typeof payload?.path === 'string' && payload.path) {
                if (!pareceLegendaNoDisco(payload.path) || !existsSync(payload.path)) {
                    return { success: false, error: 'invalid subtitle path' }
                }
                const tituloDoArquivo = typeof payload.title === 'string' && payload.title ? payload.title : 'NeoStream'
                const idiomaDoArquivo = typeof payload.lang === 'string' && payload.lang ? payload.lang : 'und'
                const ok = sendCommand(['sub-add', payload.path, 'select', tituloDoArquivo, idiomaDoArquivo])
                log.info('[MPV] sub-add (disco)', payload.path, '->', ok)
                return { success: ok }
            }
            if (typeof payload?.content !== 'string' || payload.content.length === 0) {
                return { success: false, error: 'empty subtitle content' }
            }
            const fs = await import('node:fs/promises')
            const filePath = path.join(app.getPath('temp'), `${PREFIXO_LEGENDA_TEMP}${Date.now()}.vtt`)
            await fs.writeFile(filePath, payload.content, 'utf-8')
            legendasTemporarias.push(filePath)
            const title = typeof payload.title === 'string' && payload.title ? payload.title : 'NeoStream'
            const lang = typeof payload.lang === 'string' && payload.lang ? payload.lang : 'und'
            const success = sendCommand(['sub-add', filePath, 'select', title, lang])
            log.info('[MPV] sub-add', filePath, '->', success)
            return { success }
        } catch (error) {
            log.error('[MPV] sub-add failed:', error)
            return { success: false, error: String(error) }
        }
    })

    // EXPERIMENTAL — one-click MPV install. Single in-flight download.
    let downloadController: AbortController | null = null

    // So a janela principal pede o download, e recarregar mantem o mesmo
    // WebContents: quem pede de novo continua recebendo o progresso.
    const baixarMpv = async (sender: WebContents): Promise<MpvInstallResult> => {
        const controller = new AbortController()
        downloadController = controller
        try {
            const runInstall = () => installMpv({
                installDir: path.join(app.getPath('userData'), 'mpv'),
                // Chromium's network stack (system proxy/TLS) — Node's undici
                // fetch proved flaky on multi-adapter/VPN machines.
                fetchImpl: electronNet.fetch as typeof fetch,
                signal: controller.signal,
                onProgress: (progress) => {
                    if (!sender.isDestroyed()) {
                        sender.send('mpv:download-progress', progress)
                    }
                },
            })
            let result = await runInstall()
            // One automatic retry for transient mid-stream interruptions —
            // a 30MB GitHub asset stream occasionally drops on flaky links.
            if (!result.success && result.reason === 'network' && !controller.signal.aborted) {
                log.warn(`[MPV] auto-download network failure, retrying once: ${result.message ?? ''}`)
                await new Promise(resolve => setTimeout(resolve, 1500))
                result = await runInstall()
            }
            if (result.success && result.path) {
                // Same flow as mpv:set-path: persist + invalidate the resolver cache.
                store.set('settings', { ...store.get('settings'), mpvPath: result.path })
                await resolveMpvPath(true)
                log.info(`[MPV] auto-download installed ${result.path} (${result.version ?? 'unknown version'})`)
            } else if (!result.success) {
                log.warn(`[MPV] auto-download failed: ${result.reason} — ${result.message ?? 'no detail'}`)
            }
            return result
        } finally {
            if (downloadController === controller) {
                downloadController = null
            }
        }
    }

    // D014 — um 2o pedido com o download rodando (a tela recarregada no meio
    // dos ~31 MB, por exemplo) recebe o MESMO resultado. Antes ele levava
    // { reason:'in-progress' }, que a tela nao conhece e mostrava como "Falha
    // ao baixar o MPV. Verifique sua conexao." com o download indo bem.
    let downloadEmCurso: Promise<MpvInstallResult> | null = null

    ipcMain.handle('mpv:download-start', (event) => {
        // O `.finally` e sempre assincrono: libera a vaga DEPOIS da atribuicao,
        // mesmo que baixarMpv falhe antes do primeiro await.
        downloadEmCurso ??= baixarMpv(event.sender).finally(() => { downloadEmCurso = null })
        return downloadEmCurso
    })

    ipcMain.handle('mpv:download-cancel', () => {
        if (!downloadController) return { success: false }
        downloadController.abort()
        return { success: true }
    })

    ipcMain.handle('mpv:set-path', async (_event, payload: { path?: string }) => {
        const path = typeof payload?.path === 'string' ? payload.path.trim() : ''
        const settings = { ...store.get('settings') }
        if (path) {
            settings.mpvPath = path
        } else {
            delete settings.mpvPath
        }
        store.set('settings', settings)
        const resolved = await resolveMpvPath(true)
        return { path: resolved }
    })

    app.on('will-quit', () => {
        stopMpv()
        // De novo aqui: sem sessao viva o stopMpv sai antes do teardown, e a
        // legenda buscada com o mpv ja fechado ficaria no %TEMP%.
        apagarLegendasTemporarias()
    })
}
