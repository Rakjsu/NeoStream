import fs from 'node:fs'
import path from 'node:path'

/**
 * Ajuda dos testes que leem o fonte do proprio repositorio (guardas
 * estruturais). Fica fora do app: so os `*.test.ts` importam este arquivo,
 * entao o esbuild do main nunca o empacota (o tsc do main so confere os tipos).
 */

/** Raiz do repositorio (electron/testHelpers/ -> duas pastas acima). */
export const RAIZ_DO_REPO = path.resolve(__dirname, '..', '..')

/** Tira o CRLF que o checkout do Windows entrega, antes de fatiar ou casar regex. */
export function semCrlf(texto: string): string {
    return texto.split('\r\n').join('\n')
}

/** Le um arquivo de caminho absoluto, ja com o CRLF normalizado. */
export function lerArquivo(caminho: string): string {
    return semCrlf(fs.readFileSync(caminho, 'utf-8'))
}

/** Le um arquivo a partir da raiz do repositorio (`lerFonte('src', 'pages', 'Home.tsx')`). */
export function lerFonte(...partes: string[]): string {
    return lerArquivo(path.join(RAIZ_DO_REPO, ...partes))
}
