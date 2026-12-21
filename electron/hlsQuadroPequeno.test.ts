/**
 * Mosaico e prévia do canal rodam em quadro pequeno: o hls.js tem que ficar
 * limitado ao tamanho do quadro e começar na menor qualidade, senão 4 quadros
 * 1080p/4K decodificam e baixam muito mais do que dá pra ver.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ler = (...p: string[]) =>
    fs.readFileSync(path.join(__dirname, '..', ...p), 'utf-8').split('\r\n').join('\n')

describe('HLS em quadro pequeno', () => {
    const cfg = ler('src', 'utils', 'hlsQuadroPequeno.ts')

    it('a config limita qualidade, comeco e buffers', () => {
        expect(cfg).toMatch(/capLevelToPlayerSize:\s*true/)
        expect(cfg).toMatch(/startLevel:\s*0/)
        const max = Number(/maxBufferLength:\s*(\d+)/.exec(cfg)?.[1])
        const back = Number(/backBufferLength:\s*(\d+)/.exec(cfg)?.[1])
        expect(max).toBeGreaterThanOrEqual(6)
        expect(max).toBeLessThanOrEqual(10)
        expect(back).toBeLessThanOrEqual(max)
    })

    it.each([
        ['src/components/MultiView.tsx', ['src', 'components', 'MultiView.tsx']],
        ['previa do canal', ['src', 'pages', 'liveTv', 'usePreviewPlayer.ts']],
    ])('%s usa a config de quadro pequeno', (_n, caminho) => {
        const fonte = ler(...caminho)
        const trecho = fonte.slice(fonte.indexOf('new Hls('), fonte.indexOf('new Hls(') + 200)
        expect(trecho).toContain('...HLS_QUADRO_PEQUENO')
        // Nada depois do spread pode sobrescrever as chaves que limitam o quadro.
        const apos = fonte.slice(fonte.indexOf('...HLS_QUADRO_PEQUENO'), fonte.indexOf('new Hls(') + 400)
        const fim = apos.indexOf('})')
        expect(apos.slice(0, fim)).not.toMatch(
            /capLevelToPlayerSize|startLevel|maxBufferLength|backBufferLength/,
        )
    })
})
