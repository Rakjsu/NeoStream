/**
 * Versao do cache de classificacoes e ocultos (N152).
 *
 * Mora fora do indexedDBCache de proposito: quem so quer saber "mudou?" nao
 * precisa do banco (e os testes que trocam o indexedDBCache por um duble nao
 * perdem esta parte).
 */

let versao = 0;
const ouvintes = new Set<() => void>();

/** Sobe a cada gravacao no cache. */
export function versaoDoCacheDeClassificacao(): number {
    return versao;
}

/** Chamado pelo indexedDBCache depois de gravar: sobe a versao e avisa quem escuta. */
export function avisarMudancaNoCache(): void {
    versao += 1;
    ouvintes.forEach(ouvinte => ouvinte());
}

/** Escuta mudancas no cache. Devolve o cancelamento. */
export function aoMudarOCache(ouvinte: () => void): () => void {
    ouvintes.add(ouvinte);
    return () => { ouvintes.delete(ouvinte); };
}
