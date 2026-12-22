/**
 * 🔒 Carrega o portão de VISIBILIDADE de filmes e séries (parental + infantil).
 *
 * As regras são puras e moram no contentGate; isto só busca o que elas pedem:
 * categorias adultas, ocultos e classificações em cache. Vale para toda tela
 * que lista título fora das grades (Home, favoritos, busca, ficha, celular).
 */
import { indexedDBCache } from './indexedDBCache';
import { parentalService } from './parentalService';
import { categoriasAdultas } from './categoriasAdultas';
import { criarFiltroDeItens, isContentGateOff, shouldBlockAdultCategories, type ContentGateState } from './contentGate';
import type { TipoDeTitulo } from './checagemDoClique';

/** O que o portão precisa saber sobre um item para julgá-lo. */
export interface ItemDoPortao {
    name: string;
    categoryIds: string[];
    kind: TipoDeTitulo;
}

export type FiltroDoCatalogo = (item: ItemDoPortao) => boolean;

const TUDO_PASSA: FiltroDoCatalogo = () => true;

/**
 * LANÇA quando não dá para saber quais categorias são adultas: quem chama
 * decide, e o certo é FECHAR (não saber não é liberar). Portão desligado não
 * custa nada: nenhum IPC, nenhuma leitura do IndexedDB. Tipo fora de `tipos`
 * nunca passa.
 */
export async function carregarPortaoDoCatalogo(
    estado: ContentGateState,
    tipos: readonly TipoDeTitulo[] = ['movie', 'series']
): Promise<FiltroDoCatalogo> {
    if (isContentGateOff(estado)) return TUDO_PASSA;

    // Ocultos e notas em cache são refinamentos: a falta deles não libera uma
    // categoria inteira, então caem pro vazio.
    const semErro = <T,>(p: Promise<T>, vazio: T) => p.catch(() => vazio);
    // Perfil infantil: o liberado pelo responsável não é escondido pela
    // classificação errada da TMDB (D115).
    const opcoes = { ignorarLiberados: estado.isKidsProfile };
    const filtros = new Map(await Promise.all(tipos.map(async tipo => {
        const [blockedCategoryIds, ocultos, cachedRatings] = await Promise.all([
            shouldBlockAdultCategories(estado) ? categoriasAdultas(tipo) : Promise.resolve(new Set<string>()),
            estado.isKidsProfile ? semErro(indexedDBCache.getHiddenItems(tipo), [] as string[]) : Promise.resolve([] as string[]),
            semErro(
                tipo === 'series' ? indexedDBCache.getAllCachedSeries(opcoes) : indexedDBCache.getAllCachedMovies(opcoes),
                new Map<string, string | null>()
            ),
        ]);
        return [tipo, criarFiltroDeItens({
            blockedCategoryIds,
            hiddenNames: new Set(ocultos),
            cachedRatings,
            isRatingBlocked: rating => parentalService.isContentBlocked(rating),
            state: estado,
        })] as const;
    })));
    return item => filtros.get(item.kind)?.(item.name, item.categoryIds) ?? false;
}
