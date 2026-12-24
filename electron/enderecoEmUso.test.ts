import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
    JANELA_CONFIRMAR_RESERVA_MS,
    JANELA_VOLTA_AO_PRINCIPAL_MS,
    aoMudarDeEndereco,
    chaveDaLista,
    devoConfirmarReserva,
    devoTestarOPrincipal,
    enderecoDeReservaValido,
    enderecoEmUso,
    erroDeConexao,
    garantirEnderecoEmUso,
    registrarContatoBom,
    voltarAoPrincipalSePossivel,
    VALIDADE_DO_CONTATO_MS,
    JANELA_SONDA_DE_VOLTA_MS,
    esquecerEndereco,
    trocarParaReservaSePossivel,
    usandoReserva,
} from './enderecoEmUso'

const P = 'http://principal.exemplo:8080'
const R = 'http://reserva.exemplo:8080'
const chave = chaveDaLista(P, 'u')

beforeEach(() => esquecerEndereco())

describe('erroDeConexao: só falha do caminho até o servidor troca de endereço', () => {
    const rede = (code: string) => Object.assign(new Error(`connect ${code}`), { code })
    it.each(['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNABORTED', 'ECONNRESET', 'EAI_AGAIN'])('%s troca', (code) => {
        expect(erroDeConexao(rede(code))).toBe(true)
    })
    it('procura na cadeia de cause (o XtreamClient reembrulha)', () => {
        expect(erroDeConexao(new Error('Conexão recusada: x', { cause: rede('ECONNREFUSED') }))).toBe(true)
    })
    it('5xx e certificado inválido trocam', () => {
        expect(erroDeConexao(new Error('HTTP 502: Bad Gateway'))).toBe(true)
        expect(erroDeConexao(new Error('x', { cause: rede('CERT_HAS_EXPIRED') }))).toBe(true)
    })
    it('usuário/senha recusados, 401, 403, 404 e conteúdo vazio NÃO trocam', () => {
        expect(erroDeConexao(new Error('Usuário ou senha incorretos'))).toBe(false)
        expect(erroDeConexao(new Error('HTTP 401: Unauthorized'))).toBe(false)
        expect(erroDeConexao(new Error('HTTP 403: Forbidden'))).toBe(false)
        expect(erroDeConexao(new Error('HTTP 404: Not Found'))).toBe(false)
        expect(erroDeConexao(new Error('Resposta inválida do servidor - sem informações de usuário'))).toBe(false)
        expect(erroDeConexao(undefined)).toBe(false)
    })
})

describe('janelas', () => {
    it('confirmar a reserva: uma por janela, uma por vez, e só com reserva', () => {
        const base = { temReserva: true, usandoReserva: false, ultimaConfirmacaoDaReserva: 0, confirmacaoEmVoo: false, agora: JANELA_CONFIRMAR_RESERVA_MS }
        expect(devoConfirmarReserva(base)).toBe(true)
        expect(devoConfirmarReserva({ ...base, agora: JANELA_CONFIRMAR_RESERVA_MS - 1 })).toBe(false)
        expect(devoConfirmarReserva({ ...base, confirmacaoEmVoo: true })).toBe(false)
        expect(devoConfirmarReserva({ ...base, temReserva: false })).toBe(false)
        expect(devoConfirmarReserva({ ...base, usandoReserva: true })).toBe(false)
    })
    it('voltar ao principal: só em uso da reserva, a cada 10 min', () => {
        const base = { usandoReserva: true, ultimoTesteDoPrincipal: 0, testeEmVoo: false, agora: JANELA_VOLTA_AO_PRINCIPAL_MS }
        expect(JANELA_VOLTA_AO_PRINCIPAL_MS).toBe(600_000)
        expect(devoTestarOPrincipal(base)).toBe(true)
        expect(devoTestarOPrincipal({ ...base, agora: base.agora - 1 })).toBe(false)
        expect(devoTestarOPrincipal({ ...base, testeEmVoo: true })).toBe(false)
        expect(devoTestarOPrincipal({ ...base, usandoReserva: false })).toBe(false)
    })
})

describe('trocarParaReservaSePossivel', () => {
    it('reserva que responde: passa a ser usada e avisa uma vez', async () => {
        const sonda = vi.fn(async () => true)
        const ouvinte = vi.fn()
        const parar = aoMudarDeEndereco(ouvinte)
        expect(await trocarParaReservaSePossivel(chave, P, R, sonda, 100_000)).toBe(true)
        expect(sonda).toHaveBeenCalledWith(R)
        expect(usandoReserva(chave)).toBe(true)
        expect(enderecoEmUso(chave, P, R, sonda, 100_001)).toBe(R)
        expect(ouvinte).toHaveBeenCalledTimes(1)
        expect(ouvinte).toHaveBeenCalledWith({ principal: P, usandoReserva: true })
        parar()
    })
    it('reserva que também falha: fica no principal, e não tenta de novo na mesma janela', async () => {
        const sonda = vi.fn(async () => false)
        expect(await trocarParaReservaSePossivel(chave, P, R, sonda, 100_000)).toBe(false)
        expect(await trocarParaReservaSePossivel(chave, P, R, sonda, 100_000 + 1000)).toBe(false)
        expect(sonda).toHaveBeenCalledTimes(1)
        expect(enderecoEmUso(chave, P, R, sonda)).toBe(P)
        expect(await trocarParaReservaSePossivel(chave, P, R, sonda, 100_000 + JANELA_CONFIRMAR_RESERVA_MS)).toBe(false)
        expect(sonda).toHaveBeenCalledTimes(2)
    })
    it('só uma confirmação em voo: chamadas simultâneas dividem a mesma', async () => {
        let abrir!: (v: boolean) => void
        const sonda = vi.fn(() => new Promise<boolean>(r => { abrir = r }))
        const a = trocarParaReservaSePossivel(chave, P, R, sonda, 100_000)
        const b = trocarParaReservaSePossivel(chave, P, R, sonda, 100_000)
        abrir(true)
        expect(await Promise.all([a, b])).toEqual([true, true])
        expect(sonda).toHaveBeenCalledTimes(1)
    })
    it('sonda que lança conta como "não respondeu"', async () => {
        expect(await trocarParaReservaSePossivel(chave, P, R, async () => { throw new Error('x') }, 100_000)).toBe(false)
    })
    it('sem reserva cadastrada nunca sonda nada', async () => {
        const sonda = vi.fn(async () => true)
        expect(await trocarParaReservaSePossivel(chave, P, undefined, sonda, 100_000)).toBe(false)
        expect(enderecoEmUso(chave, P, undefined, sonda)).toBe(P)
        expect(sonda).not.toHaveBeenCalled()
    })
})

describe('voltar ao principal', () => {
    it('com a reserva em uso, a janela vencida testa o principal sem trocar na hora; só as próximas chamadas mudam', async () => {
        const sonda = vi.fn(async (e: string) => e === R)
        await trocarParaReservaSePossivel(chave, P, R, sonda, 100_000)
        sonda.mockClear()
        sonda.mockImplementation(async () => true)
        const ouvinte = vi.fn()
        const parar = aoMudarDeEndereco(ouvinte)

        // Antes da janela: nada é testado.
        expect(enderecoEmUso(chave, P, R, sonda, Date.now() + 1000)).toBe(R)
        expect(sonda).not.toHaveBeenCalled()

        // Janela vencida: devolve a reserva (o que toca não muda) e testa em segundo plano.
        const depois = Date.now() + JANELA_VOLTA_AO_PRINCIPAL_MS + 1000
        expect(enderecoEmUso(chave, P, R, sonda, depois)).toBe(R)
        expect(enderecoEmUso(chave, P, R, sonda, depois)).toBe(R)
        expect(sonda).toHaveBeenCalledTimes(1)
        expect(sonda).toHaveBeenCalledWith(P)
        await vi.waitFor(() => expect(usandoReserva(chave)).toBe(false))
        expect(enderecoEmUso(chave, P, R, sonda, depois + 1)).toBe(P)
        expect(ouvinte).toHaveBeenCalledWith({ principal: P, usandoReserva: false })
        parar()
    })
    it('principal ainda fora: continua na reserva', async () => {
        const sonda = vi.fn(async (e: string) => e === R)
        await trocarParaReservaSePossivel(chave, P, R, sonda, 100_000)
        const depois = Date.now() + JANELA_VOLTA_AO_PRINCIPAL_MS + 1000
        expect(enderecoEmUso(chave, P, R, sonda, depois)).toBe(R)
        await vi.waitFor(() => expect(sonda).toHaveBeenCalledWith(P))
        await Promise.resolve()
        expect(enderecoEmUso(chave, P, R, sonda, depois + 1)).toBe(R)
    })
})

describe('enderecoDeReservaValido', () => {
    it('só http/https, com host e de tamanho razoável', () => {
        expect(enderecoDeReservaValido('http://a.com:80')).toBe(true)
        expect(enderecoDeReservaValido('https://a.com')).toBe(true)
        expect(enderecoDeReservaValido('ftp://a.com')).toBe(false)
        expect(enderecoDeReservaValido('file:///etc/passwd')).toBe(false)
        expect(enderecoDeReservaValido('javascript:alert(1)')).toBe(false)
        expect(enderecoDeReservaValido('')).toBe(false)
        expect(enderecoDeReservaValido(42)).toBe(false)
        expect(enderecoDeReservaValido(`http://a.com/${'x'.repeat(3000)}`)).toBe(false)
    })
})


describe('garantirEnderecoEmUso', () => {
    it('sem reserva: resolve na hora e nunca chama a sonda', async () => {
        const sonda = vi.fn(async () => true)
        await garantirEnderecoEmUso(chave, P, undefined, sonda)
        expect(sonda).not.toHaveBeenCalled()
    })
    it('contato recente: não confere; velho: confere uma vez só para chamadas simultâneas', async () => {
        const sonda = vi.fn(async () => true)
        registrarContatoBom(chave, 1000)
        await garantirEnderecoEmUso(chave, P, R, sonda, 1000 + VALIDADE_DO_CONTATO_MS - 1)
        expect(sonda).not.toHaveBeenCalled()
        const agora = 1000 + VALIDADE_DO_CONTATO_MS + 1
        await Promise.all([garantirEnderecoEmUso(chave, P, R, sonda, agora), garantirEnderecoEmUso(chave, P, R, sonda, agora)])
        expect(sonda).toHaveBeenCalledTimes(1)
        expect(sonda).toHaveBeenCalledWith(P)
    })
    it('principal fora e reserva viva: passa para a reserva', async () => {
        await garantirEnderecoEmUso(chave, P, R, async (e) => e === R)
        expect(usandoReserva(chave)).toBe(true)
    })
    it('com a reserva em uso e o principal de volta: volta e avisa', async () => {
        const ouviu = vi.fn()
        const parar = aoMudarDeEndereco(ouviu)
        await garantirEnderecoEmUso(chave, P, R, async (e) => e === R)
        await garantirEnderecoEmUso(chave, P, R, async () => true, Date.now() + VALIDADE_DO_CONTATO_MS + 5)
        expect(usandoReserva(chave)).toBe(false)
        expect(ouviu).toHaveBeenLastCalledWith({ principal: P, usandoReserva: false })
        parar()
    })
    it('tudo fora: não trava a próxima abertura esperando de novo dentro da validade', async () => {
        const sonda = vi.fn(async () => false)
        await garantirEnderecoEmUso(chave, P, R, sonda)
        const chamadas = sonda.mock.calls.length
        await garantirEnderecoEmUso(chave, P, R, sonda)
        expect(sonda.mock.calls.length).toBe(chamadas)
    })
})

describe('voltarAoPrincipalSePossivel', () => {
    it('só uma sonda por janela curta e uma em voo', async () => {
        await trocarParaReservaSePossivel(chave, P, R, async () => true)
        let abrir!: (v: boolean) => void
        const sonda = vi.fn(() => new Promise<boolean>(r => { abrir = r }))
        const t = Date.now()
        const a = voltarAoPrincipalSePossivel(chave, P, sonda, t)
        const b = voltarAoPrincipalSePossivel(chave, P, sonda, t)
        abrir(false)
        expect(await a).toBe(false)
        expect(await b).toBe(false)
        expect(sonda).toHaveBeenCalledTimes(1)
        expect(await voltarAoPrincipalSePossivel(chave, P, sonda, t + 1)).toBe(false)
        expect(sonda).toHaveBeenCalledTimes(1)
        const ok = voltarAoPrincipalSePossivel(chave, P, async () => true, t + JANELA_SONDA_DE_VOLTA_MS + 1)
        expect(await ok).toBe(true)
        expect(usandoReserva(chave)).toBe(false)
    })
})

describe('sonda que termina depois de a lista ou a reserva mudar', () => {
    it('não troca nem avisa: o registro dela já foi esquecido', async () => {
        const avisos = vi.fn()
        const parar = aoMudarDeEndereco(avisos)
        let responder!: (v: boolean) => void
        const troca = trocarParaReservaSePossivel(chave, P, R, () => new Promise<boolean>(ok => { responder = ok }))
        esquecerEndereco(chave)
        responder(true)
        expect(await troca).toBe(false)
        expect(usandoReserva(chave)).toBe(false)
        expect(avisos).not.toHaveBeenCalled()
        parar()
    })
})
