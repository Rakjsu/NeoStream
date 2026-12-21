/**
 * Abre a resposta de uma capa remota com as guardas que o cache de capa
 * precisa: segue redirect (inclusive RELATIVO) por no maximo 3 saltos, so
 * http(s), so 200 com Content-Type image/*, Content-Length dentro do teto e
 * timeout em CADA salto. Sempre resolve ou rejeita (nunca fica pendurado).
 */
import http from 'http'
import https from 'https'
import { COVER_MAX_BYTES, declaredLengthExceeds } from './httpLimits'

export const CAPA_MAX_SALTOS = 3
export const CAPA_TIMEOUT_MS = 30000

const REDIRECTS = new Set([301, 302, 303, 307, 308])

export function abrirCapaRemota(
    url: string,
    opts: { maxSaltos?: number; timeoutMs?: number; maxBytes?: number } = {},
): Promise<http.IncomingMessage> {
    const maxSaltos = opts.maxSaltos ?? CAPA_MAX_SALTOS
    const timeoutMs = opts.timeoutMs ?? CAPA_TIMEOUT_MS
    const maxBytes = opts.maxBytes ?? COVER_MAX_BYTES

    return new Promise((resolve, reject) => {
        const tentar = (atual: string, saltos: number) => {
            let alvo: URL
            try {
                alvo = new URL(atual)
            } catch {
                reject(new Error('URL de capa invalida'))
                return
            }
            if (alvo.protocol !== 'http:' && alvo.protocol !== 'https:') {
                reject(new Error('Protocolo de capa nao permitido'))
                return
            }
            const cliente = alvo.protocol === 'https:' ? https : http
            let req: http.ClientRequest
            try {
                req = cliente.get(alvo, (res) => {
                    const status = res.statusCode ?? 0
                    if (REDIRECTS.has(status)) {
                        const location = res.headers.location
                        res.resume()
                        if (!location) { reject(new Error(`HTTP ${status} sem Location`)); return }
                        if (saltos >= maxSaltos) { reject(new Error('Redirects demais')); return }
                        let proximo: string
                        try {
                            proximo = new URL(location, alvo).toString()
                        } catch {
                            reject(new Error('Location invalido'))
                            return
                        }
                        tentar(proximo, saltos + 1)
                        return
                    }
                    if (status !== 200) {
                        res.resume()
                        reject(new Error(`HTTP ${status}`))
                        return
                    }
                    const tipo = String(res.headers['content-type'] ?? '').toLowerCase()
                    if (!tipo.startsWith('image/')) {
                        res.destroy()
                        reject(new Error('Resposta nao e imagem'))
                        return
                    }
                    if (declaredLengthExceeds(res.headers['content-length'], maxBytes)) {
                        res.destroy()
                        reject(new Error('Imagem grande demais'))
                        return
                    }
                    resolve(res)
                })
            } catch (err) {
                reject(err instanceof Error ? err : new Error(String(err)))
                return
            }
            req.on('error', (err) => reject(err))
            req.setTimeout(timeoutMs, () => {
                req.destroy()
                reject(new Error('Timeout'))
            })
        }
        tentar(url, 0)
    })
}
