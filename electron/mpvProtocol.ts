/**
 * EXPERIMENTAL — MPV playback engine PoC.
 *
 * Pure helpers for the mpv JSON IPC integration — no Electron, no sockets,
 * no child_process, no state. Everything here is unit-testable; the
 * side-effectful parts (spawn, named pipe client, ipcMain handlers) live
 * in mpvPlayer.ts.
 *
 * Protocol reference: https://mpv.io/manual/stable/#json-ipc
 */

import path from 'node:path'
import { PROVIDER_USER_AGENT } from './httpHeaders'

export const MPV_WINDOW_TITLE = 'NeoStream MPV'

/** Extensões de legenda que o mpv abre direto do disco, sem conversão nossa. */
export const EXTENSOES_DE_LEGENDA = ['srt', 'vtt', 'ass', 'ssa'] as const

/**
 * O caminho tem cara de legenda local? PURO (não toca no disco).
 *
 * O handler `mpv:add-subtitle` passou a aceitar um CAMINHO vindo do renderer
 * — é assim que o mpv desenha .ass com estilo e resolve o codepage sozinho,
 * sem conversão no meio. Em troca, o main confere o que recebe: só caminho
 * absoluto, local (nada de UNC `\\servidor\...`, que faria o mpv abrir uma
 * conexão de rede) e com extensão de legenda. A existência é checada à parte,
 * onde há acesso a disco.
 */
export function pareceLegendaNoDisco(caminho: unknown): boolean {
    if (typeof caminho !== 'string' || caminho.length === 0) return false
    if (caminho.startsWith('\\\\') || caminho.startsWith('//')) return false
    if (!/^([a-zA-Z]:[\\/]|\/)/.test(caminho)) return false
    return new RegExp(`\\.(${EXTENSOES_DE_LEGENDA.join('|')})$`, 'i').test(caminho)
}

/**
 * Extensões de mídia que o app escreve no disco do usuário.
 *
 * A gravação do DVR é `.ts` puro (ffmpeg -c copy -> mpegts) e o remux opcional
 * faz `.mp4`; o download offline guarda o container que o provedor serviu.
 */
export const EXTENSOES_DE_MIDIA_LOCAL = ['ts', 'mp4', 'mkv', 'avi', 'mov', 'm4v', 'webm', 'mpg', 'mpeg', 'm2ts'] as const

/**
 * `file:///C:/x/y.ts` (ou o caminho cru) -> caminho de mídia local. PURO.
 *
 * Irmã de `pareceLegendaNoDisco`, e pela mesma razão: o `mpv:play` passou a
 * aceitar arquivo do disco vindo do renderer, então o main confere a FORMA do
 * que recebe — absoluto, local (nada de UNC `\\servidor\...`, que faria o mpv
 * abrir uma conexão de rede) e com extensão de vídeo. Devolve `null` quando
 * não serve. Estar DENTRO das nossas pastas e existir no disco é conferido à
 * parte, onde há acesso a disco (midiaLocal.ts).
 *
 * O app monta o `file://` com `urlDeArquivoLocal` (src/utils), sem codificar,
 * então o que chega aqui é o caminho literal — nada de `decodeURIComponent`,
 * que estragaria um nome de arquivo com `%` de verdade. As duas funções são
 * inversas uma da outra; mexer numa sem a outra quebra
 * electron/mpvTocaArquivoDoDisco.test.ts.
 *
 * `file:////x` (quatro barras) continua recusado de propósito: no Windows é a
 * grafia de UNC. Era o app que montava quatro barras fora do Windows — o
 * conserto foi na montagem, não afrouxando a guarda.
 */
export function caminhoDeMidiaNoDisco(url: unknown): string | null {
    if (typeof url !== 'string' || url.length === 0) return null
    let caminho = url
    if (/^file:\/\//i.test(caminho)) {
        const semEsquema = caminho.slice('file://'.length)
        // `file://servidor/share/x.ts` é UNC: sem a terceira barra, o que vem
        // depois de `file://` é o NOME DA MÁQUINA.
        if (!semEsquema.startsWith('/')) return null
        // No Windows a terceira barra é só separador (`/C:/x`); no Linux e no
        // macOS ela É a raiz. Comê-la sempre — como faria um
        // `/^file:\/\/\/(.+)/` — transformaria `/home/rak/a.mp4` no caminho
        // relativo `home/rak/a.mp4` e mataria o recurso fora do Windows.
        caminho = /^\/[a-zA-Z]:/.test(semEsquema) ? semEsquema.slice(1) : semEsquema
    }
    if (caminho.startsWith('\\\\') || caminho.startsWith('//')) return null
    if (!/^([a-zA-Z]:[\\/]|\/)/.test(caminho)) return null
    const temExtensaoDeVideo = new RegExp(`\\.(${EXTENSOES_DE_MIDIA_LOCAL.join('|')})$`, 'i').test(caminho)
    return temExtensaoDeVideo ? caminho : null
}

// Matches the User-Agent the app already uses for provider requests
// (see ipcHandlers.ts / downloadHandlers.ts).
export const MPV_USER_AGENT = PROVIDER_USER_AGENT

/**
 * Properties we observe over the IPC pipe. The observe id is the array
 * index + 1 (mpv requires a non-zero id per observer).
 */
export const OBSERVED_PROPERTIES = ['time-pos', 'duration', 'pause', 'eof-reached', 'volume', 'fullscreen', 'track-list', 'aid', 'sid'] as const

/** Audio/subtitle track parsed from mpv's track-list (MP4s carry several). */
export interface MpvTrack {
    id: number
    type: 'audio' | 'sub'
    title: string | null
    lang: string | null
    isDefault: boolean
}

export interface MpvStatus {
    running: boolean
    timePos: number | null
    duration: number | null
    paused: boolean
    eofReached: boolean
    /** 0..100 (mpv allows >100 but we never set it above 100). */
    volume: number | null
    fullscreen: boolean
    /** Audio + subtitle tracks of the current file (empty until loaded). */
    tracks: MpvTrack[]
    /** Selected audio track id (null = none). */
    audioTrackId: number | null
    /** Selected subtitle track id (null = subtitles off). */
    subtitleTrackId: number | null
    /**
     * O main desistiu de conectar o pipe de IPC (esgotou as tentativas do
     * connectPipe). O mpv segue tocando, mas pausa, busca, volume, tela cheia
     * e faixas nao chegam nele — so o Parar (que mata o processo) funciona.
     * A tela usa isto para avisar e oferecer o player interno (D019).
     */
    ipcFailed: boolean
}

export function createInitialStatus(running = false): MpvStatus {
    return {
        running, timePos: null, duration: null, paused: false, eofReached: false,
        volume: null, fullscreen: false, tracks: [], audioTrackId: null, subtitleTrackId: null,
        ipcFailed: false,
    }
}

/** Parse mpv's raw track-list into the audio/sub tracks the UI offers. */
export function parseTrackList(data: unknown): MpvTrack[] {
    if (!Array.isArray(data)) return []
    const tracks: MpvTrack[] = []
    for (const raw of data) {
        if (!raw || typeof raw !== 'object') continue
        const t = raw as Record<string, unknown>
        if (t.type !== 'audio' && t.type !== 'sub') continue
        if (typeof t.id !== 'number') continue
        tracks.push({
            id: t.id,
            type: t.type,
            title: typeof t.title === 'string' ? t.title : null,
            lang: typeof t.lang === 'string' ? t.lang : null,
            isDefault: t.default === true,
        })
    }
    return tracks
}

/** mpv reports aid/sid as a number, or false when off — normalize to id|null. */
export function parseTrackSelection(data: unknown): number | null {
    return typeof data === 'number' ? data : null
}

/**
 * Height (px) of the in-app controls strip reserved at the bottom of the
 * window's client area. The mpv window covers everything above it, so the
 * React controls bar must use the same constant (MpvPlayerView.tsx).
 * Guarded by electron/geometriaDoMpv.test.ts.
 */
export const MPV_CONTROLS_HEIGHT = 96

/**
 * Top strip (px) left uncovered so the app's frameless-window title bar
 * (CustomTitleBar) stays visible and clickable during playback — it's the
 * only drag/minimize/maximize surface the window has. Must match the height
 * in CustomTitleBar.css, the backdrop top inset in MpvPlayerView.tsx and the
 * body/#root offsets in index.css — guarded by electron/geometriaDoMpv.test.ts.
 */
export const MPV_TITLEBAR_HEIGHT = 36

export interface MpvGeometry {
    x: number
    y: number
    width: number
    height: number
}

/**
 * Where the mpv window should sit, given the app window's content bounds
 * (screen coordinates of the client area): the full client area minus the
 * top strip for the app's title bar and the bottom strip for the in-app
 * controls bar.
 *
 * `escala` é o zoom do body (Escala da interface × Modo TV): as duas faixas são
 * desenhadas dentro dele, então crescem junto. Sem isso, a 125% a janela do mpv
 * cobria o alto dos controles, onde fica a barra de progresso.
 */
export function computeMpvGeometry(
    contentBounds: { x: number; y: number; width: number; height: number },
    escala = 1,
): MpvGeometry {
    const titlebarHeight = MPV_TITLEBAR_HEIGHT * escala
    const controlsHeight = MPV_CONTROLS_HEIGHT * escala
    return {
        x: Math.round(contentBounds.x),
        y: Math.round(contentBounds.y + titlebarHeight),
        width: Math.max(1, Math.round(contentBounds.width)),
        height: Math.max(1, Math.round(contentBounds.height - controlsHeight - titlebarHeight)),
    }
}

/**
 * Serialize geometry for mpv's --geometry option / `geometry` property
 * (X11 geometry spec: WxH+X+Y). Negative offsets serialize as `+-N`,
 * which the spec defines as a negative absolute position — needed for
 * monitors left of / above the primary display.
 */
export function formatMpvGeometry(geometry: MpvGeometry): string {
    return `${geometry.width}x${geometry.height}+${geometry.x}+${geometry.y}`
}

/**
 * Teto do caminho de um socket unix. O `sun_path` do macOS tem 104 bytes (o do
 * Linux, 108) CONTANDO o NUL do fim; passou disso, o `bind` do mpv falha e o
 * IPC não sobe. Folga de uns bytes pra não morar no limite.
 */
export const MAX_UNIX_SOCKET_PATH = 100

/**
 * Endereço do --input-ipc-server do mpv. PURO: a plataforma e a pasta
 * temporária entram como parâmetro (o main passa `process.platform` e
 * `app.getPath('temp')`).
 *
 * - Windows: named pipe `\\.\pipe\neostream-mpv-<pid>-<n>`.
 * - Fora do Windows: socket unix com caminho ABSOLUTO na pasta temporária.
 *   O nome de named pipe lá vira um arquivo RELATIVO ao cwd do mpv (o spawn
 *   não passa cwd) — no app do macOS aberto pelo Finder o cwd é `/`, onde o
 *   mpv não pode criar nada: o vídeo tocava e os controles ficavam mudos, sem
 *   aviso nenhum. Pasta temporária vazia, relativa ou comprida demais pro
 *   `sun_path` cai em `/tmp` (existe no mac e no Linux).
 *
 * `instance` separa lançamentos seguidos na mesma sessão do app.
 */
export function buildPipeName(
    pid: number,
    instance: number,
    platform: NodeJS.Platform,
    tempDir: string,
): string {
    const nome = `neostream-mpv-${pid}-${instance}`
    if (platform === 'win32') return `\\\\.\\pipe\\${nome}`
    const arquivo = `${nome}.sock`
    const naTemp = path.posix.isAbsolute(tempDir) ? path.posix.join(tempDir, arquivo) : ''
    if (naTemp && Buffer.byteLength(naTemp, 'utf8') <= MAX_UNIX_SOCKET_PATH) return naTemp
    return path.posix.join('/tmp', arquivo)
}

export interface MpvLaunchOptions {
    url: string
    title?: string
    startSeconds?: number
    /**
     * Decodificar o vídeo na placa de vídeo. Ligado (padrão, inclusive quando
     * ausente) passa `--hwdec=auto-safe`, que cai sozinho para software se a
     * placa não suporta o formato. Desligado não passa nada: o padrão do mpv
     * (`no`) e o `mpv.conf` da pessoa valem.
     */
    hwdec?: boolean
    /**
     * Pseudo-embedded mode: open mpv as a borderless always-on-top window at
     * exactly this screen geometry (the app window's client area minus the
     * controls strip). When omitted, mpv opens as a normal standalone window.
     */
    geometry?: MpvGeometry
}

/**
 * Command-line arguments for the spawned mpv.exe.
 *
 * Embedding approach (phase 2) — evaluated options:
 *   (a) --wid=<app HWND>: mpv becomes a child of the whole Electron window and
 *       paints over ALL the React UI; repositioning the child would need a
 *       native module (SetWindowPos) which we don't ship. Rejected.
 *   (c) --wid + transparent child BrowserWindow just for the controls:
 *       two windows to keep in sync plus --wid quirks. Rejected as too complex.
 *   (d) CHOSEN: mpv stays its own top-level window but borderless + ontop,
 *       positioned exactly over the app's client area minus a bottom controls
 *       strip (--geometry). The main process re-applies the `geometry`
 *       property whenever the app window moves/resizes, and mirrors
 *       minimize/hide via the `window-minimized` property — so it looks and
 *       behaves embedded without native code.
 */
export function buildMpvArgs(pipeName: string, options: MpvLaunchOptions): string[] {
    const args = [
        `--input-ipc-server=${pipeName}`,
        '--force-window=immediate',
        `--title=${MPV_WINDOW_TITLE}`,
        ...(options.geometry
            ? [
                '--no-border', // borderless: blends with the app window underneath
                '--ontop', // keep the video above the app even when our controls are clicked
                '--no-osc', // controls live in the React UI, not mpv's on-screen controller
                // Clicking-and-dragging the video area must NOT move the mpv
                // window — it is glued over the app and only the geometry
                // property may reposition it.
                '--window-dragging=no',
                `--geometry=${formatMpvGeometry(options.geometry)}`,
            ]
            : ['--autofit=70%']),
        '--no-terminal',
        `--user-agent=${MPV_USER_AGENT}`,
    ]

    if (options.hwdec !== false) {
        args.push('--hwdec=auto-safe')
    }

    if (options.title) {
        args.push(`--force-media-title=${options.title}`)
    }

    if (typeof options.startSeconds === 'number' && options.startSeconds > 0) {
        args.push(`--start=${Math.floor(options.startSeconds)}`)
    }

    // `--` stops option parsing so hostile/odd URLs can never be read as flags.
    args.push('--', options.url)
    return args
}

/**
 * Serialize one JSON IPC command line (newline-terminated, as mpv expects).
 * No request_id: the app only fires commands and reads state back through
 * observe_property events, never a command reply (D018).
 */
export function serializeIpcCommand(command: ReadonlyArray<string | number | boolean>): string {
    return JSON.stringify({ command }) + '\n'
}

/**
 * The observe_property commands sent right after the pipe connects.
 */
export function buildObserveCommandLines(): string[] {
    return OBSERVED_PROPERTIES.map((property, index) =>
        serializeIpcCommand(['observe_property', index + 1, property]))
}

/**
 * The only shape the app reads off the pipe: events. mpv also answers every
 * command with {"request_id":0,"error":"..."}; those replies are parsed and
 * deliberately ignored by applyIpcMessage (D018).
 */
export interface MpvIpcMessage {
    event?: string
    name?: string
    data?: unknown
}

/**
 * Parse one line received from the IPC pipe. Returns null for blank or
 * malformed lines (mpv occasionally logs noise when misconfigured).
 */
export function parseIpcLine(line: string): MpvIpcMessage | null {
    const trimmed = line.trim()
    if (!trimmed) return null
    try {
        const parsed = JSON.parse(trimmed)
        if (parsed && typeof parsed === 'object') {
            return parsed as MpvIpcMessage
        }
        return null
    } catch {
        return null
    }
}

/**
 * Fold one IPC message into the running status snapshot (pure reducer).
 */
export function applyIpcMessage(status: MpvStatus, message: MpvIpcMessage): MpvStatus {
    if (message.event === 'property-change') {
        switch (message.name) {
            case 'time-pos':
                return { ...status, timePos: typeof message.data === 'number' ? message.data : null }
            case 'duration':
                return { ...status, duration: typeof message.data === 'number' ? message.data : null }
            case 'pause':
                return { ...status, paused: message.data === true }
            case 'eof-reached':
                return { ...status, eofReached: message.data === true }
            case 'volume':
                return { ...status, volume: typeof message.data === 'number' ? message.data : null }
            case 'fullscreen':
                return { ...status, fullscreen: message.data === true }
            case 'track-list':
                return { ...status, tracks: parseTrackList(message.data) }
            case 'aid':
                return { ...status, audioTrackId: parseTrackSelection(message.data) }
            case 'sid':
                return { ...status, subtitleTrackId: parseTrackSelection(message.data) }
            default:
                return status
        }
    }

    if (message.event === 'end-file') {
        return { ...status, eofReached: true }
    }

    return status
}

/**
 * Split a pipe data chunk into complete lines, keeping the unterminated
 * remainder as the new buffer (pure line-framing helper).
 */
export function extractIpcLines(buffer: string, chunk: string): { lines: string[]; rest: string } {
    const combined = buffer + chunk
    const parts = combined.split('\n')
    const rest = parts.pop() ?? ''
    return { lines: parts.filter((line) => line.trim().length > 0), rest }
}

export interface MpvPathEnv {
    ProgramFiles?: string
    'ProgramFiles(x86)'?: string
    LOCALAPPDATA?: string
    USERPROFILE?: string
    ChocolateyInstall?: string
    HOME?: string
}

/**
 * Onde o mpv costuma morar no mac e no Linux. Precisa existir porque o app do
 * macOS aberto pelo Finder herda um PATH mínimo (`/usr/bin:/bin:/usr/sbin:/sbin`):
 * o `mpv` do Homebrew não aparece na sondagem do PATH, e quem seguiu a dica
 * "brew install mpv" da tela de Configurações ficava com "mpv não encontrado".
 */
export const UNIX_MPV_CANDIDATES = [
    '/opt/homebrew/bin/mpv', // Homebrew em Apple Silicon
    '/usr/local/bin/mpv', // Homebrew em Intel / instalação manual
    '/opt/local/bin/mpv', // MacPorts
    '/Applications/mpv.app/Contents/MacOS/mpv', // app baixado do mpv.io
    '/usr/bin/mpv', // apt / dnf / pacman
    '/snap/bin/mpv', // snap
] as const

/**
 * Locais conhecidos pra procurar o mpv quando ele não está configurado nem no
 * PATH. No Windows: instalação manual, shim do scoop e do chocolatey. Fora
 * dele: os de UNIX_MPV_CANDIDATES (+ o ~/Applications do usuário no mac).
 */
export function buildPathCandidates(env: MpvPathEnv, platform: NodeJS.Platform): string[] {
    if (platform !== 'win32') {
        const candidates: string[] = [...UNIX_MPV_CANDIDATES]
        if (platform === 'darwin' && env.HOME && path.posix.isAbsolute(env.HOME)) {
            candidates.push(path.posix.join(env.HOME, 'Applications/mpv.app/Contents/MacOS/mpv'))
        }
        return candidates
    }

    const candidates: string[] = []

    if (env.ProgramFiles) candidates.push(`${env.ProgramFiles}\\mpv\\mpv.exe`)
    if (env['ProgramFiles(x86)']) candidates.push(`${env['ProgramFiles(x86)']}\\mpv\\mpv.exe`)
    if (env.LOCALAPPDATA) candidates.push(`${env.LOCALAPPDATA}\\Programs\\mpv\\mpv.exe`)
    if (env.USERPROFILE) candidates.push(`${env.USERPROFILE}\\scoop\\shims\\mpv.exe`)
    if (env.ChocolateyInstall) candidates.push(`${env.ChocolateyInstall}\\bin\\mpv.exe`)
    candidates.push('C:\\ProgramData\\chocolatey\\bin\\mpv.exe')

    return candidates
}
