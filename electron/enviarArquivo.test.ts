import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { enviarArquivo } from './enviarArquivo'

function servir(file: string) {
    return new Promise<{ status: number; body: string; tipo?: string }>((resolve, reject) => {
        const server = http.createServer((_req, res) => {
            enviarArquivo(file, res, { 'Content-Type': 'video/mp2t' })
        })
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as { port: number }
            http.get({ port, host: '127.0.0.1' }, (r) => {
                let body = ''
                r.on('data', (c) => { body += c })
                r.on('end', () => { server.close(); resolve({ status: r.statusCode ?? 0, body, tipo: r.headers['content-type'] }) })
            }).on('error', reject)
        })
    })
}

describe('enviarArquivo', () => {
    it('arquivo apagado antes da leitura responde 404 e não derruba o processo', async () => {
        const erros: unknown[] = []
        const ouvinte = (e: unknown) => erros.push(e)
        process.on('uncaughtException', ouvinte)
        const r = await servir(path.join(os.tmpdir(), 'nao-existe-' + Date.now() + '.ts'))
        await new Promise((ok) => setTimeout(ok, 50))
        process.off('uncaughtException', ouvinte)
        expect(r.status).toBe(404)
        expect(erros).toEqual([])
    })
    it('arquivo existente sai inteiro com 200', async () => {
        const f = path.join(os.tmpdir(), 'seg-' + Date.now() + '.ts')
        fs.writeFileSync(f, 'conteudo')
        const r = await servir(f)
        fs.unlinkSync(f)
        expect(r).toEqual({ status: 200, body: 'conteudo', tipo: 'video/mp2t' })
    })
    it('as duas rotas usam o helper, sem pipe cru', () => {
        for (const n of ['timeshiftHandlers.ts', 'webRemoteServer.ts']) {
            const src = fs.readFileSync(path.join(__dirname, n), 'utf8')
            expect(src).toContain('enviarArquivo(')
            expect(src).not.toMatch(/createReadStream\([^)]*\)\.pipe\(/)
        }
    })
})
