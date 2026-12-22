/**
 * ⭐ Importar a watchlist do Trakt: casa cada título com UM item do catálogo.
 *
 * O casador antigo (`matchCatalogByTitles`, igualdade OU prefixo) importava
 * "Toy Story 2" para quem queria "Toy Story". Aqui a regra é a da ficha:
 * igualdade, ou nome do provedor que só pendura ruído (`resolveCatalogIds`).
 * E o que a Trakt sabe a mais desempata: id TMDB (quando o provedor o traz) e
 * ano. Na dúvida, não importa — item errado na lista é pior que item faltando.
 *
 * Custo: o catálogo é normalizado UMA vez por chamada (não por item da lista).
 */
import { normalizarTituloDoProvedor, resolveCatalogIds } from './personSearchHelpers';
import type { ItemDaWatchlistTrakt } from './traktService';

export interface ItemDoCatalogo { id: string; name: string; cover: string; tmdb_id?: string; release_date?: string; }

const ANO_ENTRE_PARENTESES = /[[(][^\])]*?(?<!\d)((?:19|20)\d{2})(?!\d)[^\])]*[\])]/;

/**
 * Ano do item: o do campo release_date do provedor, senão o escrito entre
 * parênteses/colchetes. Ano solto no nome NÃO conta: em "Blade Runner 2049",
 * "2001: Uma Odisseia no Espaço" e "1917" ele é o próprio título.
 */
function anoDoItem(item: ItemDoCatalogo): number | undefined {
    const doCampo = Number(item.release_date?.slice(0, 4));
    if (Number.isInteger(doCampo) && doCampo >= 1888) return doCampo;
    const doNome = ANO_ENTRE_PARENTESES.exec(item.name);
    return doNome ? Number(doNome[1]) : undefined;
}

/** Casa a watchlist (de um só tipo) com o catálogo; devolve o item do catálogo de cada achado. */
export function casarWatchlistComCatalogo(
    desejos: ItemDaWatchlistTrakt[],
    catalogo: ItemDoCatalogo[]
): ItemDoCatalogo[] {
    if (desejos.length === 0 || catalogo.length === 0) return [];
    const porId = new Map<string, ItemDoCatalogo>();
    const porTmdb = new Map<string, ItemDoCatalogo>();
    const porTitulo = new Map<string, ItemDoCatalogo[]>();
    const indicePrimeiro = new Map<string, string>();
    for (const item of catalogo) {
        if (!porId.has(item.id)) porId.set(item.id, item);
        const tmdb = Number(item.tmdb_id);
        if (Number.isInteger(tmdb) && tmdb > 0 && !porTmdb.has(String(tmdb))) porTmdb.set(String(tmdb), item);
        const chave = normalizarTituloDoProvedor(item.name);
        if (!chave) continue;
        const lista = porTitulo.get(chave);
        if (lista) lista.push(item); else { porTitulo.set(chave, [item]); indicePrimeiro.set(chave, item.id); }
    }

    const achados: ItemDoCatalogo[] = [];
    const jaUsados = new Set<string>();
    const guardar = (item: ItemDoCatalogo | undefined) => {
        if (item && !jaUsados.has(item.id)) { jaUsados.add(item.id); achados.push(item); }
    };

    /** Sem ano de um dos lados não dá pra negar; com os dois, vale ±1. */
    const anoCombina = (item: ItemDoCatalogo, year: number | undefined) => {
        const ano = anoDoItem(item);
        return year === undefined || ano === undefined || Math.abs(ano - year) <= 1;
    };

    for (const desejo of desejos) {
        // 1. id TMDB igual: é a mesma obra, sem depender do nome.
        const tmdbAchado = desejo.tmdb !== undefined ? porTmdb.get(String(desejo.tmdb)) : undefined;
        if (tmdbAchado) { guardar(tmdbAchado); continue; }

        const chave = normalizarTituloDoProvedor(desejo.title);
        if (!chave) continue;
        // 2. Nome igual. Vários com o mesmo nome (Duna 1984/2021): o ano decide;
        // item de ano diferente fica de fora, item sem ano conhecido passa.
        const iguais = porTitulo.get(chave);
        const compativeis = iguais?.filter(item => anoCombina(item, desejo.year)) ?? [];
        if (compativeis.length > 0) {
            // Entre os compatíveis, o de ano confirmado vence o de ano desconhecido.
            const confirmado = compativeis.find(item => desejo.year !== undefined && anoDoItem(item) !== undefined);
            guardar(confirmado ?? compativeis[0]);
            continue;
        }
        // 3. Nome do provedor com ruído pendurado ("4K", "2002 Dublado"). Se havia
        // nome igual, ele era de outro ano: "Dune (1984)" não esconde "Dune 2021 4K".
        const id = resolveCatalogIds(indicePrimeiro, [{
            title: desejo.title,
            release_date: desejo.year !== undefined ? `${desejo.year}-01-01` : undefined,
            ignorarIgual: iguais !== undefined,
        }])[0];
        const achado = id !== undefined ? porId.get(id) : undefined;
        if (achado && anoCombina(achado, desejo.year)) guardar(achado);
    }
    return achados;
}
