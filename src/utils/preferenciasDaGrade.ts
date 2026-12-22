import type { CatalogSort } from './catalogSort';

export type TelaDaGrade = 'vod' | 'series';

const ORDENACOES: readonly CatalogSort[] = ['recent', 'name', 'rating', 'mywatch'];

/** Categorias "de mentira" (nao sao ids do provedor) que o menu oferece. */
const CATEGORIAS_VIRTUAIS = ['', 'all', 'FAVORITES', 'CONTINUE_WATCHING', 'WATCHED', 'COMPLETED'];

/** Uma chave por tela e por perfil: a ordenacao de um perfil nao vaza para outro. */
export function chaveDaGrade(tela: TelaDaGrade, campo: 'sort' | 'category', perfilId: string | null | undefined): string {
    return `neostream_grid_${tela}_${campo}_${perfilId || 'default'}`;
}

/** Ordenacao lida do disco: so as quatro que existem, senao cai no padrao. */
export function validarOrdenacao(valor: unknown): CatalogSort | undefined {
    return typeof valor === 'string' && (ORDENACOES as readonly string[]).includes(valor)
        ? (valor as CatalogSort)
        : undefined;
}

/**
 * Categoria lida do disco. Texto curto e simples; no perfil infantil so
 * voltam as categorias "de mentira" (um id real pode ter virado categoria
 * bloqueada desde a ultima vez, e o infantil nao reabre nela).
 */
export function validarCategoria(valor: unknown, infantil: boolean): string | undefined {
    if (typeof valor !== 'string' || valor.length > 64) return undefined;
    if (CATEGORIAS_VIRTUAIS.includes(valor)) return valor;
    if (infantil) return undefined;
    return /^[\w.-]+$/.test(valor) ? valor : undefined;
}
