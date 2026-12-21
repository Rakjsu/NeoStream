import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * N011: o requestTimeout padrão do Node (5 min) cortava o upload grande do
 * celular em /transfer. O servidor precisa zerar o teto do pedido e manter o
 * prazo curto só para os cabeçalhos.
 */
describe('servidor do controle remoto: timeout do upload', () => {
    const fonte = fs.readFileSync(path.join(__dirname, 'webRemoteServer.ts'), 'utf8')
        .replace(/\r/g, '')
        .replace(/\/\/.*$/gm, '')

    it('zera requestTimeout depois de criar o servidor', () => {
        const criar = fonte.indexOf('server = http.createServer(guarded)')
        const zerar = fonte.indexOf('server.requestTimeout = 0')
        expect(criar).toBeGreaterThan(-1)
        expect(zerar).toBeGreaterThan(criar)
    })

    it('mantém headersTimeout curto (anti slowloris)', () => {
        const m = /server\.headersTimeout\s*=\s*([\d_]+)/.exec(fonte)
        expect(m).not.toBeNull()
        expect(Number(m![1].replace(/_/g, ''))).toBeLessThanOrEqual(60_000)
    })

    it('upload parado é encerrado por inatividade do socket', () => {
        const m = /const TRANSFER_IDLE_MS\s*=\s*([\d_]+)/.exec(fonte)
        expect(m).not.toBeNull()
        expect(Number(m![1].replace(/_/g, ''))).toBeLessThanOrEqual(300_000)
        expect(fonte).toMatch(/req\.setTimeout\(TRANSFER_IDLE_MS,\s*\(\) => req\.destroy\(/)
    })
})
