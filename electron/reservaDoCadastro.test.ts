import { describe, it, expect, vi } from 'vitest'
import { prepararReserva } from './reservaDoCadastro'

const P = 'http://principal.exemplo:8080'

describe('prepararReserva', () => {
    it('arruma como o principal (espaço, host pelado, link da lista)', async () => {
        const testar = vi.fn(async () => true)
        expect(await prepararReserva(' reserva.exemplo:8080/get.php?username=a ', P, testar))
            .toEqual({ ok: true, reserva: 'http://reserva.exemplo:8080', foraDoAr: false })
        expect(testar).toHaveBeenCalledWith('http://reserva.exemplo:8080')
    })
    it('recusa o que não é http/https', async () => {
        expect(await prepararReserva('ftp://x.com', P, async () => true)).toEqual({ ok: false })
    })
    it('reserva fora do ar agora ainda salva, com aviso', async () => {
        expect(await prepararReserva('http://r.com', P, async () => false)).toEqual({ ok: true, reserva: 'http://r.com', foraDoAr: true })
    })
    it('vazia ou igual ao principal vira "sem reserva" e não testa nada', async () => {
        const testar = vi.fn(async () => true)
        expect(await prepararReserva('  ', P, testar)).toEqual({ ok: true, reserva: undefined, foraDoAr: false })
        expect(await prepararReserva(`${P}/`, P, testar)).toEqual({ ok: true, reserva: undefined, foraDoAr: false })
        expect(testar).not.toHaveBeenCalled()
    })
    it('reserva igual à já gravada não vai à rede', async () => {
        const testar = vi.fn(async () => false)
        expect(await prepararReserva('http://r.com', P, testar, 'http://r.com/'))
            .toEqual({ ok: true, reserva: 'http://r.com', foraDoAr: false })
        expect(testar).not.toHaveBeenCalled()
        // Mudou: testa.
        await prepararReserva('http://outra.com', P, testar, 'http://r.com')
        expect(testar).toHaveBeenCalledTimes(1)
    })
})
