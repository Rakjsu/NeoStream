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

const { XtreamClient, garantirEndereco, urlNoOutroEndereco, conferirEnderecoAposFalha } = await import('./xtreamClient')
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
        // ação no principal, conferência do principal (ele mesmo morto), conferência da reserva, ação na reserva
        expect(hosts()).toEqual(['principal.exemplo:8080', 'principal.exemplo:8080', 'reserva.exemplo:8080', 'reserva.exemplo:8080'])
        expect(cliente.getLiveStreamUrl(7)).toBe(`${R}/live/u/p/7.m3u8`)
        expect(cliente.getVodStreamUrl(1, 'mkv')).toBe(`${R}/movie/u/p/1.mkv`)
    })

    it('os dois fora do ar: pedidos simultâneos dividem a conferência, e os seguintes nem conferem', async () => {
        rede.responder = () => erroRede('ECONNREFUSED')
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await Promise.allSettled([1, 2, 3, 4].map(() => cliente.getLiveStreams()))
        // 4 ações + 1 conferência do principal + 1 da reserva
        expect(rede.pedidos).toHaveLength(6)
        await expect(cliente.getLiveStreams()).rejects.toThrow()
        expect(rede.pedidos).toHaveLength(7)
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

const conta = (reserveUrl: string | null = R) => ({ url: P, username: 'u', password: 'p', reserveUrl: reserveUrl ?? undefined })
const daAcao = (url: string) => url.includes('action=')
const principalMorto = (url: string) => (url.startsWith(P) ? erroRede('ECONNREFUSED') : ok)

describe('troca só quando o principal realmente não responde', () => {
    it('5xx numa ação com o principal autenticando bem: erro volta, nada troca', async () => {
        rede.responder = (url) => (url.startsWith(P) && daAcao(url) ? { status: 503, statusText: 'Unavailable', data: '' } : ok)
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await expect(cliente.getLiveStreams()).rejects.toThrow('HTTP 503')
        expect(hosts().every(h => h === 'principal.exemplo:8080')).toBe(true)
        expect(cliente.getLiveStreamUrl(1).startsWith(P)).toBe(true)
    })

    it('com a reserva em uso, se ela cai por conexão e o principal voltou: repete no principal', async () => {
        rede.responder = principalMorto
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await cliente.getLiveStreams()
        expect(cliente.getLiveStreamUrl(1).startsWith(R)).toBe(true)
        // Agora o principal voltou e a reserva morreu.
        rede.pedidos = []
        rede.responder = (url) => (url.startsWith(R) ? erroRede('ECONNREFUSED') : ok)
        await cliente.getLiveStreams()
        expect(hosts()).toEqual(['reserva.exemplo:8080', 'principal.exemplo:8080', 'principal.exemplo:8080'])
        expect(cliente.getLiveStreamUrl(1).startsWith(P)).toBe(true)
    })

    it('a falha de conexão do EPG pede a conferência e troca quando o principal morreu', async () => {
        rede.responder = principalMorto
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await conferirEnderecoAposFalha(conta(), erroRede('ETIMEDOUT'))
        expect(cliente.getLiveStreamUrl(1).startsWith(R)).toBe(true)
    })
})

describe('garantirEndereco: tocar com o catálogo em cache', () => {
    it('sem reserva cadastrada: nenhuma rede', async () => {
        await garantirEndereco(conta(null))
        expect(rede.pedidos).toHaveLength(0)
    })

    it('principal morto e reserva viva: a URL do canal sai da reserva', async () => {
        rede.responder = principalMorto
        await garantirEndereco(conta())
        expect(new XtreamClient(P, 'u', 'p', R).getLiveStreamUrl(9)).toBe(`${R}/live/u/p/9.m3u8`)
    })

    it('principal vivo: fica nele; chamadas simultâneas dividem uma conferência e a seguinte (contato fresco) não vai à rede', async () => {
        await Promise.all([garantirEndereco(conta()), garantirEndereco(conta()), garantirEndereco(conta())])
        expect(rede.pedidos).toHaveLength(1)
        await garantirEndereco(conta())
        expect(rede.pedidos).toHaveLength(1)
        expect(new XtreamClient(P, 'u', 'p', R).getLiveStreamUrl(9).startsWith(P)).toBe(true)
    })

    it('contato bom de um pedido do cliente renova o relógio', async () => {
        const cliente = new XtreamClient(P, 'u', 'p', R)
        await cliente.getLiveStreams()
        const antes = rede.pedidos.length
        await garantirEndereco(conta())
        expect(rede.pedidos).toHaveLength(antes)
    })
})

describe('urlNoOutroEndereco: vídeo aberto quando o principal cai', () => {
    const url = `${P}/live/u/p/5.m3u8`

    it('principal sem resposta e reserva viva: devolve a MESMA URL no outro endereço', async () => {
        rede.responder = principalMorto
        expect(await urlNoOutroEndereco(conta(), url)).toBe(`${R}/live/u/p/5.m3u8`)
    })

    it('principal ainda responde: a falha era do stream, não troca', async () => {
        expect(await urlNoOutroEndereco(conta(), url)).toBeNull()
        expect(new XtreamClient(P, 'u', 'p', R).getLiveStreamUrl(1).startsWith(P)).toBe(true)
    })

    it('sem reserva, ou URL de outro host: nada, sem rede', async () => {
        expect(await urlNoOutroEndereco(conta(null), url)).toBeNull()
        expect(await urlNoOutroEndereco(conta(), 'http://outro.exemplo/live/u/p/5.m3u8')).toBeNull()
        expect(rede.pedidos).toHaveLength(0)
    })

    it('reserva também morta: null e continua no principal', async () => {
        rede.responder = () => erroRede('ECONNREFUSED')
        expect(await urlNoOutroEndereco(conta(), url)).toBeNull()
    })
})
