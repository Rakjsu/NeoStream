import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * `setupIpcHandlers` tinha 1.346 linhas e registrava todos os comandos do
 * Electron num corpo só. Foi dividida por assunto em `registrarXxxHandlers()`
 * (como dvr, cast e pip). Este guarda impede a volta da função gigante:
 * nenhuma função de topo do arquivo passa do limite do projeto (240 linhas) e
 * `setupIpcHandlers` chama cada grupo.
 *
 * Estrutural (lê fonte): o contrato é de organização. O comportamento dos
 * comandos é coberto pelos testes de cada handler.
 */
const fonte = fs
    .readFileSync(path.join(__dirname, 'ipcHandlers.ts'), 'utf-8')
    .split('\r\n')
    .join('\n')
const linhas = fonte.split('\n')

/** Funções de topo: da linha `function nome(` até o `}` na coluna 0. */
function funcoesDeTopo() {
    const achadas: { nome: string; tamanho: number }[] = []
    for (let i = 0; i < linhas.length; i++) {
        const m = /^(?:export )?(?:async )?function (\w+)\(/.exec(linhas[i])
        if (!m) continue
        let fim = i
        while (fim < linhas.length && linhas[fim] !== '}') fim++
        achadas.push({ nome: m[1], tamanho: fim - i + 1 })
    }
    return achadas
}

const GRUPOS = [
    'registrarJanelaHandlers',
    'registrarPlaylistsCadastroHandlers',
    'registrarPlaylistsGestaoHandlers',
    'registrarContaHandlers',
    'registrarCatalogoHandlers',
    'registrarEpgHandlers',
    'registrarUrlsDeReproducaoHandlers',
    'registrarLegendasHandlers',
    'registrarBackupHandlers',
    'registrarDiagnosticoHandlers',
]

describe('ipcHandlers dividido por assunto', () => {
    it('nenhuma função do arquivo passa de 240 linhas', () => {
        const grandes = funcoesDeTopo().filter((f) => f.tamanho > 240)
        expect(grandes).toEqual([])
    })

    it('setupIpcHandlers é só a casca', () => {
        const setup = funcoesDeTopo().find((f) => f.nome === 'setupIpcHandlers')
        expect(setup).toBeDefined()
        expect(setup!.tamanho).toBeLessThan(60)
        expect(fonte).not.toMatch(/function setupIpcHandlers\(\)[\s\S]*?\n {4}ipcMain\.handle\(/)
    })

    it.each(GRUPOS)('%s existe e é chamado por setupIpcHandlers', (grupo) => {
        expect(fonte).toContain(`function ${grupo}() {`)
        const setup = fonte.slice(fonte.indexOf('export function setupIpcHandlers()'))
        expect(setup).toContain(`${grupo}()`)
    })

    it('nenhum comando ficou de fora da divisão', () => {
        const dentroDeGrupo = funcoesDeTopo()
            .filter((f) => GRUPOS.includes(f.nome))
            .reduce((soma, f) => soma + f.tamanho, 0)
        expect(dentroDeGrupo).toBeGreaterThan(1200)
    })

    it('cada grupo é chamado uma única vez', () => {
        const setup = fonte.slice(fonte.indexOf('export function setupIpcHandlers()'))
        for (const grupo of GRUPOS) {
            expect(setup.split(`${grupo}()`).length - 1).toBe(1)
        }
    })

    it('todo ipcMain.handle/on está dentro de um grupo e nenhum comando sumiu', () => {
        let total = 0
        let dentro = 0
        const grupos = funcoesDeTopo().filter((f) => GRUPOS.includes(f.nome))
        for (let i = 0; i < linhas.length; i++) {
            if (!/ipcMain\.(handle|on)\(/.test(linhas[i])) continue
            total++
            const dono = grupos.find((g) => {
                const ini = linhas.findIndex((l) => l.startsWith(`function ${g.nome}(`))
                return i >= ini && i < ini + g.tamanho
            })
            if (dono) dentro++
        }
        // 54 comandos antes da divisão (+2 do endereço reserva: provider:reserva-cadastrada e provider:url-falhou) (setupProviderEpgHandlers registra os dele em outro lugar).
        expect(total).toBe(56)
        expect(dentro).toBe(total)
    })

    it('setupIpcHandlers ainda migra as playlists e registra o EPG do provedor', () => {
        const setup = fonte.slice(fonte.indexOf('export function setupIpcHandlers()'))
        expect(setup).toContain('migratePlaylistsOnStartup()')
        expect(setup).toContain('setupProviderEpgHandlers()')
        expect(setup.indexOf('migratePlaylistsOnStartup()')).toBeLessThan(setup.indexOf('registrarJanelaHandlers()'))
    })
})
