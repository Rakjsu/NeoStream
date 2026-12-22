import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { writeFileAtomic } from './atomicWrite'

const dirs: string[] = []
const novaPasta = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'neostream-atomic-'))
    dirs.push(d)
    return d
}
afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 30 })
})

describe('writeFileAtomic (#N070)', () => {
    it('grava o conteúdo e não deixa .tmp', async () => {
        const f = path.join(novaPasta(), 'neostream-sync-a.json')
        await writeFileAtomic(f, '{"a":1}')
        expect(fs.readFileSync(f, 'utf-8')).toBe('{"a":1}')
        expect(fs.readdirSync(path.dirname(f))).toEqual(['neostream-sync-a.json'])
    })

    it('o arquivo final só aparece pelo rename (nunca pela metade)', async () => {
        const f = path.join(novaPasta(), 'x.json')
        fs.writeFileSync(f, 'antigo')
        let visto = ''
        await writeFileAtomic(f, 'novo', {
            rename: async (from, to) => {
                visto = fs.readFileSync(to, 'utf-8') // antes do rename ainda é o antigo, inteiro
                fs.renameSync(from, to)
            },
        })
        expect(visto).toBe('antigo')
        expect(fs.readFileSync(f, 'utf-8')).toBe('novo')
    })

    it('tenta de novo no EBUSY e no fim consegue', async () => {
        const f = path.join(novaPasta(), 'x.json')
        let n = 0
        await writeFileAtomic(f, 'ok', {
            delayMs: 1,
            rename: async (from, to) => {
                if (++n < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
                fs.renameSync(from, to)
            },
        })
        expect(n).toBe(3)
        expect(fs.readFileSync(f, 'utf-8')).toBe('ok')
    })

    it('esgotando as tentativas: erro repassado e .tmp apagado', async () => {
        const f = path.join(novaPasta(), 'x.json')
        await expect(writeFileAtomic(f, 'ok', {
            retries: 2,
            delayMs: 1,
            rename: async () => { throw Object.assign(new Error('perm'), { code: 'EPERM' }) },
        })).rejects.toThrow('perm')
        expect(fs.readdirSync(path.dirname(f))).toEqual([])
    })

    it('erro que não é de arquivo preso não é repetido', async () => {
        const f = path.join(novaPasta(), 'x.json')
        let n = 0
        await expect(writeFileAtomic(f, 'ok', {
            delayMs: 1,
            rename: async () => { n++; throw Object.assign(new Error('sem espaço'), { code: 'ENOSPC' }) },
        })).rejects.toThrow('sem espaço')
        expect(n).toBe(1)
        expect(fs.readdirSync(path.dirname(f))).toEqual([])
    })
})
