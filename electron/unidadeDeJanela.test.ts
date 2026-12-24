import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * O body tem zoom (Escala da interface e Modo TV). Dentro dele 100vh mede a
 * janela VEZES a escala: a 125% o fim da tela ficava fora do alcance, sem como
 * rolar. Altura de janela sai de --ns-vh/--ns-vw (index.css), que descontam a
 * escala; tela dentro do painel usa height: 100%.
 */
const SRC = path.resolve(__dirname, '..', 'src')

function fontes(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) return fontes(p)
        return /\.(tsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : []
    })
}

/** Linhas que usam vh/vw crus. Comentário não conta; `clamp()` já tem teto em px. */
function crus(texto: string): string[] {
    return texto.split(/\r?\n/).filter(l =>
        !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)
        && !l.includes('clamp(')
        && !/--ns-v[hw]:/.test(l)
        && /\b\d+(\.\d+)?v[hw]\b|\b(min-|max-)?[hw]-screen\b/.test(l))
}

describe('altura de janela desconta a escala da interface', () => {
    it('o detector enxerga as formas que já quebraram', () => {
        expect(crus('    height: 100vh;')).toHaveLength(1)
        expect(crus("style={{ maxHeight: '85vh' }}")).toHaveLength(1)
        expect(crus('<div className="min-h-screen flex">')).toHaveLength(1)
        expect(crus('    height: calc(100 * var(--ns-vh) - 36px);')).toHaveLength(0)
    })

    it('nenhuma tela usa vh/vw direto', () => {
        const achados = fontes(SRC).flatMap(p =>
            crus(fs.readFileSync(p, 'utf-8')).map(l => `${path.relative(SRC, p)}: ${l.trim().slice(0, 90)}`))
        expect(achados).toEqual([])
    })

    it('as duas unidades descontam os dois fatores do zoom do body', () => {
        const css = fs.readFileSync(path.join(SRC, 'index.css'), 'utf-8')
        for (const u of ['vh', 'vw']) {
            expect(css).toContain(`--ns-${u}: calc(1${u} / (var(--ns-ui-scale, 1) * var(--ns-tv-zoom, 1)));`)
        }
        expect(css).toContain('zoom: calc(var(--ns-ui-scale, 1) * var(--ns-tv-zoom, 1));')
    })
})
