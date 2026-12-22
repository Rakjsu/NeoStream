import fs from 'node:fs'
import { pipeline } from 'node:stream'
import type { ServerResponse } from 'node:http'

/**
 * Entrega um arquivo numa resposta HTTP sem derrubar o app.
 *
 * `createReadStream(...).pipe(res)` não repassa o erro do leitor: se o arquivo
 * some entre a checagem e a leitura (o ffmpeg apaga segmentos do timeshift o
 * tempo todo), o 'error' fica sem ouvinte e vira exceção não tratada no main.
 * Aqui o cabeçalho só sai depois que o arquivo abriu de verdade; se não abrir,
 * responde 404. Erro no meio da leitura só encerra a conexão.
 */
/**
 * Content-Disposition de download. O nome ASCII-seguro vai entre aspas (sem
 * aspas, barra nem %), e o nome real em UTF-8 segue em filename*: o
 * encodeURIComponent dentro das aspas fazia o celular salvar "Jogo%20Final.ts".
 */
export function contentDispositionAnexo(nome: string): string {
    const ascii = nome.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%;]/g, '_')
    const utf8 = encodeURIComponent(nome).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`
}

export function enviarArquivo(
    file: string,
    response: ServerResponse,
    headers: Record<string, string | number>,
): void {
    const leitor = fs.createReadStream(file)
    leitor.once('open', () => {
        response.writeHead(200, headers)
        pipeline(leitor, response, () => { /* erro já tratado: conexão encerrada */ })
    })
    leitor.once('error', () => {
        if (response.headersSent) return
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        response.end('not found')
    })
}
