// @vitest-environment node
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Portal Stalker que redireciona, com o axios DE VERDADE.
 *
 * O MAC (Cookie) e o token (Authorization) são a identidade da caixa. O axios
 * 1.21 passou a apagar os dois em todo redirecionamento que muda de origem, e
 * "mudar de origem" inclui o portal cadastrado em http que manda para o próprio
 * https. Com o axios simulado, como no stalkerClient.test.ts, isso não aparece.
 *
 * Nada sai da máquina: as duas pontas (http e https) abrem conexão com o
 * servidor local, seja qual for o endereço pedido.
 */

const h = vi.hoisted(() => ({ httpsAgent: undefined as unknown }))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./certificatePolicy', () => ({ resolveProviderHttpsAgent: vi.fn(async () => h.httpsAgent) }))

import { StalkerClient, continuaNoPortal } from './stalkerClient'

interface Pedido { host: string; acao: string; cookie?: string; auth?: string }
let pedidos: Pedido[] = []
/** host → para onde ele manda (sem entrada = responde como portal). */
let desvios: Record<string, string> = {}

const servidor = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    // O caminho diz em que salto estamos: o servidor não enxerga http ou https.
    const alvo = desvios[url.pathname]
    if (alvo) {
        res.writeHead(301, { location: `${alvo}${url.search}` })
        res.end()
        return
    }
    const cookie = req.headers.cookie
    pedidos.push({
        host: req.headers.host ?? '',
        acao: url.searchParams.get('action') ?? '',
        cookie,
        auth: req.headers.authorization,
    })
    res.setHeader('content-type', 'application/json')
    // Portal de verdade: sem o MAC, não há token.
    res.end(JSON.stringify({ js: cookie?.includes('mac=') ? { token: 'tok' } : {} }))
})

beforeAll(async () => {
    await new Promise<void>(ok => servidor.listen(0, '127.0.0.1', ok))
    const porta = (servidor.address() as net.AddressInfo).port
    const ligar = () => net.connect(porta, '127.0.0.1')
    const agente = new https.Agent()
    ;(agente as unknown as { createConnection: unknown }).createConnection = ligar
    h.httpsAgent = agente
    vi.spyOn(http.globalAgent as unknown as { createConnection: () => net.Socket }, 'createConnection')
        .mockImplementation(ligar)
})

afterAll(async () => {
    vi.restoreAllMocks()
    servidor.closeAllConnections()
    await new Promise<void>(ok => servidor.close(() => ok()))
})

beforeEach(() => { pedidos = [] })
afterEach(() => { desvios = {} })

const MAC = '00:1A:79:00:00:01'

describe('Portal Stalker que redireciona', () => {
    it('http → https do mesmo portal: o MAC e o token chegam', async () => {
        desvios = { '/load.php': 'https://portal.teste/fim' }
        await expect(new StalkerClient('http://portal.teste/load.php', MAC).handshake()).resolves.toBe('tok')
        expect(pedidos.map(p => [p.acao, p.host, p.auth])).toEqual([
            ['handshake', 'portal.teste', undefined],
            ['get_profile', 'portal.teste', 'Bearer tok'],
        ])
        // Uma vez só: cabeçalho repetido chegaria emendado.
        expect(pedidos[1].cookie?.match(/mac=/g)).toHaveLength(1)
    })

    it('subdomínio do portal também recebe', async () => {
        desvios = { '/load.php': 'http://s1.portal.teste/fim' }
        await expect(new StalkerClient('http://portal.teste/load.php', MAC).handshake()).resolves.toBe('tok')
    })

    it('mesmo endereço, outro caminho: segue igual e sem cabeçalho repetido', async () => {
        desvios = { '/load.php': 'http://portal.teste/fim' }
        await expect(new StalkerClient('http://portal.teste/load.php', MAC).handshake()).resolves.toBe('tok')
        expect(pedidos[1].cookie?.match(/mac=/g)).toHaveLength(1)
        expect(pedidos[1].auth).toBe('Bearer tok')
    })

    it('outro domínio não recebe a identidade, nem num segundo salto dentro dele', async () => {
        desvios = { '/load.php': 'http://outro.teste/meio', '/meio': 'https://outro.teste/fim' }
        await expect(new StalkerClient('http://portal.teste/load.php', MAC).handshake()).rejects.toThrow('Portal não devolveu token')
        expect(pedidos).toEqual([{ host: 'outro.teste', acao: 'handshake', cookie: undefined, auth: undefined }])
    })

    it('portal https que cai para http não leva a identidade em aberto', async () => {
        desvios = { '/load.php': 'http://portal.teste/fim' }
        await expect(new StalkerClient('https://portal.teste/load.php', MAC).handshake()).rejects.toThrow('Portal não devolveu token')
        expect(pedidos[0].cookie).toBeUndefined()
    })
})

describe('continuaNoPortal', () => {
    it.each([
        ['http://p.tv/a', 'https://p.tv/b', true],
        ['http://p.tv:80/a', 'https://p.tv:443/b', true],
        ['http://p.tv/a', 'https://x.p.tv/b', true],
        ['http://p.tv/a', 'https://malp.tv/b', false],
        ['http://p.tv/a', 'https://p.tv.mal.com/b', false],
        ['http://p.tv:8080/a', 'http://p.tv:9090/b', false],
        ['https://p.tv/a', 'http://p.tv/b', false],
        ['http://p.tv/a', 'lixo', false],
    ])('%s → %s = %s', (de, para, esperado) => {
        expect(continuaNoPortal(de, para)).toBe(esperado)
    })
})
