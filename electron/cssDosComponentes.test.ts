import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'

/**
 * O CSS dos componentes mora em <Componente>.css, ao lado do .tsx (#N146).
 *
 * Tres erros que ninguem veria ate abrir a tela certa, e que nenhum outro teste
 * pega (o vitest ignora CSS):
 *   1. o .css existe mas o componente esqueceu de importar: a tela fica sem estilo;
 *   2. uma animacao foi renomeada (varios @keyframes de nome igual e corpo diferente
 *      ganharam prefixo do componente) e sobrou uma referencia ao nome velho: a
 *      animacao simplesmente nao toca;
 *   3. CSS invalido (`font - size`, `0 %`): dentro de <style> o navegador ignorava
 *      calado, num .css importado a build do Vite para, e so o CI descobria.
 */
const SRC = path.join(__dirname, '..', 'src')
const COMPONENTES = path.join(SRC, 'components')

function arquivos(dir: string, ext: RegExp): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) return e.name === 'node_modules' ? [] : arquivos(p, ext)
        return ext.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
    })
}

// Palavras do atalho `animation` que tambem aparecem antes de um tempo (o atraso).
const PALAVRAS = new Set(['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', 'infinite', 'forwards', 'backwards', 'both', 'normal', 'reverse', 'alternate'])
const ler = (p: string): string => fs.readFileSync(p, 'utf-8')
const semComentarios = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('CSS dos componentes', () => {
    it('todo <Componente>.css tem o .tsx do lado e ele o importa', () => {
        const css = arquivos(COMPONENTES, /\.css$/)
        expect(css.length).toBeGreaterThan(10)
        const orfaos: string[] = []
        for (const arquivo of css) {
            const tsx = arquivo.replace(/\.css$/, '.tsx')
            const nome = path.basename(arquivo)
            if (!fs.existsSync(tsx)) continue // CSS de pasta (ex.: VideoPlayer.css) e importado por quem o usa
            const importa = new RegExp(`import\\s+['"]\\./${nome.replace('.', '\\.')}['"]`).test(ler(tsx))
            if (!importa) orfaos.push(path.relative(SRC, arquivo))
        }
        expect(orfaos).toEqual([])
    })

    it('toda animacao usada pelos componentes tem um @keyframes com esse nome', () => {
        const todos = arquivos(SRC, /\.(css|tsx?)$/)
        const definidas = new Set<string>()
        for (const f of todos) {
            for (const m of semComentarios(ler(f)).matchAll(/@keyframes\s+([A-Za-z][\w-]*)/g)) definidas.add(m[1])
        }
        expect(definidas.size).toBeGreaterThan(30)

        const usadas = new Map<string, string>()
        for (const f of arquivos(COMPONENTES, /\.(css|tsx)$/)) {
            for (const decl of semComentarios(ler(f)).matchAll(/animation(?:Name)?['"]?\s*:\s*([^;\n}]*)/g)) {
                // `nome 0.4s ease`: o nome vem antes da duracao, solto ou dentro de aspas.
                for (const m of decl[1].matchAll(/(?:^|['"`\s?:])([A-Za-z][\w-]*)\s+\d*\.?\d+m?s\b/g)) {
                    if (!PALAVRAS.has(m[1])) usadas.set(m[1], path.relative(SRC, f))
                }
            }
        }
        expect(usadas.size).toBeGreaterThan(30)
        const faltando = [...usadas].filter(([nome]) => !definidas.has(nome)).map(([nome, f]) => `${nome} (${f})`)
        expect(faltando).toEqual([])
    })

    it('todo .css de componente e valido (nome partido por espaco derruba a build)', () => {
        const problemas: string[] = []
        for (const arquivo of arquivos(COMPONENTES, /\.css$/)) {
            const nome = path.relative(SRC, arquivo)
            try {
                postcss.parse(ler(arquivo)).walkRules((regra) => {
                    // `.a - b` e `0 %` passam no parser, mas o navegador joga a regra fora.
                    if (/\w - \w|\d\s+%/.test(regra.selector)) problemas.push(`${nome}: seletor "${regra.selector}"`)
                })
            } catch (e) {
                problemas.push(`${nome}: ${(e as Error).message.split('\n')[0]}`)
            }
        }
        expect(problemas).toEqual([])
    })
})
