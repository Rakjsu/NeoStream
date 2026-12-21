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
