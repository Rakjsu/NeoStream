import { useState, useEffect, useSyncExternalStore } from 'react';
import { indexedDBCache } from '../services/indexedDBCache';
import { parentalService } from '../services/parentalService';
import { searchMovieByName, searchSeriesByName, isKidsFriendly } from '../services/tmdb';
import { infantilPodeAbrir } from '../services/liberacaoInfantil';
import { useLanguage } from '../services/languageService';

import { categoriasAdultas } from '../services/categoriasAdultas';
import {
    BLOCKED_CATEGORY_PATTERNS,
    isCategoryNameBlocked,
    criarFiltroDeItens,
    isItemVisibleUnderGate,
    normalizeContentName,
    contentKeysOf,
    shouldBlockAdultCategories,
} from '../services/contentGate';
import { aoMudarOCache, versaoDoCacheDeClassificacao } from '../services/versaoDoCacheDeClassificacao';
import { yearOf } from '../utils/catalogFilter';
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
    const [checkingItem, setCheckingItem] = useState<string | null>(null);
    const { message: blockMessage, show: avisarBloqueio } = useFlashMessage(3000);
    const [cachedRatings, setCachedRatings] = useState<Map<string, string | null>>(new Map());
    // O aviso de bloqueio saia em portugues pra quem usa o app em ingles ou
    // espanhol. A Home ja monta a MESMA frase por
    // t('home','notAvailableForProfile') (src/pages/Home.tsx) — esta era a
    // unica copia cravada dela no codigo.
    const { t } = useLanguage();

    const getCachedItem = (name: string) => contentType === 'series'
        ? indexedDBCache.getCachedSeries(name)
        : indexedDBCache.getCachedMovie(name);

    const setCachedItem = (name: string, certification: string | null, genres: string[]) => contentType === 'series'
        ? indexedDBCache.setCacheSeries(name, certification, genres)
        : indexedDBCache.setCacheMovie(name, certification, genres);

    const searchTmdb = contentType === 'series' ? searchSeriesByName : searchMovieByName;

    /**
     * Classificacao do titulo: cache primeiro; sem cache, TMDB (com o ano do
     * nome, via yearOf) e grava no cache. Os dois caminhos do clique usavam
     * a mesma sequencia, cada um com a sua regex de ano (N105).
     * `daTmdb` so e true quando a TMDB respondeu agora (e o cache foi gravado).
     */
    const resolverClassificacao = async (name: string): Promise<{ certification: string | null; daTmdb: boolean }> => {
        const cached = await getCachedItem(name);
        if (cached) return { certification: cached.certification, daTmdb: false };

        const ano = yearOf({ name });
        const tmdbResult = await searchTmdb(name, ano === null ? undefined : String(ano));
        if (!tmdbResult) return { certification: null, daTmdb: false };

        const certification = tmdbResult.certification || null;
        await setCachedItem(name, certification, tmdbResult.genres?.map(g => g.name) || []);
        return { certification, daTmdb: true };
    };

    // Load hidden items from IndexedDB on mount (for Kids profile)
    useEffect(() => {
        if (!isKidsProfile) return;

        const loadHiddenItems = async () => {
            const hidden = await indexedDBCache.getHiddenItems(contentType);
            setHiddenItems(new Set(hidden));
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
            const ratings = contentType === 'series'
                ? await indexedDBCache.getAllCachedSeries(opcoes)
                : await indexedDBCache.getAllCachedMovies(opcoes);
            if (!cancelado) setCachedRatings(ratings);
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

        // Get parental control config
        const parentalConfig = parentalService.getConfig();
        const isParentalActive = parentalConfig.enabled && !parentalService.isSessionUnlocked();

        // If no restrictions, just open and cache in background
        if (!isKidsProfile && !isParentalActive) {
            aoLiberar(item);

            // Background caching for cross-profile benefit
            (async () => {
                const { certification, daTmdb } = await resolverClassificacao(name);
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
            const { certification, daTmdb } = await resolverClassificacao(name);
            // Update local cache for immediate filtering
            if (daTmdb) setCachedRatings(prev => new Map(prev).set(normalizedName, certification));

            // Check Kids profile restriction
            if (isKidsProfile) {
                // Classificação infantil OU liberado pelo responsável (D115).
                if (await infantilPodeAbrir(contentType, name, certification)) {
                    aoLiberar(item);
                } else {
                    avisarBloqueio(`"${name}" ${t('home', 'notAvailableForProfile')}`);
                    // Mesma regra: sem classificação, bloqueia agora e pronto.
                    // Gravar o oculto aqui era o que apagava o catálogo do
                    // perfil infantil clique a clique quando faltava a chave
                    // da TMDB — e sem volta, porque a store é global e não
                    // havia como desfazer.
                    if (certification) {
                        await indexedDBCache.hideItem(contentType, name);
                        setHiddenItems(prev => new Set(prev).add(normalizedName));
                    }
                }
                return;
            }

            // Check Parental Control restriction
            if (isParentalActive && certification) {
                if (parentalService.isContentBlocked(certification)) {
                    avisarBloqueio(t('home', 'blockedByParental').replace('{name}', () => name).replace('{rating}', () => certification));
                    return;
                }
            }

            // Allow access
            aoLiberar(item);
        } catch (error) {
            console.error(`Error checking ${contentType} rating:`, error);
            // Falha FECHADA: com filtro valendo, erro na checagem nao abre o
            // titulo. Sem filtro nenhum, abre como sempre.
            if (isKidsProfile || isParentalActive) {
                avisarBloqueio(`"${name}" ${t('home', 'notAvailableForProfile')}`);
            } else {
                aoLiberar(item);
            }
        } finally {
            setCheckingItem(null);
        }
    };

    return {
        hiddenItems,
        blockedCategoryIds,
        categoriesFailed,
        cachedRatings,
        checkingItem,
        blockMessage,
        isItemVisible,
        criarFiltroDeVisibilidade,
        handleItemClick
    };
}
