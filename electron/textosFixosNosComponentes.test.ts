import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

/**
 * Nenhum texto em portugues fixo no JSX de src/components (#N021).
 *
 * Telas como MultiView, ProfileCard e ContinueWatching tinham "Editar",
 * "Janela", "Canal indisponivel" escritos direto no JSX: quem usava o app em
 * ingles ou espanhol via portugues. O texto tem que sair de t().
 *
 * Guarda de duas pontas:
 *  1. varre o JSX (texto, title/aria-label/placeholder/alt/label e
 *     {'literal'}) e reprova qualquer literal com acento fora de t();
 *  2. lista os textos sem acento que ja foram migrados, pra nao voltarem.
 */
const RAIZ = path.resolve(__dirname, '..', 'src', 'components')
const ACENTO = /[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/
const ATRIBUTOS = /^(title|aria-label|placeholder|alt|label)$/

function arquivos(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name)
        if (e.isDirectory()) arquivos(f, out)
        else if (/\.tsx$/.test(e.name) && !/\.test\./.test(e.name)) out.push(f)
    }
    return out
}

function literaisComAcento(arquivo: string): string[] {
    const sf = ts.createSourceFile(arquivo, fs.readFileSync(arquivo, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const achados: string[] = []
    const marca = (n: ts.Node, txt: string) => {
        const linha = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
        achados.push(`${path.relative(RAIZ, arquivo)}:${linha} ${txt.trim().replace(/\s+/g, ' ').slice(0, 60)}`)
    }
    const visita = (n: ts.Node) => {
        if (ts.isJsxText(n) && ACENTO.test(n.text)) marca(n, n.text)
        if (ts.isJsxAttribute(n) && ATRIBUTOS.test(n.name.getText(sf)) && n.initializer
            && ts.isStringLiteral(n.initializer) && ACENTO.test(n.initializer.text)) marca(n, n.initializer.text)
        if (ts.isJsxExpression(n) && n.expression && ts.isStringLiteral(n.expression)
            && ACENTO.test(n.expression.text)) marca(n, n.expression.text)
        ts.forEachChild(n, visita)
    }
    visita(sf)
    return achados
}

describe('textos fixos nos componentes', () => {
    it('nenhum literal com acento no JSX fora de t()', () => {
        const todos = arquivos(RAIZ).flatMap(literaisComAcento)
        expect(todos).toEqual([])
    })

    it('textos ja migrados nao voltam (sem acento tambem)', () => {
        const ler = (f: string) => fs.readFileSync(path.join(RAIZ, f), 'utf8')
        expect(ler('ProfileCard.tsx')).not.toMatch(/✏️ Editar/)
        const mv = ler('MultiView.tsx')
        for (const txt of ['⧉ Janela', '✕ Fechar', 'Tempo de tela esgotado', '+ Adicionar canal', 'Buscar canal...', 'Multi-view</span>']) {
            expect(mv).not.toContain(txt)
        }
        expect(ler('MpvPlayerView.tsx')).not.toContain('aria-label="seek"')
        expect(ler('FloatingMiniPlayer.tsx')).not.toMatch(/title="(Canal anterior|Pr\u00f3ximo canal)"/)
        expect(ler('EpisodeToast.tsx')).not.toContain('Clique para ver')
        expect(ler('ContinueWatching.tsx')).not.toMatch(/Continue Assistindo|Retome de onde parou/)
    })
})
