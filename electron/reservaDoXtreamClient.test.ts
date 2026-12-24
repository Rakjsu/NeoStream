import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./certificatePolicy', () => ({
    isTlsCertificateError: () => false,
    getInvalidCertificateGuidance: () => 'cert',
    resolveProviderHttpsAgent: async () => undefined,
}))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./fetchRetry', () => ({ fetchWithRetry: async <T>(f: () => Promise<T>) => f() }))

const rede = vi.hoisted(() => ({
    pedidos: [] as string[],
    responder: ((): unknown => ({ status: 200, statusText: 'OK', data: {} })) as (url: string) => unknown,
}))
vi.mock('axios', () => ({
    default: {
        get: async (url: string) => {
            rede.pedidos.push(url)
            const r = rede.responder(url)
            if (r instanceof Error) throw r
            return r
        },
    },
}))

const { XtreamClient } = await import('./xtreamClient')
const { esquecerEndereco } = await import('./enderecoEmUso')

const P = 'http://principal.exemplo:8080'
const R = 'http://reserva.exemplo:8080'
const ok = { status: 200, statusText: 'OK', data: { user_info: { auth: 1 } } }
const erroRede = (code: string) => Object.assign(new Error(`connect ${code}`), { code, request: {} })
const hosts = () => rede.pedidos.map(u => new URL(u).host)

beforeEach(() => {
    rede.pedidos = []
    rede.responder = () => ok
    esquecerEndereco()
})

describe('XtreamClient com endereço reserva', () => {
    it('principal morto (porta fechada) e reserva viva: carrega pela reserva e monta a URL do canal nela', async () => {
        rede.responder = (url) => (url.startsWith(P) ? erroRede('ECONNREFUSED') : ok)
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await cliente.getLiveStreams()
        expect(hosts()).toEqual(['principal.exemplo:8080', 'reserva.exemplo:8080', 'reserva.exemplo:8080'])
        expect(cliente.getLiveStreamUrl(7)).toBe(`${R}/live/u/p/7.m3u8`)
        expect(cliente.getVodStreamUrl(1, 'mkv')).toBe(`${R}/movie/u/p/1.mkv`)
    })

    it('principal vivo: a reserva nunca é tocada', async () => {
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await cliente.getLiveStreams()
        await cliente.authenticate()
        expect(hosts().every(h => h === 'principal.exemplo:8080')).toBe(true)
        expect(cliente.getLiveStreamUrl(7)).toBe(`${P}/live/u/p/7.m3u8`)
    })

    it('usuário/senha recusados no principal NÃO trocam de endereço', async () => {
        rede.responder = () => ({ status: 200, statusText: 'OK', data: { user_info: { auth: 0 } } })
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await expect(cliente.authenticate()).rejects.toThrow('Usuário ou senha incorretos')
        expect(hosts().every(h => h === 'principal.exemplo:8080')).toBe(true)
    })

    it('404 do painel não troca', async () => {
        rede.responder = () => ({ status: 404, statusText: 'Not Found', data: '' })
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await expect(cliente.getLiveStreams()).rejects.toThrow('HTTP 404')
        expect(hosts().every(h => h === 'principal.exemplo:8080')).toBe(true)
    })

    it('5xx no principal troca, se a reserva responder', async () => {
        rede.responder = (url) => (url.startsWith(P) ? { status: 503, statusText: 'Unavailable', data: '' } : ok)
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await cliente.getLiveStreams()
        expect(hosts()).toContain('reserva.exemplo:8080')
        expect(cliente.getLiveStreamUrl(1).startsWith(R)).toBe(true)
    })

    it('reserva também fora: mostra o erro do PRINCIPAL e fica no principal', async () => {
        rede.responder = (url) => erroRede(url.startsWith(P) ? 'ECONNREFUSED' : 'ENOTFOUND')
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await expect(cliente.authenticate()).rejects.toThrow(/Conexão recusada: http:\/\/principal/)
        expect(cliente.getLiveStreamUrl(1).startsWith(P)).toBe(true)
        // Sem laço: dentro da janela não sonda a reserva de novo.
        const antes = rede.pedidos.length
        await expect(cliente.authenticate()).rejects.toThrow(/Conexão recusada/)
        expect(hosts().slice(antes).every(h => h === 'principal.exemplo:8080')).toBe(true)
    })

    it('sem reserva cadastrada: comportamento de sempre (um pedido, erro do principal)', async () => {
        rede.responder = () => erroRede('ECONNREFUSED')
        const cliente = new XtreamClient(P, 'u', 'p')
        await expect(cliente.getLiveStreams()).rejects.toThrow()
        expect(rede.pedidos).toHaveLength(1)
        expect(cliente.getLiveStreamUrl(3)).toBe(`${P}/live/u/p/3.m3u8`)
    })
})
