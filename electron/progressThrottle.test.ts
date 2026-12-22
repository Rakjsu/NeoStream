import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { criarLimitadorDeProgresso } from './progressThrottle'

describe('criarLimitadorDeProgresso (#N072)', () => {
    it('avisa o 1º pedaço e depois no máximo a cada 500 ms', () => {
        let t = 1_000
        const deve = criarLimitadorDeProgresso(500, () => t)
        const avisos: number[] = []
        for (let i = 0; i < 100; i++) { // 100 pedaços, 10 ms cada = 1 s
            if (deve()) avisos.push(t)
            t += 10
        }
        expect(avisos).toEqual([1_000, 1_500])
    })
})

describe('download de conexão única (#N072)', () => {
    const src = readFileSync(path.join(__dirname, 'downloadHandlers.ts'), 'utf-8').split('\r\n').join('\n')
    const ini = src.indexOf('function singleDownload')
    const corpo = src.slice(ini, src.indexOf('export function setupDownloadHandlers', ini))

    it('limita o progresso por pedaço', () => {
        expect(corpo).toContain('criarLimitadorDeProgresso()')
        expect(corpo).toMatch(/if \(!deveAvisar\(\)\) return/)
    })

    it('manda o último valor (100%) quando termina', () => {
        const fim = corpo.slice(corpo.indexOf("writeStream.on('finish'"))
        expect(fim.slice(0, 700)).toContain("'download:progress'")
        expect(fim.slice(0, 700)).toContain('progress: 100')
    })
})
