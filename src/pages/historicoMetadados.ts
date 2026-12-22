/**
 * Indice (id -> item) so com o que o Historico precisa.
 *
 * O catalogo do provedor pode ter dezenas de milhares de titulos e o
 * Historico mostra poucas entradas: guardar o catalogo inteiro num Map no
 * estado era memoria e trabalho a toa. Aqui entra so quem esta no historico.
 */
export function indexarSoOsDoHistorico<T>(
    catalogo: readonly T[],
    idDe: (item: T) => string | number,
    idsDoHistorico: ReadonlySet<string>,
): Map<string, T> {
    const mapa = new Map<string, T>();
    if (idsDoHistorico.size === 0) return mapa;
    for (const item of catalogo) {
        const id = String(idDe(item));
        if (idsDoHistorico.has(id)) mapa.set(id, item);
    }
    return mapa;
}
