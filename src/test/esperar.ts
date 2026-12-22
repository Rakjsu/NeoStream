import { act } from 'react'

/**
 * Espera de testes de componente: gira o relogio dentro do `act` ate a
 * condicao valer. Ajuda so dos testes (nenhum codigo do app importa daqui).
 */

/** Prazo de relogio (limiteMs), de 10 em 10 ms. */
export async function esperar(condicao: () => boolean, oQue: string, limiteMs = 3000) {
    const inicio = Date.now()
    while (!condicao()) {
        if (Date.now() - inicio > limiteMs) throw new Error(`nunca aconteceu: ${oQue}`)
        await act(async () => { await new Promise(r => setTimeout(r, 10)) })
    }
}

/** Ate 200 voltas de 5 ms. */
export async function esperarAte(cond: () => boolean, oQue: string) {
    for (let i = 0; i < 200; i++) {
        if (cond()) return;
        await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    }
    throw new Error(`esperei demais: ${oQue}`);
}
