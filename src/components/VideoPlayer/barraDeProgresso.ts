/**
 * Teclado da barra de progresso do player (role="slider").
 *
 * As setas na barra buscam 5 s; Home/End vao ao comeco/fim. Quem decide se a
 * tecla foi tratada e o chamador: devolvendo `null`, a tecla segue o caminho
 * normal (atalhos globais do player).
 */
export const PASSO_DA_BARRA_SEGUNDOS = 5;

/** Novo tempo para a tecla, ou `null` se a barra nao trata essa tecla. */
export function tempoPorTeclaNaBarra(key: string, atual: number, duracao: number): number | null {
    if (!isFinite(duracao) || duracao <= 0) return null;
    const limitar = (valor: number) => Math.max(0, Math.min(duracao, valor));
    switch (key) {
        case 'ArrowLeft': return limitar(atual - PASSO_DA_BARRA_SEGUNDOS);
        case 'ArrowRight': return limitar(atual + PASSO_DA_BARRA_SEGUNDOS);
        case 'Home': return 0;
        case 'End': return duracao;
        default: return null;
    }
}

/** So vira slider quando ha duracao finita (ao vivo sem duracao nao). */
export function barraTemDuracao(duracao: number): boolean {
    return isFinite(duracao) && duracao > 0;
}
