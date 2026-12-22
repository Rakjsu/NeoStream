import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Teste de integracao do servidor do controle remoto em porta real.
 *
 * Os outros testes do servidor leem o fonte ou testam funcoes puras. Este sobe
 * o servidor de verdade (so o Electron e os modulos de I/O sao trocados) e
 * bate nele por HTTP/WebSocket cru: PIN errado, rota de controle sem PIN, teto
 * de corpo do /transfer e upgrade de socket sem PIN.
 */

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const storeData = new Map<string, unknown>()

vi.mock('electron', () => ({
    app: { getPath: () => os.tmpdir(), getVersion: () => '0.0.0-test', isPackaged: false },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: {
        on: (channel: string, fn: (...args: unknown[]) => unknown) => { handlers.set(channel, fn) },
        handle: (channel: string, fn: (...args: unknown[]) => unknown) => { handlers.set(channel, fn) },
    },
}))
vi.mock('electron-store', () => ({
    default: class {
        get(key: string) { return storeData.get(key) }
        set(key: string, value: unknown) { storeData.set(key, value) }
    },
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
const gravando = new Set<string>()
vi.mock('./dvrHandlers', () => ({
    recordingsDir: () => os.tmpdir(),
    isRecordingFileActive: (file: string) => gravando.has(file),
}))
vi.mock('./transferHandlers', () => ({ transfersDir: () => os.tmpdir(), recordReceivedTransfer: vi.fn() }))
vi.mock('./playlistManager', () => ({
    exportPlaylistsForSetup: () => [],
    getActivePlaylistIdPublic: () => null,
}))
vi.mock('./castHandlers', () => ({
    isCastSessionActive: () => false,
    castRemoteControl: vi.fn(),
    getCastStatus: () => ({ active: false }),
}))
vi.mock('./dlnaHandlers', () => ({
    dlnaRemoteControl: vi.fn(),
    isDlnaSessionActive: () => false,
    getDlnaStatusSnapshot: () => null,
}))
vi.mock('./airplayHandlers', () => ({
    airplayRemoteControl: vi.fn(),
    isAirplaySessionActive: () => false,
    getAirplayStatusSnapshot: () => null,
}))

interface Resposta { status: number; body: string }

let port = 0
let pin = ''

async function chamar(ipc: string, ...args: unknown[]): Promise<Record<string, string>> {
    const fn = handlers.get(ipc)
    if (!fn) throw new Error(`ipc sem handler: ${ipc}`)
    return fn({}, ...args) as Promise<Record<string, string>>
}

/** Liga o servidor do zero (stop() zera o cooldown de PIN) e guarda porta e PIN. */
async function religar(): Promise<void> {
    const r = await chamar('web-remote:set-enabled', { enabled: true, https: false })
    port = Number(new URL(r.url).port)
    pin = r.pin
}

// agent: false -> uma conexao por pedido: o corpo declarado e nunca enviado
// deixaria a conexao reutilizada com lixo e viraria 400 do parser do Node.
function pedir(path: string, opts: { method?: string; headers?: Record<string, string> } = {}): Promise<Resposta> {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path, method: opts.method ?? 'GET', headers: opts.headers, agent: false }, (res) => {
            let body = ''
            res.setEncoding('utf8')
            res.on('data', (c) => { body += c })
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        })
        req.on('error', reject)
        req.end()
    })
}

/** Tenta o upgrade de WebSocket; devolve o status ('101' quando o handshake passa). */
function upgrade(query: string, extra: Record<string, string> = {}): Promise<number> {
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: `/${query}`,
            headers: {
                Connection: 'Upgrade',
                Upgrade: 'websocket',
                'Sec-WebSocket-Version': '13',
                'Sec-WebSocket-Key': Buffer.from('0123456789abcdef').toString('base64'),
                ...extra,
            },
        })
        req.on('upgrade', (res, socket) => {
            socket.destroy()
            resolve(res.statusCode ?? 0)
        })
        req.on('response', (res) => {
            res.resume()
            resolve(res.statusCode ?? 0)
        })
        req.on('error', reject)
        req.end()
    })
}

const TRANSFER = '/transfer?kind=movie&name=filme.mp4&title=Filme'
const GRANDE = String(65 * 1024 ** 3) // acima do teto de 64 GB

describe('webRemoteServer em porta real', () => {
    beforeAll(async () => {
        const mod = await import('./webRemoteServer')
        mod.setupWebRemote()
    })

    beforeEach(async () => {
        await religar()
    })

    afterAll(async () => {
        const mod = await import('./webRemoteServer')
        mod.teardownWebRemote()
    })

    it('rotas publicas respondem sem PIN e /health nao vaza versao', async () => {
        const health = await pedir('/health')
        expect(health.status).toBe(200)
        expect(JSON.parse(health.body)).toEqual({ ok: true, app: 'neostream-remote' })
        expect((await pedir('/')).status).toBe(200)
    })

    it('rota desconhecida devolve 404', async () => {
        expect((await pedir('/nao-existe')).status).toBe(404)
    })

    it('/transfer com PIN errado responde 403 e sem PIN tambem', async () => {
        const errado = await pedir(`${TRANSFER}&pin=${pin === '0000' ? '1111' : '0000'}`, { method: 'POST', headers: { 'Content-Length': '10' } })
        expect(errado.status).toBe(403)
        const ausente = await pedir(TRANSFER, { method: 'POST', headers: { 'Content-Length': '10' } })
        expect(ausente.status).toBe(403)
    })

    it('/setup sem PIN nem token e recusado e nao entrega contas', async () => {
        const r = await pedir('/setup')
        expect(r.status).toBe(403)
        expect(r.body).not.toContain('neostream://')
        const comToken = await pedir('/setup?t=falso')
        expect(comToken.status).toBe(403)
    })

    it('/setup com PIN certo mas exportacao nao liberada no desktop e recusado e nao entrega contas', async () => {
        const r = await pedir(`/setup?pin=${pin}`)
        expect(r.status).toBe(403)
        expect(r.body).toContain('Levar pro celular')
        expect(r.body).not.toContain('neostream://')
    })

    it('/recording com PIN errado responde 404 igual a arquivo inexistente', async () => {
        const errado = await pedir('/recording?name=x.ts&pin=abcd')
        const certo = await pedir(`/recording?name=nao-existe-${Date.now()}.ts&pin=${pin}`)
        expect(errado.status).toBe(404)
        expect(certo.status).toBe(404)
    })

    it('/recording: perfil infantil (ou ainda desconhecido) responde 404 como arquivo inexistente', async () => {
        const nome = `grav-${Date.now()}-Filme Adulto.ts`
        const arquivo = path.join(os.tmpdir(), nome)
        fs.writeFileSync(arquivo, 'conteudo')
        const baixar = () => pedir(`/recording?name=${encodeURIComponent(nome)}&pin=${pin}`)
        try {
            await chamar('web-remote:perfil', undefined)
            expect((await baixar()).status).toBe(404)
            await chamar('web-remote:perfil', { gravacoes: false })
            expect(await baixar()).toMatchObject({ status: 404, body: 'not found' })
            await chamar('web-remote:perfil', { gravacoes: true })
            expect((await baixar()).status).toBe(200)
        } finally {
            fs.rmSync(arquivo, { force: true })
        }
    })

    it('/recording recusa gravacao em andamento com 409 e serve a pronta com nome correto', async () => {
        const nome = `grav-${Date.now()}-Jogo Final.ts`
        const arquivo = path.join(os.tmpdir(), nome)
        fs.writeFileSync(arquivo, 'conteudo')
        try {
            await chamar('web-remote:perfil', { gravacoes: true })
            gravando.add(arquivo)
            const ativa = await pedir(`/recording?name=${encodeURIComponent(nome)}&pin=${pin}`)
            expect(ativa.status).toBe(409)

            gravando.delete(arquivo)
            const pronta = await new Promise<{ status: number; disposition: string | undefined; body: string }>((resolve, reject) => {
                http.get({ host: '127.0.0.1', port, path: `/recording?name=${encodeURIComponent(nome)}&pin=${pin}`, agent: false }, (res) => {
                    let body = ''
                    res.setEncoding('utf8')
                    res.on('data', (c) => { body += c })
                    res.on('end', () => resolve({ status: res.statusCode ?? 0, disposition: res.headers['content-disposition'], body }))
                }).on('error', reject)
            })
            expect(pronta.status).toBe(200)
            expect(pronta.body).toBe('conteudo')
            expect(pronta.disposition).toContain('filename="')
            expect(pronta.disposition).not.toMatch(/filename="[^"]*%/)
            expect(pronta.disposition).toContain("filename*=UTF-8''")
        } finally {
            gravando.delete(arquivo)
            fs.rmSync(arquivo, { force: true })
        }
    })

    it('PIN errado repetido tranca o IP com 429, inclusive para o PIN certo', async () => {
        const errado = pin === '0000' ? '1111' : '0000'
        for (let i = 0; i < 5; i++) {
            expect((await pedir(`${TRANSFER}&pin=${errado}`, { method: 'POST', headers: { 'Content-Length': '10' } })).status).toBe(403)
        }
        const trancado = await pedir(`${TRANSFER}&pin=${pin}`, { method: 'POST', headers: { 'Content-Length': '10' } })
        expect(trancado.status).toBe(429)
    })

    it('/transfer com PIN certo mas Content-Length acima do teto responde 413 sem ler corpo', async () => {
        const r = await pedir(`${TRANSFER}&pin=${pin}`, { method: 'POST', headers: { 'Content-Length': GRANDE } })
        expect(r.status).toBe(413)
    })

    it('upgrade de WebSocket sem PIN ou com PIN errado e recusado com 401', async () => {
        expect(await upgrade('')).toBe(401)
        expect(await upgrade(`?pin=${pin === '0000' ? '1111' : '0000'}`)).toBe(401)
    })

    it('upgrade com PIN certo completa o handshake (101)', async () => {
        expect(await upgrade(`?pin=${pin}`)).toBe(101)
    })

    it('upgrade de pagina de terceiro (Origin estranho) e barrado mesmo com PIN certo', async () => {
        expect(await upgrade(`?pin=${pin}`, { Origin: 'http://evil.example' })).toBe(403)
    })

    it('Host de dominio (DNS rebinding) responde 421', async () => {
        const r = await pedir('/health', { headers: { Host: `evil.example:${port}` } })
        expect(r.status).toBe(421)
    })
})
