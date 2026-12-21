import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'http'
import type { AddressInfo } from 'net'
import { abrirCapaRemota } from './capaRemota'

let server: http.Server
let base = ''

beforeAll(async () => {
    server = http.createServer((req, res) => {
        const u = req.url ?? ''
        if (u === '/img') { res.writeHead(200, { 'content-type': 'image/png' }); res.end('png'); return }
        if (u === '/rel') { res.writeHead(302, { location: '/img' }); res.end(); return }
        if (u === '/rel2') { res.writeHead(307, { location: 'img' }); res.end(); return }
        if (u === '/loop') { res.writeHead(302, { location: '/loop' }); res.end(); return }
        if (u === '/ftp') { res.writeHead(302, { location: 'ftp://x/y.png' }); res.end(); return }
        if (u === '/html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>'); return }
        if (u === '/404') { res.writeHead(404); res.end(); return }
        if (u === '/grande') { res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(50 * 1024 * 1024) }); res.end('x'); return }
        if (u === '/204') { res.writeHead(204, { 'content-type': 'image/png' }); res.end(); return }
        if (u === '/c1') { res.writeHead(302, { location: '/c2' }); res.end(); return }
        if (u === '/c2') { res.writeHead(302, { location: '/c3' }); res.end(); return }
        if (u === '/c3') { res.writeHead(302, { location: '/img' }); res.end(); return }
        if (u === '/c0') { res.writeHead(302, { location: '/c1' }); res.end(); return }
        if (u === '/mudo') { return } // nunca responde
        res.writeHead(500); res.end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => { server.closeAllConnections(); server.close() })

describe('abrirCapaRemota', () => {
    it('segue redirect relativo (/ e sem barra)', async () => {
        for (const p of ['/rel', '/rel2']) {
            const res = await abrirCapaRemota(base + p)
            expect(res.statusCode).toBe(200)
            res.destroy()
        }
    })
    it('limita saltos', async () => {
        await expect(abrirCapaRemota(base + '/loop')).rejects.toThrow('Redirects demais')
    })
    it('aceita exatamente 3 saltos e recusa o 4o', async () => {
        const ok = await abrirCapaRemota(base + '/c1') // 3 redirects ate a imagem
        expect(ok.statusCode).toBe(200)
        ok.destroy()
        await expect(abrirCapaRemota(base + '/c0')).rejects.toThrow('Redirects demais') // 4 redirects
    })
    it('so aceita 200 (204 com image/* tambem e recusado)', async () => {
        await expect(abrirCapaRemota(base + '/204')).rejects.toThrow('HTTP 204')
    })
    it('recusa protocolo que nao e http(s)', async () => {
        await expect(abrirCapaRemota(base + '/ftp')).rejects.toThrow('Protocolo')
    })
    it('exige image/*', async () => {
        await expect(abrirCapaRemota(base + '/html')).rejects.toThrow('imagem')
    })
    it('exige 200', async () => {
        await expect(abrirCapaRemota(base + '/404')).rejects.toThrow('HTTP 404')
    })
    it('recusa Content-Length acima do teto', async () => {
        await expect(abrirCapaRemota(base + '/grande')).rejects.toThrow('grande demais')
    })
    it('tem timeout', async () => {
        await expect(abrirCapaRemota(base + '/mudo', { timeoutMs: 100 })).rejects.toThrow('Timeout')
    })
})

describe('download:cache-image', () => {
    it('usa abrirCapaRemota e o teto de bytes (sem protocol.get cru)', async () => {
        const { readFileSync } = await import('fs')
        const src = readFileSync('electron/downloadHandlers.ts', 'utf-8')
        const trecho = src.slice(src.indexOf("'download:cache-image'"))
        expect(trecho).toContain('abrirCapaRemota(')
        expect(trecho).toContain('COVER_MAX_BYTES')
        expect(trecho).not.toContain('protocol.get(')
        expect(trecho).not.toContain('redirectProtocol')
    })
})
