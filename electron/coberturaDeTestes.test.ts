// @vitest-environment node
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

// N123: relatorio de cobertura so informativo. O que pode estragar sem ninguem
// ver: o provider desalinhar do vitest (quebra o `vitest run` inteiro no CI),
// ou o passo virar uma SEGUNDA rodada da suite (dobra o tempo do job) ou ganhar
// piso que reprova o PR.
const RAIZ = path.resolve(__dirname, '..')
const require = createRequire(import.meta.url)
const lerJson = (arq: string) => JSON.parse(fs.readFileSync(path.join(RAIZ, arq), 'utf-8')) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const lerTexto = (...partes: string[]) => fs.readFileSync(path.join(RAIZ, ...partes), 'utf-8').split('\r\n').join('\n')

describe('cobertura de testes (N123)', () => {
    it('o provider v8 tem a MESMA versao do vitest instalado', () => {
        const pkg = lerJson('package.json')
        const instalado = (require('vitest/package.json') as { version: string }).version
        expect(pkg.devDependencies['@vitest/coverage-v8']).toBe(instalado)
        const provider = lerJson('node_modules/@vitest/coverage-v8/package.json')
        expect(provider.version).toBe(instalado)
    })

    it('vitest.config liga o v8 so com COVERAGE=1, cobre electron, services e utils e nao tem piso', () => {
        const cfg = lerTexto('vitest.config.ts')
        expect(cfg).toContain("provider: 'v8'")
        expect(cfg).toContain("enabled: process.env.COVERAGE === '1'")
        for (const pasta of ["'electron/**/*.ts'", "'src/services/**", "'src/utils/**"]) expect(cfg).toContain(pasta)
        expect(cfg, 'sem piso: so relatorio').not.toContain('thresholds')
    })

    it('ci.yml: cobertura dentro do unico vitest run, so no Linux, sem passo extra', () => {
        const ci = lerTexto('.github', 'workflows', 'ci.yml')
        expect(ci.match(/run: npx vitest run/g)).toHaveLength(1)
        expect(ci).not.toContain('--coverage')
        expect(ci).toContain("COVERAGE: ${{ runner.os == 'Linux' && '1' || '0' }}")
    })
})
