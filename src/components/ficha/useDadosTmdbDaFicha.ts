import { useState, useEffect, useMemo, useRef } from 'react';
import { resolveCatalogIds } from '../../services/personSearchHelpers';
import { getCatalogTitleIndex, getCatalogTitleIndexFiltrado, type CatalogTitleIndex } from '../../services/catalogTitleIndex';
import { profileService } from '../../services/profileService';
import { estadoDoPortao } from '../../services/checagemDoClique';
import { isContentGateOff } from '../../services/contentGate';
import { carregarPortaoDoCatalogo } from '../../services/portaoDoCatalogo';
import { resolveSeriesDetails, resolveMovieDetails, fetchMovieTrailer, fetchSeriesTrailer, fetchCollection, fetchSimilarByTmdbId, fetchCastByTmdbId, type TMDBSeriesDetails, type TMDBMovieDetails, type TMDBCollection, type TMDBSimilarItem, type TMDBCastMember } from '../../services/tmdb';
import type { DadosDoConteudo } from './fichaCompartilhado';

/**
 * Tudo que a ficha busca no TMDB e no índice do catálogo: detalhes, franquia,
 * parecidos, elenco, filmografia e o trailer. Só carrega enquanto a ficha está montada.
 */
export function useDadosTmdbDaFicha(contentType: 'series' | 'movie', contentData: DadosDoConteudo) {
    const [tmdbData, setTmdbData] = useState<TMDBSeriesDetails | TMDBMovieDetails | null>(null);
    // 🎬 Coleção (franquia) do filme e títulos parecidos, ambos via TMDB.
    const [collection, setCollection] = useState<TMDBCollection | null>(null);
    const [similar, setSimilar] = useState<TMDBSimilarItem[]>([]);
    const [castList, setCastList] = useState<TMDBCastMember[]>([]);
    const [filmography, setFilmography] = useState<{ name: string; items: TMDBSimilarItem[] } | null>(null);
    // 🔗 Índice do catálogo (título normalizado → id) pra cruzar Parecidos,
    // filmografia e franquia: só é clicável o que EXISTE no app, e o clique
    // abre a ficha.
    const [catalogIndex, setCatalogIndex] = useState<CatalogTitleIndex | null>(null);
    const [trailerUrl, setTrailerUrl] = useState<string | null>(null);
    const pedidoFiltrado = useRef<Promise<CatalogTitleIndex> | null>(null);

    // Carrega o índice quando as seções TMDB aparecem. O índice é cache de
    // MÓDULO (catalogTitleIndex): o modal é remontado a cada ficha aberta, e
    // montá-lo aqui fazia o catálogo INTEIRO atravessar o IPC toda vez.
    // A franquia conta como seção: sem ela aqui, uma ficha com coleção e sem
    // nenhum "Parecido" nunca pedia o índice e o rail da coleção não abria nada.
    const hasCollectionRail = contentType === 'movie' && !!collection && collection.parts.length > 1;
    useEffect(() => {
        if (catalogIndex) return;
        if (similar.length === 0 && !filmography && !hasCollectionRail) return;
        let cancelled = false;
        // 🔒 Com filtro valendo, o índice só conhece o que o portão deixa ver:
        // título escondido não vira botão com capa em Parecidos, Filmografia ou
        // Franquia. Se o portão não carrega, FECHA (sem índice, sem rail). Sem
        // filtro, o caminho é o de sempre: nada a mais é lido nem esperado.
        const estado = estadoDoPortao(profileService.getActiveProfile()?.isKids || false);
        // As seções chegam uma a uma e este efeito roda a cada uma: o índice
        // filtrado (o catálogo inteiro passa pelo portão) é montado uma vez só
        // por ficha.
        pedidoFiltrado.current ??= isContentGateOff(estado) ? null : carregarPortaoDoCatalogo(estado).then(getCatalogTitleIndexFiltrado);
        void (pedidoFiltrado.current ?? getCatalogTitleIndex())
            .then(index => { if (!cancelled) setCatalogIndex(index); })
            .catch(() => { pedidoFiltrado.current = null; /* sem índice os rails TMDB só não ficam clicáveis */ });
        return () => { cancelled = true; };
    }, [catalogIndex, similar.length, filmography, hasCollectionRail]);

    // Parecidos: filme cruza com o catálogo de filmes; série com o de séries.
    // Os três rails usam o mesmo casador (resolveCatalogIds): o provedor lista
    // "Oppenheimer 2023 Dublado", e igualdade exata deixava o rail vazio. O
    // ano do TMDB vai junto, pra um remake não abrir a outra obra.
    const similarInCatalog = useMemo(() => {
        if (!catalogIndex) return [];
        const index = contentType === 'movie' ? catalogIndex.vod : catalogIndex.series;
        const ids = resolveCatalogIds(index, similar);
        return similar
            .map((item, i) => ({ item, catalogId: ids[i] }))
            .filter((entry): entry is { item: TMDBSimilarItem; catalogId: string } => !!entry.catalogId);
    }, [catalogIndex, contentType, similar]);

    // Filmografia da pessoa: sempre filmes.
    const filmographyInCatalog = useMemo(() => {
        if (!catalogIndex || !filmography) return [];
        const ids = resolveCatalogIds(catalogIndex.vod, filmography.items);
        return filmography.items
            .map((item, i) => ({ item, catalogId: ids[i] }))
            .filter((entry): entry is { item: TMDBSimilarItem; catalogId: string } => !!entry.catalogId);
    }, [catalogIndex, filmography]);

    // Franquia: parte da coleção TMDB → id do filme no catálogo (sempre VOD).
    // Diferente dos Parecidos, as partes que não existem no app continuam no
    // rail (a franquia inteira dá contexto) — só não abrem nada.
    const collectionInCatalog = useMemo(() => {
        const byPart = new Map<number, string>();
        if (!catalogIndex || !collection) return byPart;
        const ids = resolveCatalogIds(catalogIndex.vod, collection.parts);
        collection.parts.forEach((part, i) => {
            const catalogId = ids[i];
            if (catalogId) byPart.set(part.id, catalogId);
        });
        return byPart;
    }, [catalogIndex, collection]);
    // Só dá pra dizer "não está no catálogo" com um índice de filmes de
    // verdade: provedor fora do ar devolve os Maps vazios (sem erro).
    const collectionIndexKnown = !!catalogIndex && (catalogIndex.vod.size > 0 || !!catalogIndex.vodConhecido);

    // Fetch TMDB data for extra info
    useEffect(() => {
        if (!contentData.name) return;

        const yearMatch = contentData.name.match(/\((\d{4})\)/);
        const year = yearMatch ? yearMatch[1] : undefined;

        if (contentType === 'series') {
            resolveSeriesDetails(contentData.tmdb_id, contentData.name, year)
                .then(data => setTmdbData(data))
                .catch(() => setTmdbData(null));
        } else {
            resolveMovieDetails(contentData.tmdb_id, contentData.name, year)
                .then(data => setTmdbData(data))
                .catch(() => setTmdbData(null));
        }
    }, [contentData.name, contentData.tmdb_id, contentType]);

    // 🎬 Coleção + similares: dependem do id TMDB resolvido pela busca acima.
    useEffect(() => {
        const tmdbId = tmdbData?.id;
        if (!tmdbId) {
            queueMicrotask(() => { setCollection(null); setSimilar([]); setCastList([]); setFilmography(null); });
            return;
        }
        let cancelled = false;
        const collectionRef = contentType === 'movie'
            ? (tmdbData as TMDBMovieDetails).belongs_to_collection
            : null;
        if (collectionRef?.id) {
            void fetchCollection(String(collectionRef.id)).then(result => {
                if (!cancelled) setCollection(result);
            });
        } else {
            queueMicrotask(() => setCollection(null));
        }
        void fetchSimilarByTmdbId(String(tmdbId), contentType).then(result => {
            if (!cancelled) setSimilar(result);
        });
        // 🎭 Elenco clicável (filmografia): mesma vida do rail de similares.
        queueMicrotask(() => setFilmography(null));
        void fetchCastByTmdbId(String(tmdbId), contentType).then(result => {
            if (!cancelled) setCastList(result);
        });
        return () => { cancelled = true; };
    }, [tmdbData, contentType]);

    // Fetch trailer from TMDB if not provided by API
    useEffect(() => {
        if (!contentData.name) return;

        // If API provided a trailer, use it
        if (contentData.youtube_trailer) {
            queueMicrotask(() => setTrailerUrl(contentData.youtube_trailer || null));
            return;
        }

        // Otherwise, fetch from TMDB
        const yearMatch = contentData.name.match(/\((\d{4})\)/);
        const year = yearMatch ? yearMatch[1] : undefined;

        if (contentType === 'movie') {
            fetchMovieTrailer(contentData.name, year)
                .then(url => setTrailerUrl(url))
                .catch(() => setTrailerUrl(null));
        } else {
            fetchSeriesTrailer(contentData.name, year)
                .then(url => setTrailerUrl(url))
                .catch(() => setTrailerUrl(null));
        }
    }, [contentData.name, contentData.youtube_trailer, contentType]);

    return {
        tmdbData,
        collection,
        similar,
        castList,
        filmography,
        setFilmography,
        trailerUrl,
        hasCollectionRail,
        similarInCatalog,
        filmographyInCatalog,
        collectionInCatalog,
        collectionIndexKnown,
    };
}
