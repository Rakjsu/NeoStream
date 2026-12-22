/**
 * Pure helpers for the live-TV recorder (DVR) — testable without Electron.
 */

/** Windows-safe filename from a channel name + timestamp. */
export function recordingFilename(channelName: string, when: Date): string {
    const illegal = /[<>:"/\\|?*]/g;
    const safe = (channelName || 'canal')
        .replace(illegal, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80) || 'canal';
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}h${pad(when.getMinutes())}`;
    return `${safe} - ${stamp}.ts`;
}

/**
 * A URL que vai pro `-i` do ffmpeg é http(s)? O ffmpeg abre qualquer coisa que
 * a URL disser (`file:`, `concat:`, `subfile:`...): uma URL vinda da lista ou do
 * renderer podia ler um arquivo local e gravar o conteúdo na pasta de gravações.
 */
export function isHttpStreamUrl(url: unknown): url is string {
    return typeof url === 'string' && /^https?:\/\//i.test(url.trim())
}

/**
 * Protocolos que uma entrada de REDE pode usar (HLS dentro de http/https).
 * Vai ANTES do `-i`: opção de entrada vale só pro `-i` que vem depois dela.
 * Sem `file`, o playlist não consegue mandar o ffmpeg ler arquivo do disco.
 */
export const FFMPEG_NETWORK_INPUT_ARGS: readonly string[] = ['-protocol_whitelist', 'http,https,tcp,tls,crypto,hls']

/** Tipos de transmissão que a gravação aceita (o clipe segue só com http/https). */
type TipoDeEntrada = 'http' | 'rtmp' | 'rtsp' | 'udp'

function tipoDeEntrada(url: unknown): TipoDeEntrada | null {
    if (typeof url !== 'string') return null
    const esquema = /^(https?|rtmps?|rtsps?|udp):\/\//i.exec(url.trim())?.[1].toLowerCase()
    if (!esquema) return null
    return esquema === 'udp' ? 'udp' : esquema.replace(/s$/, '') as TipoDeEntrada
}

/**
 * Dá para gravar esta URL? Além de http(s), os tipos que uma lista M3U traz:
 * rtmp, rtsp e udp. Nada que leia o disco (`file:`, `concat:`, `subfile:`...).
 */
export function isRecordableStreamUrl(url: unknown): url is string {
    return tipoDeEntrada(url) !== null
}

/** Timeout de leitura/escrita de rede do ffmpeg (µs). */
export const RECORDING_RW_TIMEOUT_US = 30_000_000
/** Sem avanço do relógio da gravação por tanto tempo = stream parado (ms). */
export const RECORDING_STALL_MS = 60_000
/** De quanto em quanto tempo o vigia confere o avanço (ms). */
export const RECORDING_STALL_CHECK_MS = 5_000

/** A gravação está parada? (o relógio dela não avança há `limitMs` ou mais) */
export function isRecordingStalled(lastAdvanceAt: number, now: number, limitMs: number = RECORDING_STALL_MS): boolean {
    return now - lastAdvanceAt >= limitMs
}

/**
 * Escolhe um arquivo livre: duas gravações do mesmo canal no mesmo minuto dão
 * o mesmo nome (o stamp só vai até o minuto) e o ffmpeg com `-y` sobrescreveria
 * a primeira. Acrescenta " (2)", " (3)"... antes da extensão.
 */
export function uniqueRecordingFile(file: string, taken: (candidate: string) => boolean): string {
    if (!taken(file)) return file
    const dot = file.lastIndexOf('.')
    const stem = dot > 0 ? file.slice(0, dot) : file
    const ext = dot > 0 ? file.slice(dot) : ''
    for (let n = 2; n <= 999; n++) {
        const candidate = `${stem} (${n})${ext}`
        if (!taken(candidate)) return candidate
    }
    return `${stem} (${Date.now()})${ext}`
}

/**
 * Opções de entrada por tipo de transmissão. Cada uma só existe no protocolo
 * dela: `-reconnect` numa entrada que não é http faz o ffmpeg sair na hora com
 * "Option reconnect not found", e no rtsp o prazo se chama `-timeout`. As listas
 * de protocolos dão a cada tipo só o que ele usa por baixo, sem acesso ao disco.
 */
function opcoesDeEntrada(url: string): string[] {
    // Conexão que fica aberta mas muda: sem isto o ffmpeg espera pra sempre.
    // Em microssegundos (30 s).
    const prazo = String(RECORDING_RW_TIMEOUT_US)
    switch (tipoDeEntrada(url)) {
        case 'rtmp':
            return ['-rw_timeout', prazo, '-protocol_whitelist', 'rtmp,rtmps,tcp,tls,crypto']
        case 'rtsp':
            return ['-timeout', prazo, '-protocol_whitelist', 'rtp,udp,tcp,tls,crypto']
        case 'udp':
            return ['-rw_timeout', prazo, '-protocol_whitelist', 'udp']
        default:
            return [
                '-reconnect', '1',
                '-reconnect_streamed', '1',
                '-reconnect_delay_max', '10',
                '-rw_timeout', prazo,
                ...FFMPEG_NETWORK_INPUT_ARGS,
            ]
    }
}

/**
 * ffmpeg args for recording a live stream: copy codecs (no transcode, cheap)
 * into an MPEG-TS file — TS is append-only, so a crash mid-recording still
 * leaves a playable file.
 */
export function buildRecordingArgs(streamUrl: string, outFile: string): string[] {
    return [
        '-hide_banner',
        '-loglevel', 'info',
        ...opcoesDeEntrada(streamUrl),
        '-i', streamUrl,
        '-c', 'copy',
        '-f', 'mpegts',
        '-y',
        outFile,
    ];
}

/**
 * ffmpeg args do corte A-B de um VOD por cópia de stream (sem re-encode).
 * `local` = `url` é o caminho de um arquivo nosso no disco (já validado): a
 * lista de protocolos de rede não se aplica a ele.
 */
export function buildClipArgs(url: string, start: number, end: number, outFile: string, local = false): string[] {
    return [
        '-ss', String(start),
        '-to', String(end),
        ...(local ? [] : FFMPEG_NETWORK_INPUT_ARGS),
        '-i', url,
        '-c', 'copy',
        '-movflags', '+faststart',
        '-y',
        outFile,
    ];
}

/** Parse "time=HH:MM:SS.cc" from an ffmpeg stderr chunk into seconds (or null). */
export function parseFfmpegTime(chunk: string): number | null {
    const m = chunk.match(/time=(\d+):(\d{2}):(\d{2})(?:\.(\d+))?/);
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** Format seconds as mm:ss or h:mm:ss for the REC badge. */
export function formatRecDuration(seconds: number): string {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/** ffmpeg args to remux a finished .ts recording into .mp4 (no re-encode). */
export function buildMp4RemuxArgs(inFile: string, outFile: string): string[] {
    return [
        '-hide_banner',
        '-loglevel', 'error',
        '-i', inFile,
        '-c', 'copy',
        '-movflags', '+faststart',
        '-y',
        outFile,
    ];
}

/** ffmpeg args for a single-frame thumbnail (~30s in, 320px wide). */
export function buildThumbnailArgs(inFile: string, outFile: string, atSeconds = 30): string[] {
    return [
        '-hide_banner',
        '-loglevel', 'error',
        '-ss', String(Math.max(0, atSeconds)),
        '-i', inFile,
        '-vframes', '1',
        '-vf', 'scale=320:-2',
        '-y',
        outFile,
    ];
}

/**
 * Nome final de arquivo de um rename de gravação (`''` = nome inválido).
 *
 * É a mesma faxina do `recordingFilename` — e é ela que faz o alvo cair em
 * cima do próprio arquivo: quem só abre o campo ✏️ e clica fora manda o nome
 * de volta igual, porque o campo confirma no `onBlur`.
 */
export function renameTargetName(rawName: string, currentFile: string): string {
    const safe = String(rawName || '')
        .replace(/[<>:"/\\|?*]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
    if (!safe) return '';
    const ext = currentFile.toLowerCase().endsWith('.mp4') ? '.mp4' : '.ts';
    return safe.toLowerCase().endsWith(ext) ? safe : `${safe}${ext}`;
}

/**
 * Os dois caminhos são o MESMO arquivo?
 *
 * No Windows — e só nele — a caixa não conta: `jogo.ts` e `Jogo.ts` são o
 * mesmo arquivo, então trocar só a caixa não pode ser recusado com "já existe
 * uma gravação com esse nome". Em sistema sensível à caixa são dois arquivos
 * de verdade, e comparar sem caixa ali faria o rename passar POR CIMA do
 * vizinho.
 */
export function isSameRecordingFile(a: string, b: string, platform: string = process.platform): boolean {
    return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** Destination .mp4 path next to a .ts recording. */
export function mp4PathFor(tsPath: string): string {
    return tsPath.replace(/\.ts$/i, '') + '.mp4';
}
