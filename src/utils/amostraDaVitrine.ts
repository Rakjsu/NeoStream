/**
 * Amostra dos posteres da vitrine (protetor de tela), N153.
 *
 * O catalogo de filmes chega inteiro por IPC (dezenas de milhares de linhas) e
 * o protetor so mostra 30 posteres. Antes o portao parental/infantil rodava em
 * TODAS as linhas so para depois pegar 30. Agora a amostra espalhada sai
 * primeiro (so de quem tem capa) e o portao roda apenas nos candidatos: o que
 * aparece na tela continua passando por ele, sem excecao.
 */

/** Quantos candidatos entram no portao para cada poster pedido (folga p/ os bloqueados). */
export const FOLGA_DE_CANDIDATOS = 3;

/**
 * Pega ate `quantos` itens espalhados pela lista, escolhendo so entre os que
 * `temCapa` aceita e so mostrando os que `passaNoPortao` aceita. `sortear`
 * devolve um numero em [0, 1) (injetavel nos testes).
 */
export function amostrarVitrine<T>(
    lista: readonly T[],
    quantos: number,
    temCapa: (item: T) => boolean,
    passaNoPortao: (item: T) => boolean,
    sortear: () => number = Math.random,
): T[] {
    const comCapa = lista.filter(temCapa);
    const alvo = quantos * FOLGA_DE_CANDIDATOS;
    const passo = Math.max(1, Math.floor(comCapa.length / alvo));
    const candidatos: T[] = [];
    for (let i = 0; i < comCapa.length && candidatos.length < alvo; i += passo) {
        const posicao = Math.min(comCapa.length - 1, i + Math.floor(sortear() * passo));
        candidatos.push(comCapa[posicao]);
    }

    const mostrados: T[] = [];
    for (const item of candidatos) {
        if (mostrados.length >= quantos) break;
        if (passaNoPortao(item)) mostrados.push(item);
    }
    return mostrados;
}
