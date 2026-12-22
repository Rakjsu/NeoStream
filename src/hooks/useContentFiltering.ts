import { useState, useEffect, useSyncExternalStore } from 'react';
import { indexedDBCache } from '../services/indexedDBCache';
import { parentalService } from '../services/parentalService';
import { isKidsFriendly } from '../services/tmdb';
import { avisoDeBloqueio, checarClique, estadoDoPortao, resolverClassificacao } from '../services/checagemDoClique';
import { useLanguage } from '../services/languageService';

import { categoriasAdultas } from '../services/categoriasAdultas';
import {
    BLOCKED_CATEGORY_PATTERNS,
    isCategoryNameBlocked,
    isContentGateOff,
    criarFiltroDeItens,
    isItemVisibleUnderGate,
    normalizeContentName,
    contentKeysOf,
    shouldBlockAdultCategories,
} from '../services/contentGate';
import { aoMudarOCache, versaoDoCacheDeClassificacao } from '../services/versaoDoCacheDeClassificacao';
import { useFlashMessage } from './useFlashMessage';

// As regras puras mudaram de casa (services/contentGate) pra que o controle
// web possa aplicar as MESMAS; reexportadas aqui pelos consumidores antigos.
export { BLOCKED_CATEGORY_PATTERNS, isCategoryNameBlocked };

export type FilterableContentType = 'movie' | 'series';

interface UseContentFilteringOptions<T> {
    /** Content type ('movie' for VOD, 'series' for Series) */
    contentType: FilterableContentType;
    /** Whether the active profile is a Kids profile */
    isKidsProfile: boolean;
    /** Content list (so a identidade da lista nao recarrega mais as classificacoes: elas seguem a versao do cache, N152) */
    items: T[];
    /** Display name of an item (used for caching/hiding/normalization) */
    getItemName: (item: T) => string;
    /** Category ids an item belongs to */
    getItemCategoryIds: (item: T) => string[];
    /** Called when a clicked item passes the Kids/Parental checks */
    onAllowed: (item: T) => void;
}

const normalizeName = normalizeContentName;

/**
 * Kids-profile + Parental Control filtering and click-gating, generic over
 * content type (movies and series share the exact same flow).
 */
export function useContentFiltering<T>({
    contentType,
    isKidsProfile,
    getItemName,
    getItemCategoryIds,
    onAllowed
}: UseContentFilteringOptions<T>) {
    const [hiddenItems, setHiddenItems] = useState<Set<string>>(new Set());
    const [blockedCategoryIds, setBlockedCategoryIds] = useState<Set<string>>(new Set());
    const [categoriesFailed, setCategoriesFailed] = useState(false);
    // O filtro chega aos pedaços (ocultos, notas em cache, categorias), todos
    // depois da lista. Antes de o último chegar, o que será escondido ainda
    // passa em `isItemVisible`: a tela usa `filtroPronto` para esperar.
    const [ocultosCarregados, setOcultosCarregados] = useState(false);
    const [notasCarregadas, setNotasCarregadas] = useState(false);
    const [categoriasResolvidas, setCategoriasResolvidas] = useState(false);
    const [checkingItem, setCheckingItem] = useState<string | null>(null);
    const { message: blockMessage, show: avisarBloqueio } = useFlashMessage(3000);
    const [cachedRatings, setCachedRatings] = useState<Map<string, string | null>>(new Map());
    // O aviso de bloqueio saia em portugues pra quem usa o app em ingles ou
    // espanhol. A Home ja monta a MESMA frase por
    // t('home','notAvailableForProfile') (src/pages/Home.tsx) — esta era a
    // unica copia cravada dela no codigo.
    const { t } = useLanguage();

    // Load hidden items from IndexedDB on mount (for Kids profile)
    useEffect(() => {
        if (!isKidsProfile) return;

        const loadHiddenItems = async () => {
            try {
                const hidden = await indexedDBCache.getHiddenItems(contentType);
                setHiddenItems(new Set(hidden));
            } catch (erro) {
                // Refinamento: a falta dele não libera categoria nem trava a tela.
                console.error('Failed to load hidden items:', erro);
            } finally {
                setOcultosCarregados(true);
            }
        };
        loadHiddenItems();
    }, [isKidsProfile, contentType]);

    // Versao do cache de classificacoes: o efeito abaixo recarrega quando ELA
    // muda, nao a cada troca da lista de itens (N152).
    const versaoDoCache = useSyncExternalStore(aoMudarOCache, versaoDoCacheDeClassificacao);

    // Load cached ratings for parental control filtering
    useEffect(() => {
        // Efeito velho nao escreve por cima de um novo (troca de perfil/tipo).
        let cancelado = false;
        const loadCachedRatings = async () => {
            // No perfil infantil, o título liberado pelo responsável sai do
            // mapa: a classificação dele é o engano da TMDB, e o filtro de
            // classificação do parental o esconderia da grade mesmo liberado.
            const opcoes = { ignorarLiberados: isKidsProfile };
            try {
                const ratings = contentType === 'series'
                    ? await indexedDBCache.getAllCachedSeries(opcoes)
                    : await indexedDBCache.getAllCachedMovies(opcoes);
                if (!cancelado) setCachedRatings(ratings);
            } catch (erro) {
                console.error('Failed to load cached ratings:', erro);
            } finally {
                if (!cancelado) setNotasCarregadas(true);
            }
        };
        loadCachedRatings();
        return () => { cancelado = true; };
    }, [contentType, isKidsProfile, versaoDoCache]);

    // Fetch blocked category IDs for Kids profile OR Parental Control
    useEffect(() => {
        const fetchBlockedCategories = async () => {
            const parentalConfig = parentalService.getConfig();
            const shouldBlockCategories = shouldBlockAdultCategories({
                isKidsProfile,
                parentalEnabled: parentalConfig.enabled,
                blockAdultCategories: parentalConfig.blockAdultCategories,
                sessionUnlocked: parentalService.isSessionUnlocked(),
            });
            if (!shouldBlockCategories) {
                setBlockedCategoryIds(new Set());
                setCategoriesFailed(false);
                setCategoriasResolvidas(true);
                return;
            }
            try {
                setBlockedCategoryIds(await categoriasAdultas(contentType));
                setCategoriesFailed(false);
            } catch (err) {
                console.error('Failed to fetch categories for filter:', err);
                // Nao saber quais categorias sao adultas NAO libera a grade:
                // com filtro valendo, esconde tudo (como a Home ja faz).
                setCategoriesFailed(true);
            } finally {
                setCategoriasResolvidas(true);
            }
        };
        fetchBlockedCategories();
    }, [isKidsProfile, contentType]);

    // Kids/Parental portion of the grid filter (search/category filtering stays
    // in the page). A regra em si vive em contentGate — o controle web aplica
    // a MESMA função antes de mandar catálogo pro celular.
    const montarEntrada = () => {
        const parentalConfig = parentalService.getConfig();
        return {
            blockedCategoryIds,
            hiddenNames: hiddenItems,
            cachedRatings,
            isRatingBlocked: (rating: string) => parentalService.isContentBlocked(rating),
            state: {
                isKidsProfile,
                parentalEnabled: parentalConfig.enabled,
                blockAdultCategories: parentalConfig.blockAdultCategories,
                sessionUnlocked: parentalService.isSessionUnlocked(),
            },
        };
    };

    // Sem filtro valendo, pronto desde o primeiro render (nada a esperar, nada
    // muda para quem não usa). Com filtro, só depois dos três pedaços — falha
    // conta como chegada: a grade fica fechada (categoriesFailed), não girando.
    const filtroPronto = isContentGateOff(estadoDoPortao(isKidsProfile))
        || ((!isKidsProfile || ocultosCarregados) && notasCarregadas && categoriasResolvidas);

    // Sem saber quais categorias são adultas (falha no IPC) com o filtro
    // valendo, a grade fica fechada (N022) — nos dois caminhos.
    const isItemVisible = (item: T): boolean => {
        if (categoriesFailed) return false;
        return isItemVisibleUnderGate({
            ...montarEntrada(),
            categoryIds: getItemCategoryIds(item),
            name: getItemName(item),
        });
    };

    // Para o filter da grade: lê config parental e sessionStorage UMA vez e
    // memoriza a normalização do nome, em vez de repetir isso por item.
    const criarFiltroDeVisibilidade = (): ((item: T) => boolean) => {
        if (categoriesFailed) return () => false;
        const filtro = criarFiltroDeItens(montarEntrada());
        return item => filtro(getItemName(item), getItemCategoryIds(item));
    };

    // Handle content card click - check Kids filter and Parental Control, always cache for future use
    // `aoLiberar` troca o que acontece quando o título passa (padrão: abrir a
    // ficha). Existe para a troca de VERSÃO — na ficha e no player — responder
    // pela mesma checagem do card: outra versão é outro título do provedor
    // (nome, categoria e classificação próprios), não uma extensão do que abriu.
    const handleItemClick = async (item: T, aoLiberar: (item: T) => void = onAllowed): Promise<void> => {
        const name = getItemName(item);
        const normalizedName = normalizeName(name);

        // Check if already hidden for Kids profile
        if (isKidsProfile && contentKeysOf(name).some(chave => hiddenItems.has(chave))) {
            return;
        }

        // Lido no clique, não no render: o PIN pode ter destravado a sessão.
        const estado = estadoDoPortao(isKidsProfile);

        // If no restrictions, just open and cache in background
        if (isContentGateOff(estado)) {
            aoLiberar(item);

            // Background caching for cross-profile benefit
            (async () => {
                const { certification, daTmdb } = await resolverClassificacao(contentType, name);
                // Esconder é PERMANENTE e global (não há tela para
                // revisar por perfil), então só vale quando a TMDB de
                // fato classificou o título. Sem certificação — chave
                // vazia, título desconhecido, API fora — o item pode
                // ser bloqueado na hora, nunca apagado para sempre.
                if (daTmdb && certification && !isKidsFriendly(certification)) {
                    await indexedDBCache.hideItem(contentType, name);
                }
            })();
            return;
        }

        // Need to check rating - show loading
        setCheckingItem(name);
        try {
            // Infantil, parental e falha na consulta: a regra ÚNICA do clique.
            const veredicto = await checarClique(contentType, name, estado);
            // Update local cache for immediate filtering
            if (veredicto.daTmdb) setCachedRatings(prev => new Map(prev).set(normalizedName, veredicto.certification));
            if (veredicto.escondeu) setHiddenItems(prev => new Set(prev).add(normalizedName));
            if (veredicto.pode) aoLiberar(item);
            else avisarBloqueio(avisoDeBloqueio(t, name, veredicto));
        } finally {
            setCheckingItem(null);
        }
    };

    return {
        hiddenItems,
        blockedCategoryIds,
        categoriesFailed,
        filtroPronto,
        cachedRatings,
        checkingItem,
        blockMessage,
        isItemVisible,
        criarFiltroDeVisibilidade,
        handleItemClick
    };
}
