import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('axios', () => ({ default: { get: h.get } }))
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./certificatePolicy', () => ({ resolveProviderHttpsAgent: vi.fn(async () => undefined) }))
// Sem espera real entre tentativas.
vi.mock('./fetchRetry', async () => {
    const real = await vi.importActual<typeof import('./fetchRetry')>('./fetchRetry')
    return { ...real, requestWithRetry: <T,>(fn: () => Promise<T>) => real.requestWithRetry(fn, { backoffMs: 0 }) }
})

import { StalkerClient, resolvePortal } from './stalkerClient'

const ok = (data: unknown) => Promise.resolve({ data })
const handshakeOk = (token = 'tok1') => ok({ js: { token } })
const chamadas = () => h.get.mock.calls.map(c => String(c[0]))
const auth = (i: number) => (h.get.mock.calls[i][1] as { headers: Record<string, string> }).headers.Authorization

let n = 0
/** URL/MAC unicos por teste: o cache de token e global do modulo. */
const novoCliente = () => new StalkerClient(`http://portal${++n}.test/stalker_portal/server/load.php`, `00:1A:79:00:00:${String(n).padStart(2, '0')}`)

beforeEach(() => {
    h.get.mockReset()
})

describe('StalkerClient.handshake', () => {
    it('devolve o token e registra o perfil com bearer', async () => {
        h.get.mockImplementation((url: string) => String(url).includes('action=handshake') ? handshakeOk('abc') : ok({ js: {} }))
        const token = await novoCliente().handshake()
        expect(token).toBe('abc')
        expect(chamadas().some(u => u.includes('action=get_profile'))).toBe(true)
        const i = chamadas().findIndex(u => u.includes('get_profile'))
        expect(auth(i)).toBe('Bearer abc')
    })

    it('manda o cookie com o MAC do cliente', async () => {
        h.get.mockImplementation(() => handshakeOk())
        const c = novoCliente()
        await c.handshake()
        const headers = (h.get.mock.calls[0][1] as { headers: Record<string, string> }).headers
        expect(headers.Cookie).toContain('mac=')
    })

    it('falha quando o portal nao devolve token', async () => {
        h.get.mockImplementation(() => ok({ js: {} }))
        await expect(novoCliente().handshake()).rejects.toThrow('Portal não devolveu token')
    })

    it('resposta que nao e JSON (html) tambem falha com mensagem clara', async () => {
        h.get.mockImplementation(() => ok('<html>login</html>'))
        await expect(novoCliente().handshake()).rejects.toThrow('Portal não devolveu token')
    })

    it('erro no get_profile nao e fatal', async () => {
        h.get.mockImplementation((url: string) =>
            String(url).includes('action=handshake') ? handshakeOk('t') : Promise.reject({ response: { status: 404 } }))
        await expect(novoCliente().handshake()).resolves.toBe('t')
    })
})

describe('StalkerClient: token e retentativa', () => {
    it('reaproveita o token em cache entre chamadas', async () => {
        h.get.mockImplementation((url: string) => {
            const u = String(url)
            if (u.includes('action=handshake')) return handshakeOk()
            if (u.includes('action=get_genres')) return ok({ js: [{ id: '1', title: 'Filmes' }] })
            return ok({ js: {} })
        })
        const c = novoCliente()
        await c.getGenres()
        await c.getGenres()
        expect(chamadas().filter(u => u.includes('action=handshake'))).toHaveLength(1)
    })

    it('token expirado: resposta vazia gera novo handshake e tenta de novo', async () => {
        let tokens = 0
        let generos = 0
        h.get.mockImplementation((url: string) => {
            const u = String(url)
            if (u.includes('action=handshake')) return handshakeOk(`t${++tokens}`)
            if (u.includes('action=get_genres')) {
                generos++
                return generos === 1 ? ok({ js: false }) : ok({ js: [{ id: '7', title: 'Series' }] })
            }
            return ok({ js: {} })
        })
        const r = await novoCliente().getGenres()
        expect(r).toEqual([{ id: '7', title: 'Series' }])
        expect(tokens).toBe(2)
        const ult = chamadas().map((u, i) => [u, i] as const).filter(([u]) => u.includes('get_genres')).pop()![1]
        expect(auth(ult)).toBe('Bearer t2')
    })

    it('token com mais de 10 minutos e renovado', async () => {
        let tokens = 0
        h.get.mockImplementation((url: string) => {
            const u = String(url)
            if (u.includes('action=handshake')) return handshakeOk(`t${++tokens}`)
            return ok({ js: [{ id: '1', title: 'A' }] })
        })
        const c = novoCliente()
        const agora = Date.now()
        const spy = vi.spyOn(Date, 'now').mockReturnValue(agora)
        try {
            await c.getGenres()
            spy.mockReturnValue(agora + 10 * 60 * 1000 + 1)
            await c.getGenres()
        } finally {
            spy.mockRestore()
        }
        expect(tokens).toBe(2)
    })

    it('duas respostas inesperadas viram erro', async () => {
        h.get.mockImplementation((url: string) =>
            String(url).includes('action=handshake') ? handshakeOk() : ok('sem json'))
        await expect(novoCliente().getGenres()).rejects.toThrow('Resposta inesperada do portal')
    })

    it('erro permanente 401 nao e repetido pelo retry de rede', async () => {
        h.get.mockImplementation((url: string) =>
            String(url).includes('action=handshake') ? handshakeOk() : Promise.reject({ response: { status: 401 } }))
        await expect(novoCliente().getGenres()).rejects.toMatchObject({ response: { status: 401 } })
        expect(chamadas().filter(u => u.includes('get_genres'))).toHaveLength(1)
    })

    it('falha transitoria de rede e repetida uma vez', async () => {
        let tentativas = 0
        h.get.mockImplementation((url: string) => {
            const u = String(url)
            if (u.includes('action=handshake')) return handshakeOk()
            if (u.includes('action=get_genres') && ++tentativas === 1) return Promise.reject(new Error('ECONNRESET'))
            return ok({ js: [{ id: '1', title: 'A' }] })
        })
        await expect(novoCliente().getGenres()).resolves.toHaveLength(1)
        expect(tentativas).toBe(2)
    })
})

describe('StalkerClient.createLink', () => {
    const setup = (createLink: () => Promise<unknown>) =>
        h.get.mockImplementation((url: string) => {
            const u = String(url)
            if (u.includes('action=handshake')) return handshakeOk()
            if (u.includes('action=create_link')) return createLink()
            return ok({ js: {} })
        })

    it('usa a URL devolvida por create_link', async () => {
        setup(() => ok({ js: { cmd: 'ffmpeg http://cdn.test/live/1.ts?token=zz' } }))
        expect(await novoCliente().createLink('ffrt http://x/ch/1')).toBe('http://cdn.test/live/1.ts?token=zz')
    })

    it('create_link quebrado cai na URL do proprio cmd', async () => {
        setup(() => Promise.reject({ response: { status: 404 } }))
        expect(await novoCliente().createLink('ffrt http://direto.test/ch/9')).toBe('http://direto.test/ch/9')
    })

    it('sem URL em lugar nenhum lanca erro', async () => {
        setup(() => Promise.reject({ response: { status: 404 } }))
        await expect(novoCliente().createLink('sem-url')).rejects.toThrow('Conteúdo sem URL reproduzível')
    })

    it('manda o numero do episodio em series', async () => {
        setup(() => ok({ js: { cmd: 'http://e.test/1.mp4' } }))
        await novoCliente().createLink('cmd123', 'vod', 4)
        const u = chamadas().find(c => c.includes('action=create_link'))!
        expect(new URL(u).searchParams.get('series')).toBe('4')
        expect(new URL(u).searchParams.get('type')).toBe('vod')
    })
})

describe('StalkerClient: catalogo paginado', () => {
    const itensDaPagina = (p: number, total: number, qtd: number) => ({
        js: {
            total_items: total,
            data: Array.from({ length: qtd }, (_, i) => ({ id: `${p}-${i}`, name: `Filme ${p}-${i}`, cmd: `c${p}-${i}` })),
        },
    })

    it('para quando a pagina vem sem itens e respeita maxItems', async () => {
        h.get.mockImplementation((url: string) => {
            const u = new URL(String(url))
            if (u.searchParams.get('action') === 'handshake') return handshakeOk()
            if (u.searchParams.get('action') === 'get_ordered_list') {
                const p = Number(u.searchParams.get('p'))
                return ok(itensDaPagina(p, 100, p <= 2 ? 10 : 0))
            }
            return ok({ js: {} })
        })
        const itens = await novoCliente().getVodItems(15)
        expect(itens).toHaveLength(15)
    })

    it('primeira pagina sem js termina sem lancar', async () => {
        h.get.mockImplementation((url: string) =>
            String(url).includes('action=handshake') ? handshakeOk() : ok('nada'))
        expect(await novoCliente().getVodItems()).toEqual([])
    })
})

describe('resolvePortal', () => {
    it('URL invalida', async () => {
        await expect(resolvePortal('http://', '00:1A:79:AA:BB:CC')).rejects.toThrow()
    })

    it('tenta os candidatos ate um responder o handshake', async () => {
        h.get.mockImplementation((url: string) => {
            const u = String(url)
            if (u.includes('action=handshake') && u.includes('/stalker_portal/server/load.php')) return handshakeOk('ok')
            if (u.includes('action=handshake')) return Promise.reject({ response: { status: 404 } })
            return ok({ js: {} })
        })
        const r = await resolvePortal('http://resolve.test/c/', '00:1A:79:AA:BB:01')
        expect(r.loadUrl).toContain('/stalker_portal/server/load.php')
        expect(r.client).toBeInstanceOf(StalkerClient)
    })

    it('nenhum endpoint responde: erro agregado com a ultima causa', async () => {
        h.get.mockImplementation(() => Promise.reject({ response: { status: 404 } }))
        await expect(resolvePortal('http://morto.test', '00:1A:79:AA:BB:02')).rejects.toThrow(/Nenhum endpoint do portal respondeu/)
    })
})
