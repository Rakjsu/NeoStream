import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * N029 + N030 — higiene dos workflows do GitHub Actions.
 *
 * N029: o portão `verificar` da release tinha só tsc + vitest. Faltavam lint,
 * auditoria de dependências, build e a guarda do ffmpeg (check-bundle): dava
 * para publicar instalador sem DVR (bug #242) que um PR nunca deixaria passar.
 *
 * N030: sem `concurrency` a CI de PR acumulava runs velhos; sem `permissions`
 * o GITHUB_TOKEN vinha com o padrão do repositório; sem `timeout-minutes` um
 * job pendurado gastava 6 horas de runner.
 */
function ler(nome: string): string {
    return fs
        .readFileSync(path.join(__dirname, '..', '.github', 'workflows', nome), 'utf-8')
        .split('\r\n')
        .join('\n')
}

/** Recorta um job de topo (`  nome:`) até o próximo job de topo. */
function recortarJob(fonte: string, nome: string): string {
    const inicio = fonte.indexOf(`\n  ${nome}:\n`)
    expect(inicio, `não existe o job ${nome}`).toBeGreaterThan(-1)
    const resto = fonte.slice(inicio + 1)
    const fim = resto.slice(1).search(/\n {2}[A-Za-z_][\w-]*:\n/)
    return fim === -1 ? resto : resto.slice(0, fim + 1)
}

describe('N029: release.yml, portão verificar', () => {
    const job = recortarJob(ler('release.yml'), 'verificar')

    it.each([
        ['conferencia da tag (N118)', 'node scripts/check-tag-version.cjs'],
        ['auditoria', 'node scripts/audit-prod.mjs'],
        ['lint', 'npx eslint src electron'],
        ['build', 'npx vite build'],
        ['guarda do ffmpeg', 'node scripts/check-bundle.mjs'],
        ['typecheck', 'npx tsc -b'],
        ['testes', 'npx vitest run'],
    ])('roda %s', (_n, cmd) => {
        expect(job).toContain(`run: ${cmd}`)
    })

    it('a guarda do bundle vem depois do build', () => {
        expect(job.indexOf('npx vite build')).toBeGreaterThan(-1)
        expect(job.indexOf('check-bundle.mjs')).toBeGreaterThan(job.indexOf('npx vite build'))
    })
})

describe('N030: ci.yml', () => {
    const fonte = ler('ci.yml')

    it('cancela run antigo de PR, mas não o da main', () => {
        expect(fonte).toMatch(/^concurrency:\n {2}group: .+\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m)
    })

    it('token só de leitura', () => {
        expect(fonte).toMatch(/^permissions:\n {2}contents: read$/m)
    })
})

describe('N030: todo job tem timeout-minutes', () => {
    it.each([
        ['ci.yml', 'check'],
        ['ci.yml', 'e2e'],
        ['build.yml', 'build'],
        ['release.yml', 'verificar'],
        ['release.yml', 'release'],
    ])('%s / %s', (arq, job) => {
        expect(recortarJob(ler(arq), job)).toMatch(/\n {4}timeout-minutes: \d+\n/)
    })

    it('build.yml tem permissions de leitura', () => {
        expect(ler('build.yml')).toMatch(/^permissions:\n {2}contents: read$/m)
    })
})

describe('N030: revisão adversarial', () => {
    const arquivos = fs
        .readdirSync(path.join(__dirname, '..', '.github', 'workflows'))
        .filter((n) => n.endsWith('.yml'))

    it.each(arquivos)('%s: todo job de topo tem timeout-minutes', (arq) => {
        const fonte = ler(arq)
        const secao = fonte.slice(fonte.search(/^jobs:\n/m))
        const nomes = [...secao.matchAll(/^ {2}([A-Za-z_][\w-]*):\n/gm)].map((m) => m[1])
        expect(nomes.length).toBeGreaterThan(0)
        for (const nome of nomes) {
            expect(recortarJob(fonte, nome), `${arq}/${nome} sem timeout-minutes`).toMatch(
                /\n {4}timeout-minutes: \d+\n/,
            )
        }
    })

    it('grupo de concorrência separa PR (número) de push (ref): PR nunca cancela a main', () => {
        const m = ler('ci.yml').match(/^ {2}group: (.+)$/m)
        expect(m?.[1]).toContain('github.event.pull_request.number')
        expect(m?.[1]).toContain('github.ref')
    })

    it('timeout do release cobre o mac lento (>= 45 min)', () => {
        const t = recortarJob(ler('release.yml'), 'release').match(/timeout-minutes: (\d+)/)
        expect(Number(t?.[1])).toBeGreaterThanOrEqual(45)
    })

    it('release.yml: leitura no topo, escrita (publicação) só no job release (N121)', () => {
        const fonte = ler('release.yml')
        expect(fonte).toMatch(/^permissions:\n {2}contents: read$/m)
        expect(recortarJob(fonte, 'release')).toMatch(/\n {4}permissions:\n {6}contents: write\n/)
        expect(recortarJob(fonte, 'verificar')).not.toContain('contents: write')
    })
})
