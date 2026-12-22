/**
 * Controle web usa a janela principal registrada, nao "a primeira janela" (N073).
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const servidor = fs.readFileSync(path.join(__dirname, 'webRemoteServer.ts'), 'utf8')
const main = fs.readFileSync(path.join(__dirname, 'main.ts'), 'utf8')

describe('janela do controle web (guarda estrutural)', () => {
    it('getAllWindows so aparece no getMainWindow, como reserva', () => {
        expect(servidor.match(/getAllWindows\(\)/g)).toHaveLength(1)
        const corpo = servidor.slice(servidor.indexOf('function getMainWindow'))
            .split('\n}')[0]
        expect(corpo).toContain('getAllWindows()')
    })

    it('os seis pontos usam getMainWindow()', () => {
        expect(servidor.match(/= getMainWindow\(\)/g)?.length).toBeGreaterThanOrEqual(6)
    })

    it('o main registra a janela principal', () => {
        expect(main).toContain('setupWebRemote(() => win)')
    })
})
