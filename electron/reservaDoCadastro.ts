import { arrumarEnderecoDoProvedor } from './enderecoDoProvedor'
import { enderecoDeReservaValido } from './enderecoEmUso'

export type ReservaPreparada =
    | { ok: true; reserva: string | undefined; foraDoAr: boolean }
    | { ok: false }

/**
 * Endereço reserva que veio do formulário: arrumado pela MESMA função do
 * principal, recusado se não for http/https, e testado. Reserva que não
 * responde agora NÃO impede de salvar (`foraDoAr`): ela pode estar fora do ar
 * neste momento. Vazia, ou igual ao principal, vira "sem reserva".
 */
export async function prepararReserva(
    bruta: unknown,
    principal: string,
    testar: (endereco: string) => Promise<boolean>,
    /** Reserva já gravada: se não mudou, não vai à rede de novo. */
    atual?: string
): Promise<ReservaPreparada> {
    const arrumada = arrumarEnderecoDoProvedor(bruta)
    if (!arrumada) return { ok: true, reserva: undefined, foraDoAr: false }
    if (!enderecoDeReservaValido(arrumada)) return { ok: false }
    const semBarra = (u: string) => u.replace(/\/+$/, '')
    if (semBarra(arrumada) === semBarra(principal)) return { ok: true, reserva: undefined, foraDoAr: false }
    if (atual && semBarra(atual) === semBarra(arrumada)) return { ok: true, reserva: arrumada, foraDoAr: false }
    return { ok: true, reserva: arrumada, foraDoAr: !(await testar(arrumada)) }
}
