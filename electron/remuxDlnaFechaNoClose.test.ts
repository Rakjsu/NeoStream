/**
 * Remux DLNA: a resposta so fecha depois dos streams do ffmpeg (N053).
 *
 * O 'exit' do ffmpeg vem antes de o stdout esvaziar; fechar a resposta ali
 * cortava o final do filme. E o cleanup rodava duas vezes (close + error).
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const fonte = fs.readFileSync(path.join(__dirname, 'dlnaHandlers.ts'), 'utf8')
const trecho = fonte.slice(fonte.indexOf("'/dlna-transcode/'"), fonte.indexOf("const token = requestUrl.pathname.replace('/dlna-proxy/'"))

describe('remux DLNA (guarda estrutural)', () => {
    it('nao fecha a resposta no exit do ffmpeg', () => {
        expect(trecho).not.toMatch(/ffmpeg\.on\('exit'/)
        expect(trecho).toMatch(/ffmpeg\.on\('close'/)
    })

    it('o cleanup roda uma vez so', () => {
        expect(trecho).toMatch(/if \(limpo\) return/)
    })
})
