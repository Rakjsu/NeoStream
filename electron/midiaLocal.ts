import path from 'path'
import { existsSync } from 'fs'
import { isInside } from './downloadPaths'
import { caminhoDeMidiaNoDisco } from './mpvProtocol'

/**
 * Gravação do DVR / download offline que um processo externo (mpv, ffmpeg) pode
 * abrir — ou null.
 *
 * Três camadas, e nenhuma confia no renderer: FORMA (mpvProtocol),
 * CONFINAMENTO nas `pastas` do app (`path.resolve` primeiro — é ele que come o
 * `..` de um `<gravacoes>/../../evil.ts` antes da comparação de prefixo) e
 * EXISTÊNCIA no disco. Sem as duas últimas, um `file:///C:/Windows/...` vindo
 * do renderer viraria um processo externo aberto em cima de arquivo alheio.
 */
export function midiaLocalAceita(url: string, pastas: readonly string[]): string | null {
    const candidato = caminhoDeMidiaNoDisco(url)
    if (!candidato) return null
    const alvo = path.resolve(candidato)
    if (!pastas.some(pasta => isInside(path.resolve(pasta), alvo))) return null
    return existsSync(alvo) ? alvo : null
}
