// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ESLint } from 'eslint'
import path from 'node:path'

// N046: o lint antigo não enxergava tipos, então promessa solta no processo
// principal passava (ex.: autoUpdater.downloadUpdate() sem .catch). Aqui o
// ESLint de verdade é rodado sobre um texto "como se fosse" um arquivo do
// electron/ — se alguém tirar as regras com tipos do eslint.config.js, falha.
const RAIZ = path.resolve(__dirname, '..')
const ALVO = path.join(RAIZ, 'electron', 'appLanguage.ts')

async function regrasQueDisparam(codigo: string, arquivo = ALVO): Promise<string[]> {
    const eslint = new ESLint({ cwd: RAIZ })
    const [resultado] = await eslint.lintText(codigo, { filePath: arquivo })
    return resultado.messages.filter(m => m.severity === 2).map(m => m.ruleId ?? '')
}

describe('lint com tipos só no electron/ (N046)', () => {
    it('promessa solta no main é erro', async () => {
        const regras = await regrasQueDisparam(
            'async function f(): Promise<void> {}\nexport function g(): void { f() }\n',
        )
        expect(regras).toContain('@typescript-eslint/no-floating-promises')
    })

    it('promessa passada onde se espera void é erro', async () => {
        const regras = await regrasQueDisparam(
            'export const x = [1].forEach(async () => { await Promise.resolve() })\n' +
            'export function h(cb: () => void): void { cb() }\n' +
            'h(async () => { await Promise.resolve() })\n',
        )
        expect(regras).toContain('@typescript-eslint/no-misused-promises')
    })

    it('promessa tratada com .catch ou void não dispara', async () => {
        const regras = await regrasQueDisparam(
            'async function f(): Promise<void> {}\n' +
            'export function g(): void { f().catch(() => {}); void f() }\n',
        )
        expect(regras).not.toContain('@typescript-eslint/no-floating-promises')
    })
}, 120_000)

// N119/N120: scripts de release em JS tinham zero lint, e o main era lintado
// com globais de navegador (`window` passava sem erro).
describe('lint de JS e globais por ambiente (N119, N120)', () => {
    it('script .mjs/.cjs agora e lintado (variavel indefinida e erro)', async () => {
        const mjs = await regrasQueDisparam('export const a = naoExiste + 1\n', path.join(RAIZ, 'scripts', 'x.mjs'))
        expect(mjs).toContain('no-undef')
        const cjs = await regrasQueDisparam('module.exports = naoExiste\n', path.join(RAIZ, 'build', 'x.cjs'))
        expect(cjs).toContain('no-undef')
    })

    it('script usa globais do Node sem reclamar (process, require, module)', async () => {
        const regras = await regrasQueDisparam(
            "const fs = require('node:fs')\nmodule.exports = { fs, a: process.argv }\n",
            path.join(RAIZ, 'build', 'x.cjs'),
        )
        expect(regras).not.toContain('no-undef')
    })

    it('JS fora do renderer nao ganha globais de navegador', async () => {
        const regras = await regrasQueDisparam('export const a = window.location\n', path.join(RAIZ, 'scripts', 'x.mjs'))
        expect(regras).toContain('no-undef')
    })
}, 120_000)
