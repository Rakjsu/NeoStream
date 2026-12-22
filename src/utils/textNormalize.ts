/**
 * Normalizacao de texto num lugar so (N148).
 *
 * Antes cada arquivo tinha a sua copia (NFD + regex de acento), com tres
 * grafias da mesma regex. A base e sempre a mesma: minuscula, NFD e sem as
 * marcas de acento. As variantes abaixo so acrescentam o que cada uso precisa.
 */

/** Marcas combinantes que o NFD separa da letra (a unica grafia da regex). */
const MARCAS_DE_ACENTO = /[\u0300-\u036f]/g;

/** Tira so os acentos: "Ação" vira "Acao". Letras de outros alfabetos ficam. */
export function removerAcentos(texto: string): string {
    return texto.normalize('NFD').replace(MARCAS_DE_ACENTO, '');
}

/** Base: minuscula e sem acento. Pontuacao e outros alfabetos ficam como estao. */
export function normalizarBase(texto: string | number | null | undefined): string {
    return removerAcentos(String(texto ?? '').toLowerCase());
}

/** Base + so a-z e 0-9, o resto vira espaco (busca do catalogo e das recomendacoes). */
export function normalizarParaBusca(texto: string | number | null | undefined): string {
    return normalizarBase(texto).replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Chave de titulo: base + so letras e numeros de QUALQUER alfabeto (\p{L}\p{N}).
 * Titulo em japones, grego ou cirilico nao vira chave vazia e nao se mistura
 * com outro. Pontuacao some, espacos se juntam.
 */
export function normalizarChaveDeTitulo(texto: string | number | null | undefined): string {
    return normalizarBase(texto)
        .replace(/[^\p{L}\p{N}\s]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}
