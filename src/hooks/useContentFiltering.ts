import { useState, useEffect } from 'react';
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
    shouldBlockAdultCategories,
} from '../services/contentGate';

// As regras puras mudaram de casa (services/contentGate) pra que o controle
// web possa aplicar as MESMAS; reexportadas aqui pelos consumidores antigos.
export { BLOCKED_CATEGORY_PATTERNS, isCategoryNameBlocked };

export type FilterableContentType = 'movie' | 'series';

interface UseContentFilteringOptions<T> {
    /** Content type ('movie' for VOD, 'series' for Series) */
    contentType: FilterableContentType;
    /** Whether the active profile is a Kids profile */
    isKidsProfile: boolean;
    /** Content list; cached ratings are reloaded when it changes */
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
    items,
    getItemName,
    getItemCategoryIds,
    onAllowed
}: UseContentFilteringOptions<T>) {
    const [hiddenItems, setHiddenItems] = useState<Set<string>>(new Set());
    const [blockedCategoryIds, setBlockedCategoryIds] = useState<Set<string>>(new Set());
    const [categoriesFailed, setCategoriesFailed] = useState(false);
    const [checkingItem, setCheckingItem] = useState<string | null>(null);
    const [blockMessage, setBlockMessage] = useState<string | null>(null);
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

    // Load hidden items from IndexedDB on mount (for Kids profile)
    useEffect(() => {
        if (!isKidsProfile) return;

        const loadHiddenItems = async () => {
            const hidden = await indexedDBCache.getHiddenItems(contentType);
            setHiddenItems(new Set(hidden));
        };
        loadHiddenItems();
    }, [isKidsProfile, contentType]);

    // Load cached ratings for parental control filtering
    useEffect(() => {
        const loadCachedRatings = async () => {
            // No perfil infantil, o título liberado pelo responsável sai do
            // mapa: a classificação dele é o engano da TMDB, e o filtro de
            // classificação do parental o esconderia da grade mesmo liberado.
            const opcoes = { ignorarLiberados: isKidsProfile };
            const ratings = contentType === 'series'
                ? await indexedDBCache.getAllCachedSeries(opcoes)
                : await indexedDBCache.getAllCachedMovies(opcoes);
            setCachedRatings(ratings);
        };
        loadCachedRatings();
    }, [items, contentType, isKidsProfile]);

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
    const handleItemClick = async (item: T): Promise<void> => {
        const name = getItemName(item);
        const normalizedName = normalizeName(name);

        // Check if already hidden for Kids profile
        if (isKidsProfile && hiddenItems.has(normalizedName)) {
            return;
        }

        // Get parental control config
        const parentalConfig = parentalService.getConfig();
        const isParentalActive = parentalConfig.enabled && !parentalService.isSessionUnlocked();

        // If no restrictions, just open and cache in background
        if (!isKidsProfile && !isParentalActive) {
            onAllowed(item);

            // Background caching for cross-profile benefit
            (async () => {
                const cached = await getCachedItem(name);
                if (!cached) {
                    const yearMatch = name.match(/\((\d{4})\)/);
                    const year = yearMatch ? yearMatch[1] : undefined;
                    const tmdbResult = await searchTmdb(name, year);
                    if (tmdbResult) {
                        await setCachedItem(
                            name,
                            tmdbResult.certification || null,
                            tmdbResult.genres?.map(g => g.name) || []
                        );
                        // Esconder é PERMANENTE e global (não há tela para
                        // revisar por perfil), então só vale quando a TMDB de
                        // fato classificou o título. Sem certificação — chave
                        // vazia, título desconhecido, API fora — o item pode
                        // ser bloqueado na hora, nunca apagado para sempre.
                        if (tmdbResult.certification && !isKidsFriendly(tmdbResult.certification)) {
                            await indexedDBCache.hideItem(contentType, name);
                        }
                    }
                }
            })();
            return;
        }

        // Need to check rating - show loading
        setCheckingItem(name);

        try {
            const cached = await getCachedItem(name);
            let certification: string | null = null;

            if (cached) {
                certification = cached.certification;
            } else {
                const yearMatch = name.match(/\((\d{4})\)/);
                const year = yearMatch ? yearMatch[1] : undefined;
                const tmdbResult = await searchTmdb(name, year);

                if (tmdbResult) {
                    certification = tmdbResult.certification || null;
                    await setCachedItem(
                        name,
                        certification,
                        tmdbResult.genres?.map(g => g.name) || []
                    );
                    // Update local cache for immediate filtering
                    setCachedRatings(prev => new Map(prev).set(normalizedName, certification));
                }
            }

            // Check Kids profile restriction
            if (isKidsProfile) {
                // Classificação infantil OU liberado pelo responsável (D115).
                if (await infantilPodeAbrir(contentType, name, certification)) {
                    onAllowed(item);
                } else {
                    setBlockMessage(`"${name}" ${t('home', 'notAvailableForProfile')}`);
                    // Mesma regra: sem classificação, bloqueia agora e pronto.
                    // Gravar o oculto aqui era o que apagava o catálogo do
                    // perfil infantil clique a clique quando faltava a chave
                    // da TMDB — e sem volta, porque a store é global e não
                    // havia como desfazer.
                    if (certification) {
                        await indexedDBCache.hideItem(contentType, name);
                        setHiddenItems(prev => new Set(prev).add(normalizedName));
                    }
                    setTimeout(() => setBlockMessage(null), 3000);
                }
                return;
            }

            // Check Parental Control restriction
            if (isParentalActive && certification) {
                if (parentalService.isContentBlocked(certification)) {
                    setBlockMessage(`"${name}" está bloqueado pelo controle parental (${certification})`);
                    setTimeout(() => setBlockMessage(null), 3000);
                    return;
                }
            }

            // Allow access
            onAllowed(item);
        } catch (error) {
            console.error(`Error checking ${contentType} rating:`, error);
            // Falha FECHADA: com filtro valendo, erro na checagem nao abre o
            // titulo. Sem filtro nenhum, abre como sempre.
            if (isKidsProfile || isParentalActive) {
                setBlockMessage(`"${name}" ${t('home', 'notAvailableForProfile')}`);
                setTimeout(() => setBlockMessage(null), 3000);
            } else {
                onAllowed(item);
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
