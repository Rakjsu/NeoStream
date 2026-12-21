import { useState, useEffect, useCallback, useRef } from 'react';
import { watchProgressService } from '../services/watchProgressService';
import { consumeTmdbOnboardingPending, hasTmdbApiKey } from '../services/tmdbKey';
import { movieProgressService } from '../services/movieProgressService';
import { ContentDetailModal } from '../components/ContentDetailModal';
import { NextEpisodes } from '../components/NextEpisodes';
import { loadHomeRailPrefs, orderedHomeRails } from '../services/homeRailsService';
import AsyncVideoPlayer from '../components/AsyncVideoPlayer';
import { ResumeModal } from '../components/ResumeModal';
import { profileService } from '../services/profileService';
import { parentalService } from '../services/parentalService';
import { descreverItemDaHome, useHomeContentGate } from '../hooks/useHomeContentGate';
import { useContagemDeCanaisInfantil } from '../hooks/useContagemDeCanaisInfantil';
import { indexedDBCache } from '../services/indexedDBCache';
import { isContentGateOff, normalizeContentName } from '../services/contentGate';
import { searchMovieByName, searchSeriesByName, isKidsFriendly } from '../services/tmdb';
import { infantilPodeAbrir } from '../services/liberacaoInfantil';
import { blockedRecommendationsService } from '../services/blockedRecommendationsService';
import { bootProfiler } from '../services/bootProfiler';
import { ContinueFramePreview } from '../components/ContinueFramePreview';
import { favoredCategoryIds, spinRoulette } from '../services/rouletteService';
import { useLanguage } from '../services/languageService';

import { asList } from '../utils/catalogPayload';
import { pickMostRecent } from '../utils/catalogSort';
import type { ContentCounts, ContinueWatchingItem, HomeContentItem, MovieData, SeriesData, SeriesEpisode } from './home/types';
import { dataCache, isCacheValid } from './home/dataCache';
import { HOME_STYLES } from './home/homeStyles';
import { AvisosDaHome } from './home/AvisosDaHome';
import { CabecalhoDaHome } from './home/CabecalhoDaHome';
import { CartoesDeContagem } from './home/CartoesDeContagem';
import { RoletaDaHome } from './home/RoletaDaHome';
import { AcessoRapido, RodapeDaHome } from './home/AcessoRapido';
import { OfertaDeRetomada } from './home/OfertaDeRetomada';
import { criarBuildStreamUrl } from './home/buildStreamUrlDaHome';
import { canGoNextEpisode, canGoPreviousEpisode, episodioAnterior, proximoEpisodio } from './home/episodeNavigation';
import { renderContentSection } from './home/renderContentSection';
import { useExpiryBanner } from './home/useExpiryBanner';
import { useMiniPlayerExpand } from './home/useMiniPlayerExpand';
import { useNovosEpisodios } from './home/useNovosEpisodios';
import { useRecomendacoes } from './home/useRecomendacoes';
import { useSaidasDoCatalogo } from './home/useSaidasDoCatalogo';

export function Home() {
    // Acabou de cadastrar a lista e ainda não tem chave da TMDB.
    //
    // Isto EMPURRAVA o usuário pra Configurações → APIs: a primeira tela depois
    // de cadastrar a lista era um formulário de chave de API, antes de ele ver
    // um único filme. Agora ele cai na Home — que é o que ele quis — e o
    // convite fica num banner que ele dispensa se não quiser.
    //
    // A flag continua de consumo único: o convite aparece uma vez, não a cada
    // boot até ser dispensado.
    //
    // Lido no inicializador do useState, não num effect: `consume...` APAGA a
    // flag, e o inicializador roda uma vez por montagem. Vale porque o
    // StrictMode está desligado neste app (main.tsx:50) — com ele, a montagem
    // dupla do modo de desenvolvimento consumiria a flag antes do estado final.
    const [convidarTmdb, setConvidarTmdb] = useState(
        () => consumeTmdbOnboardingPending() && !hasTmdbApiKey()
    );

    const [counts, setCounts] = useState<ContentCounts>({ live: 0, vod: 0, series: 0 });
    const [loading, setLoading] = useState(true);
    const [currentTime, setCurrentTime] = useState(new Date());
    const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);
    // ⏯️ Retomar ao abrir: oferta única por sessão do app (toggle em Reprodução)
    const [resumeOffer, setResumeOffer] = useState<ContinueWatchingItem | null>(null);
    // Ordem/visibilidade das fileiras (Configurações → Aparência) — lida no mount.
    const [railPrefs] = useState(() => loadHomeRailPrefs());
    const [recentSeries, setRecentSeries] = useState<SeriesData[]>([]);
    const [recentMovies, setRecentMovies] = useState<MovieData[]>([]);
    const [allSeries, setAllSeries] = useState<SeriesData[]>([]);
    const [allMovies, setAllMovies] = useState<MovieData[]>([]);
    // 🎰 Sorteio da roleta.
    const [rouletteItem, setRouletteItem] = useState<MovieData | null>(null);
    // 🖼️ Preview do frame no ponto salvo (hover num filme do continuar).
    const [framePreview, setFramePreview] = useState<{ url: string; time: number; x: number; y: number } | null>(null);
    const framePreviewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // 📉 Com o catálogo carregado, aponta itens do "Ver depois" que sumiram.
    const [departures, setDepartures] = useSaidasDoCatalogo(allMovies, allSeries);

    // 🎰 Sorteia um filme não visto, com peso pras categorias já assistidas.
    // ↑ Sobe pra antes da roleta: ela também precisa do portão. Nenhum uso de
    // `isKidsProfile` entre a posição antiga e esta.
    const isKidsProfile = profileService.getActiveProfile()?.isKids || false;
    // 🔒 O MESMO portão das grades de Filmes e Séries. A Home era a única tela
    // de conteúdo sem nenhum.
    const passaNoPortao = useHomeContentGate(isKidsProfile);

    const spinTheRoulette = useCallback(() => {
        if (allMovies.length === 0) return;
        const watchedIds = new Set(movieProgressService.getWatchedMovies());
        // 🔒 A roleta sorteia DENTRO do portão: ela abria a ficha direto, então
        // um filme de categoria adulta chegava à tela do perfil infantil pelo
        // botão "surpresa". O `byId` sai do pool permitido, então categoria
        // bloqueada também não pesa mais no sorteio.
        const permitidos = allMovies.filter(m => passaNoPortao(descreverItemDaHome(m, 'movie')));
        const byId = new Map(permitidos.map(m => [String(m.stream_id), m] as const));
        const watchedCategories = [...watchedIds].map(id => byId.get(id)?.category_id);
        const favored = favoredCategoryIds(watchedCategories);
        const pool = permitidos.filter(m => !watchedIds.has(String(m.stream_id)));
        setRouletteItem(spinRoulette(pool.length > 0 ? pool : permitidos, favored, Math.random));
    }, [allMovies, passaNoPortao]);
    const [isVisible, setIsVisible] = useState(false);
    const [refreshTrigger, setRefreshTrigger] = useState(0);
    // Bumped by the periodic catalog refresh; the fetch effect depends on it.
    const [catalogTick, setCatalogTick] = useState(0);

    useEffect(() => {
        const onCatalogRefresh = () => {
            dataCache.timestamp = 0; // invalidate the module cache
            setCatalogTick(prev => prev + 1);
            setRefreshTrigger(prev => prev + 1);
        };
        window.addEventListener('neostream-catalog-refresh', onCatalogRefresh);
        return () => window.removeEventListener('neostream-catalog-refresh', onCatalogRefresh);
    }, []);

    // Language
    const { t } = useLanguage();
    const [hiddenItems, setHiddenItems] = useState<Set<string>>(new Set());
    const [blockMessage, setBlockMessage] = useState<string | null>(null);

    // ⚠️ Lista perto de expirar (ver useExpiryBanner).
    const { expiryBanner, snoozeExpiry } = useExpiryBanner();

    // 📺 Canais no perfil infantil: a contagem vem do MESMO portão da grade da
    // TV ao vivo (#D058). O "desconto" antigo subtraía chaves `live_` de um
    // conjunto que só recebe `movie_`/`series_` — subtração de zero, e a
    // criança via o total do provedor. `null` = não deu pra contar ("—").
    const canaisDoInfantil = useContagemDeCanaisInfantil(isKidsProfile, catalogTick);

    // Filmes e séries no perfil infantil: desconta os itens ocultos.
    const filteredCounts = {
        live: isKidsProfile ? canaisDoInfantil.contagem : counts.live,
        vod: isKidsProfile ? Math.max(0, counts.vod -
            ([...hiddenItems].filter(key => key.startsWith('movie_')).length)) : counts.vod,
        series: isKidsProfile ? Math.max(0, counts.series -
            ([...hiddenItems].filter(key => key.startsWith('series_')).length)) : counts.series
    };

    // Modal state for content details
    const [selectedContent, setSelectedContent] = useState<{
        id: string;
        type: 'series' | 'movie';
        name: string;
        cover: string;
        rating?: string;
        plot?: string;
        genre?: string;
    } | null>(null);

    // Playing video state
    const [playingContent, setPlayingContent] = useState<{
        id: string;
        type: 'series' | 'movie';
        name: string;
        season?: number;
        episode?: number;
        episodeData?: SeriesEpisode;
        resumeTime?: number;
    } | null>(null);

    // Resume modal state
    const [showResumeModal, setShowResumeModal] = useState(false);
    const [pendingPlay, setPendingPlay] = useState<{
        id: string;
        type: 'series' | 'movie';
        name: string;
        season?: number;
        episode?: number;
        currentTime: number;
        duration: number;
    } | null>(null);

    // Series episode data for navigation
    const [seriesEpisodeData, setSeriesEpisodeData] = useState<{
        seriesId: string;
        episodes: { [season: string]: SeriesEpisode[] };
    } | null>(null);

    useEffect(() => {
        const fetchData = async () => {
            try {
                // Check cache first
                if (isCacheValid() && dataCache.series && dataCache.movies && dataCache.counts) {
                    setCounts(dataCache.counts);
                    setAllSeries(dataCache.series);
                    setAllMovies(dataCache.movies);

                    setRecentSeries(pickMostRecent(dataCache.series, 30, x => x.series_id));

                    setRecentMovies(pickMostRecent(dataCache.movies, 30, x => x.stream_id));

                    setLoading(false);
                    setTimeout(() => setIsVisible(true), 100);
                    return;
                }

                // Fetch counts
                const countResult = await window.ipcRenderer.invoke('content:get-counts');
                if (countResult.success && countResult.counts) {
                    const countsData = {
                        live: countResult.counts.live || 0,
                        vod: countResult.counts.vod || 0,
                        series: countResult.counts.series || 0
                    };
                    setCounts(countsData);
                    dataCache.counts = countsData;
                }

                // Fetch series data
                const seriesResult = await window.ipcRenderer.invoke('streams:get-series', { forceRefresh: catalogTick > 0 });
                if (seriesResult.success && seriesResult.data) {
                    const seriesList = asList<SeriesData>(seriesResult.data);
                    setAllSeries(seriesList);
                    dataCache.series = seriesList;
                    setRecentSeries(pickMostRecent(seriesList, 30, x => x.series_id));
                }

                // Fetch movies data
                const moviesResult = await window.ipcRenderer.invoke('streams:get-vod', { forceRefresh: catalogTick > 0 });
                if (moviesResult.success && moviesResult.data) {
                    const moviesList = asList<MovieData>(moviesResult.data);
                    setAllMovies(moviesList);
                    dataCache.movies = moviesList;
                    setRecentMovies(pickMostRecent(moviesList, 30, x => x.stream_id));
                }

                // Update cache timestamp
                dataCache.timestamp = Date.now();
            } catch (error) {
                console.error('Failed to fetch data:', error);
            } finally {
                setLoading(false);
                // ⏱️ Fim do boot (#D057): a marca mora no finally porque ele roda
                // nos DOIS caminhos — o da rede (o do boot de verdade, com o cache
                // de módulo vazio) e o do cache quente (depois do `return`), e
                // também quando o catálogo falha: é o tempo até a Home sair do
                // "carregando". O `mark` só vale na primeira vez da sessão do
                // renderer, então remontar a Home não sobrescreve o boot.
                bootProfiler.mark('homeReady');
                // Trigger entry animation after a small delay
                setTimeout(() => setIsVisible(true), 100);
            }
        };

        fetchData();

        // Update time every minute (not every second to prevent re-renders)
        const interval = setInterval(() => setCurrentTime(new Date()), 60000);
        return () => clearInterval(interval);
    }, [catalogTick]);

    // Listen for mini player expand event to reopen full player
    useMiniPlayerExpand(allMovies, allSeries, setPlayingContent);

    // Build continue watching list
    useEffect(() => {
        if (allSeries.length === 0 && allMovies.length === 0) return;

        const items: ContinueWatchingItem[] = [];

        // Get series in progress (excluding completed)
        const seriesProgress = watchProgressService.getContinueWatching();
        seriesProgress.forEach((progress, seriesId) => {
            // Skip completed series
            if (watchProgressService.isSeriesCompleted(seriesId)) return;

            const seriesData = allSeries.find(s => s.series_id.toString() === seriesId);
            if (seriesData) {
                items.push({
                    type: 'series',
                    id: seriesId,
                    name: seriesData.name,
                    cover: seriesData.cover,
                    category_id: seriesData.category_id,
                    progress
                });
            }
        });

        // Get movies in progress
        const moviesInProgress = movieProgressService.getMoviesInProgress();
        moviesInProgress.forEach(movieId => {
            const movieData = allMovies.find(m => m.stream_id.toString() === movieId);
            const progress = movieProgressService.getMoviePositionById(movieId);
            if (movieData && progress) {
                items.push({
                    type: 'movie',
                    id: movieId,
                    name: movieData.name,
                    cover: movieData.cover || movieData.stream_icon,
                    category_id: movieData.category_id,
                    movieProgress: {
                        currentTime: progress.currentTime,
                        duration: progress.duration,
                        progress: progress.progress,
                        watchedAt: progress.watchedAt
                    }
                });
            }
        });

        // Sort by most recently watched — os dois lados em epoch de ms.
        // O filme entrava com `currentTime` (SEGUNDOS vistos, 0–10.000) contra
        // o `lastWatchedAt` da série (~1,7e12): toda série em andamento vencia
        // todo filme, e entre filmes a ordem virava "quem está mais perto do
        // fim". A mesma lista alimenta o "Retomar ao abrir" logo abaixo.
        items.sort((a, b) => {
            const aTime = a.progress?.lastWatchedAt ?? a.movieProgress?.watchedAt ?? 0;
            const bTime = b.progress?.lastWatchedAt ?? b.movieProgress?.watchedAt ?? 0;
            return bTime - aTime;
        });

        queueMicrotask(() => setContinueWatching(items.slice(0, 30)));

        // ⏯️ Retomar ao abrir: oferece o item mais recente uma vez por sessão
        // do app (ligado por padrão; some sozinho em 15s).
        if (
            items.length > 0 &&
            localStorage.getItem('neostream_resume_on_open') !== '0' &&
            !sessionStorage.getItem('neostream_resume_offered')
        ) {
            sessionStorage.setItem('neostream_resume_offered', '1');
            queueMicrotask(() => setResumeOffer(items[0]));
        }
    }, [allSeries, allMovies, refreshTrigger]);


    // 🎬 Backfill do Trakt: uma vez por sessão, envia o histórico antigo
    // deste PC (o scrobble só cobre o que é assistido a partir da conexão).
    useEffect(() => {
        if (sessionStorage.getItem('neostream_trakt_backfill_tried')) return;
        sessionStorage.setItem('neostream_trakt_backfill_tried', '1');
        void import('../services/traktBackfillService').then(m => m.runTraktBackfill());
    }, []);

    // A oferta de retomada expira sozinha depois de 15s na tela.
    useEffect(() => {
        if (!resumeOffer) return;
        const timer = setTimeout(() => setResumeOffer(null), 15000);
        return () => clearTimeout(timer);
    }, [resumeOffer]);

    const playResumeOffer = () => {
        if (!resumeOffer) return;
        setResumeOffer(null);
        if (resumeOffer.type === 'movie') {
            setPlayingContent({
                id: resumeOffer.id,
                type: 'movie',
                name: resumeOffer.name,
                resumeTime: resumeOffer.movieProgress?.currentTime || 0
            });
        } else if (resumeOffer.progress) {
            const { lastWatchedSeason, lastWatchedEpisode } = resumeOffer.progress;
            setPlayingContent({
                id: resumeOffer.id,
                type: 'series',
                name: resumeOffer.name,
                season: lastWatchedSeason,
                episode: lastWatchedEpisode,
                resumeTime: watchProgressService.getVideoTime(resumeOffer.id, lastWatchedSeason, lastWatchedEpisode) || 0
            });
        }
    };

    // Followed series with new episodes — feeds the "Novos episódios" row.
    const { updatedSeries, updatedSeriesIds } = useNovosEpisodios(allSeries, refreshTrigger, t);

    // Recomendações personalizadas ("Porque você assistiu X").
    const [recommendationGroups, setRecommendationGroups] = useRecomendacoes(allMovies, allSeries);

    const formatTime = (date: Date) => {
        return date.toLocaleTimeString(t('home', 'locale'), { hour: '2-digit', minute: '2-digit' });
    };

    const formatDate = (date: Date) => {
        return date.toLocaleDateString(t('home', 'locale'), {
            weekday: 'long',
            day: 'numeric',
            month: 'long'
        });
    };

    const getGreeting = () => {
        const hour = currentTime.getHours();
        if (hour < 12) return t('home', 'goodMorning');
        if (hour < 18) return t('home', 'goodAfternoon');
        return t('home', 'goodEvening');
    };

    // Row title: "Porque você assistiu {seed}" (seed truncated to keep rows tidy)
    // 🚫 Item 35: "não me recomende isso" — bane o título e ele some na hora.
    const blockRecommendation = (item: HomeContentItem) => {
        const isSeries = 'series_id' in item;
        const id = isSeries ? String((item as SeriesData).series_id) : String((item as MovieData).stream_id);
        blockedRecommendationsService.block(isSeries ? 'series' : 'movie', id);
        setRecommendationGroups(groups => groups
            .map(group => ({
                ...group,
                items: group.items.filter(candidate => {
                    const rec = candidate as { kind: 'vod' | 'series'; item: { stream_id?: number | string; series_id?: number | string } };
                    const candidateIsSeries = rec.kind === 'series';
                    const candidateId = String(candidateIsSeries ? rec.item.series_id : rec.item.stream_id);
                    return candidateIsSeries !== isSeries || candidateId !== id;
                })
            }))
            .filter(group => group.items.length > 0));
    };

    const becauseYouWatchedTitle = (seedName: string) => {
        const truncated = seedName.length > 28 ? `${seedName.slice(0, 27).trimEnd()}…` : seedName;
        return t('home', 'becauseYouWatched').replace('{name}', truncated);
    };

    // Load hidden items for Kids profile
    useEffect(() => {
        if (!isKidsProfile) return;
        const loadHiddenItems = async () => {
            const hiddenMovies = await indexedDBCache.getHiddenItems('movie');
            const hiddenSeries = await indexedDBCache.getHiddenItems('series');
            // Store with format type_name for matching
            const movieKeys = hiddenMovies.map(name => `movie_${name}`);
            const seriesKeys = hiddenSeries.map(name => `series_${name}`);
            setHiddenItems(new Set([...movieKeys, ...seriesKeys]));
        };
        loadHiddenItems();
    }, [isKidsProfile]);

    // Handle content click with Kids profile verification
    const handleContentClick = async (
        contentId: string,
        contentType: 'series' | 'movie',
        name: string,
        cover: string,
        rating?: string
    ) => {
        // Mesma chave que o IndexedDB grava: dono único em contentGate.
        const itemKey = `${contentType}_${normalizeContentName(name)}`;

        // Check if already hidden
        if (isKidsProfile && hiddenItems.has(itemKey)) {
            setBlockMessage(`"${name}" ${t('home', 'notAvailableForProfile')}`);
            setTimeout(() => setBlockMessage(null), 3000);
            return;
        }

        // Check if item is hidden in IndexedDB
        if (isKidsProfile) {
            const isHidden = await indexedDBCache.isItemHidden(contentType, name);
            if (isHidden) {
                setHiddenItems(prev => new Set([...prev, itemKey]));
                setBlockMessage(`"${name}" ${t('home', 'notAvailableForProfile')}`);
                setTimeout(() => setBlockMessage(null), 3000);
                return;
            }
        }

        // Busca a classificação na TMDB e a grava para TODOS os perfis — e o
        // título que a TMDB classificou como não-infantil fica escondido para
        // o futuro. Devolve a certificação (ou null quando a TMDB não
        // classificou: chave vazia, título desconhecido).
        const buscarEGravarCertificacao = async (): Promise<string | null> => {
            const tmdbResult = contentType === 'movie'
                ? await searchMovieByName(name)
                : await searchSeriesByName(name);
            if (!tmdbResult || !tmdbResult.certification) return null;

            const genreNames = (tmdbResult.genres || []).map((g: { id: number; name: string }) => g.name);
            if (contentType === 'movie') {
                await indexedDBCache.setCacheMovie(name, tmdbResult.certification, genreNames);
            } else {
                await indexedDBCache.setCacheSeries(name, tmdbResult.certification, genreNames);
            }
            if (!isKidsFriendly(tmdbResult.certification)) {
                await indexedDBCache.hideItem(contentType, name);
            }
            return tmdbResult.certification;
        };

        // Portão desligado (sem perfil infantil e sem parental valendo — a
        // mesma regra, dono único em contentGate, que poupa a Home de carregar
        // o portão): o veredito não decide nada aqui, então abre NA HORA e
        // aquece a classificação em segundo plano, como o handleItemClick de
        // useContentFiltering. Antes, todo primeiro clique num pôster ficava
        // parado numa busca por nome na TMDB cujo resultado era descartado.
        // O parental é lido no clique, não no render: o PIN pode ter liberado
        // a sessão depois que a Home montou.
        const parentalConfig = parentalService.getConfig();
        const portaoDesligado = isContentGateOff({
            isKidsProfile,
            parentalEnabled: parentalConfig.enabled,
            blockAdultCategories: parentalConfig.blockAdultCategories,
            sessionUnlocked: parentalService.isSessionUnlocked(),
        });
        if (portaoDesligado) {
            setSelectedContent({ id: contentId, type: contentType, name, cover, rating });
            void (async () => {
                const emCache = contentType === 'movie'
                    ? await indexedDBCache.getCachedMovie(name)
                    : await indexedDBCache.getCachedSeries(name);
                if (emCache && emCache.certification) return;
                await buscarEGravarCertificacao();
            })().catch(error => {
                // Aquecimento é melhor-esforço: o modal já abriu.
                console.warn('[Home] aquecimento da classificação falhou:', error);
            });
            return;
        }

        // Check cache first
        const cached = contentType === 'movie'
            ? await indexedDBCache.getCachedMovie(name)
            : await indexedDBCache.getCachedSeries(name);

        if (cached && cached.certification) {
            // Classificação infantil OU liberado pelo responsável (D115).
            if (isKidsProfile && !(await infantilPodeAbrir(contentType, name, cached.certification))) {
                // Block and hide
                await indexedDBCache.hideItem(contentType, name);
                setHiddenItems(prev => new Set([...prev, itemKey]));
                setBlockMessage(`"${name}" ${t('home', 'notSuitableForKids')}`);
                setTimeout(() => setBlockMessage(null), 3000);
                return;
            }
            // Cached and allowed - proceed
            setSelectedContent({ id: contentId, type: contentType, name, cover, rating });
            return;
        }

        try {
            const certification = await buscarEGravarCertificacao();

            // Block for Kids if not appropriate (a liberação do
            // responsável vale mais que a classificação — D115)
            if (certification && isKidsProfile && !(await infantilPodeAbrir(contentType, name, certification))) {
                setHiddenItems(prev => new Set([...prev, itemKey]));
                setBlockMessage(`"${name}" ${t('home', 'notSuitableForKids')}`);
                setTimeout(() => setBlockMessage(null), 3000);
                return;
            }

            // Allow access
            setSelectedContent({ id: contentId, type: contentType, name, cover, rating });
        } catch (error) {
            console.error('Error checking content rating:', error);
            // On error, allow access but don't cache
            setSelectedContent({ id: contentId, type: contentType, name, cover, rating });
        }
    };

    // Remove from continue watching
    const removeFromContinue = (itemId: string, itemType: 'series' | 'movie') => {
        if (itemType === 'series') {
            watchProgressService.clearSeriesProgress(itemId);
        } else {
            movieProgressService.clearMovieProgress(itemId);
        }
        setContinueWatching(prev => prev.filter(item => item.id !== itemId));
    };

    // Episode navigation helpers for series playback
    const handleNextEpisode = () => {
        const alvo = proximoEpisodio(playingContent, seriesEpisodeData);
        if (!alvo) return;
        setPlayingContent(prev => prev ? { ...prev, season: alvo.season, episode: alvo.episode, resumeTime: 0 } : null);
    };

    const handlePreviousEpisode = () => {
        const alvo = episodioAnterior(playingContent, seriesEpisodeData);
        if (!alvo) return;
        setPlayingContent(prev => prev ? { ...prev, season: alvo.season, episode: alvo.episode, resumeTime: 0 } : null);
    };

    // Contexto compartilhado pelas funções de desenho das fileiras (home/renderContent*.tsx).
    const ctxFileira = {
        t, updatedSeriesIds, framePreviewTimer, setFramePreview, handleContentClick,
        isVisible, isKidsProfile, hiddenItems, passaNoPortao, removeFromContinue, blockRecommendation,
    };

    return (
        <>
            <style>{HOME_STYLES}</style>

            {/* Kids Block Toast */}
            {blockMessage && (
                <div className="kids-block-toast">
                    <span style={{ fontSize: '24px' }}>🔒</span>
                    <span>{blockMessage}</span>
                </div>
            )}
            <div className="home-scroll-container" style={{
                height: '100%',
                background: 'linear-gradient(135deg, var(--ns-bg-deep) 0%, var(--ns-bg-panel) 50%, var(--ns-bg-tint) 100%)',
                padding: '40px 40px 40px 40px',
                position: 'relative',
                overflowY: 'auto',
                overflowX: 'hidden',
                paddingRight: '8px',
                scrollbarWidth: 'thin',
                scrollbarColor: 'rgba(var(--ns-accent-rgb), 0.4) transparent'
            }}>
                <AvisosDaHome
                    t={t}
                    convidarTmdb={convidarTmdb}
                    onDispensarTmdb={() => setConvidarTmdb(false)}
                    expiryBanner={expiryBanner}
                    onAdiarExpiracao={snoozeExpiry}
                    departures={departures}
                    onLimparSaidas={() => setDepartures([])}
                />
                {framePreview && (
                    <ContinueFramePreview
                        key={framePreview.url}
                        url={framePreview.url}
                        time={framePreview.time}
                        x={framePreview.x}
                        y={framePreview.y}
                    />
                )}
                {/* Background decorations */}
                <div style={{
                    position: 'fixed',
                    top: '-200px',
                    right: '-200px',
                    width: '600px',
                    height: '600px',
                    background: 'radial-gradient(circle, rgba(59, 130, 246, 0.1) 0%, transparent 70%)',
                    borderRadius: '50%',
                    pointerEvents: 'none'
                }} />
                <div style={{
                    position: 'fixed',
                    bottom: '-150px',
                    left: '-150px',
                    width: '400px',
                    height: '400px',
                    background: 'radial-gradient(circle, rgba(var(--ns-accent-rgb), 0.08) 0%, transparent 70%)',
                    borderRadius: '50%',
                    pointerEvents: 'none'
                }} />

                {/* Header */}
                <CabecalhoDaHome
                    t={t}
                    dataTexto={formatDate(currentTime)}
                    saudacao={getGreeting()}
                    horaTexto={formatTime(currentTime)}
                />

                {/* Stats Cards */}
                <CartoesDeContagem
                    t={t}
                    loading={loading}
                    isKidsProfile={isKidsProfile}
                    canaisCarregando={canaisDoInfantil.carregando}
                    filteredCounts={filteredCounts}
                />

                {/* Fileiras na ordem/visibilidade de Configurações → Aparência */}
                {orderedHomeRails(railPrefs).map(railKey => {
                    switch (railKey) {
                        case 'continue': return (
                            <div key={railKey}>
                                {renderContentSection(ctxFileira, {
                                    title: `⏯️ ${t('home', 'continueWatching')}`,
                                    items: continueWatching,
                                    type: 'continue',
                                    showProgress: true,
                                    sectionIndex: 0
                                })}
                            </div>
                        );
                        case 'newEpisodes': return updatedSeries.length > 0 ? (
                            <div key={railKey}>
                                {renderContentSection(ctxFileira, {
                                    title: `📣 ${t('home', 'newEpisodes')}`,
                                    items: updatedSeries,
                                    type: 'series',
                                    sectionIndex: 1
                                })}
                            </div>
                        ) : null;
                        case 'nextEpisodes': return <NextEpisodes key={railKey} allSeries={allSeries} />;
                        case 'recommendations': return (
                            <div key={railKey}>
                                {recommendationGroups.map((group, index) => (
                                    <div key={`rec-${group.seedName}`}>
                                        {renderContentSection(ctxFileira, {
                                            title: `💡 ${becauseYouWatchedTitle(group.seedName)}`,
                                            items: group.items.map(rec => rec.item),
                                            type: 'recommendations',
                                            sectionIndex: 1 + index
                                        })}
                                    </div>
                                ))}
                            </div>
                        );
                        case 'recentSeries': return (
                            <div key={railKey}>
                                {renderContentSection(ctxFileira, {
                                    title: `🆕 ${t('home', 'recentSeries')}`,
                                    items: recentSeries,
                                    type: 'series',
                                    sectionIndex: 2
                                })}
                            </div>
                        );
                        case 'recentMovies': return (
                            <div key={railKey}>
                                {renderContentSection(ctxFileira, {
                                    title: `🎬 ${t('home', 'recentMovies')}`,
                                    items: recentMovies,
                                    type: 'movie',
                                    sectionIndex: 3
                                })}
                            </div>
                        );
                        default: return null;
                    }
                })}

                {/* Quick Access */}
                {/* 🎰 Roleta por gosto */}
                <RoletaDaHome
                    t={t}
                    rouletteItem={rouletteItem}
                    semFilmes={allMovies.length === 0}
                    onSortear={spinTheRoulette}
                    onAbrir={filme => void handleContentClick(String(filme.stream_id), 'movie', filme.name, filme.stream_icon || '', filme.rating)}
                />

                <AcessoRapido t={t} />

                {/* Footer */}
                <RodapeDaHome />
            </div >

            {/* Content Detail Modal */}
            {
                selectedContent && (
                    <ContentDetailModal
                        isOpen={!!selectedContent}
                        onClose={() => setSelectedContent(null)}
                        contentId={selectedContent.id}
                        contentType={selectedContent.type}
                        contentData={selectedContent}
                        onPlay={(season, episode) => {
                            // Check for existing progress
                            if (selectedContent) {
                                if (selectedContent.type === 'series') {
                                    const progress = watchProgressService.getEpisodeProgress(
                                        selectedContent.id,
                                        season || 1,
                                        episode || 1
                                    );
                                    const progressPercent = progress ? Math.round((progress.currentTime / progress.duration) * 100) : 0;

                                    if (progress && progress.currentTime > 10 && progressPercent < 95) {
                                        // Show resume modal
                                        setPendingPlay({
                                            id: selectedContent.id,
                                            type: 'series',
                                            name: selectedContent.name,
                                            season: season,
                                            episode: episode,
                                            currentTime: progress.currentTime,
                                            duration: progress.duration
                                        });
                                        setShowResumeModal(true);
                                        setSelectedContent(null);
                                    } else {
                                        // No progress, play directly
                                        setPlayingContent({
                                            id: selectedContent.id,
                                            type: 'series',
                                            name: selectedContent.name,
                                            season: season,
                                            episode: episode
                                        });
                                        setSelectedContent(null);
                                    }
                                } else {
                                    // Movie - auto resume without modal
                                    const movieProgress = movieProgressService.getMoviePositionById(selectedContent.id);

                                    // Always play, with resumeTime if exists
                                    setPlayingContent({
                                        id: selectedContent.id,
                                        type: 'movie',
                                        name: selectedContent.name,
                                        resumeTime: movieProgress?.currentTime || 0
                                    });
                                    setSelectedContent(null);
                                }
                            }
                        }}
                    />
                )
            }

            {/* ⏯️ Toast "retomar ao abrir" (uma vez por sessão) */}
            {resumeOffer && !playingContent && (
                <OfertaDeRetomada
                    t={t}
                    resumeOffer={resumeOffer}
                    onTocar={playResumeOffer}
                    onDispensar={() => setResumeOffer(null)}
                />
            )}

            {/* Video Player */}
            {
                playingContent && (
                    <AsyncVideoPlayer
                        movie={playingContent}
                        buildStreamUrl={criarBuildStreamUrl(setSeriesEpisodeData)}
                        onClose={() => {
                            setPlayingContent(null);
                            setSeriesEpisodeData(null);
                            // Refresh continue watching list to show updated progress
                            setRefreshTrigger(prev => prev + 1);
                        }}
                        customTitle={playingContent.type === 'series'
                            ? `${playingContent.name} - T${playingContent.season} E${playingContent.episode}`
                            : playingContent.name
                        }
                        seriesId={playingContent.type === 'series' ? playingContent.id : undefined}
                        seasonNumber={playingContent.season}
                        episodeNumber={playingContent.episode}
                        resumeTime={playingContent.resumeTime || null}
                        onNextEpisode={playingContent.type === 'series' ? handleNextEpisode : undefined}
                        onPreviousEpisode={playingContent.type === 'series' ? handlePreviousEpisode : undefined}
                        canGoNext={playingContent.type === 'series' ? canGoNextEpisode(playingContent, seriesEpisodeData) : false}
                        canGoPrevious={playingContent.type === 'series' ? canGoPreviousEpisode(playingContent, seriesEpisodeData) : false}
                        allMovies={playingContent.type === 'movie' ? allMovies : undefined}
                        onSwitchVersion={playingContent.type === 'movie' ? (newMovie, currentTime) => {
                            setPlayingContent({
                                id: String(newMovie.stream_id),
                                type: 'movie',
                                name: newMovie.name,
                                resumeTime: currentTime
                            });
                        } : undefined}
                    />
                )
            }

            {/* Resume Modal */}
            {
                showResumeModal && pendingPlay && (
                    <ResumeModal
                        seriesName={pendingPlay.name}
                        seasonNumber={pendingPlay.season || 1}
                        episodeNumber={pendingPlay.episode || 1}
                        currentTime={pendingPlay.currentTime}
                        duration={pendingPlay.duration}
                        onResume={() => {
                            setPlayingContent({
                                id: pendingPlay.id,
                                type: pendingPlay.type,
                                name: pendingPlay.name,
                                season: pendingPlay.season,
                                episode: pendingPlay.episode,
                                resumeTime: pendingPlay.currentTime
                            });
                            setShowResumeModal(false);
                            setPendingPlay(null);
                        }}
                        onRestart={() => {
                            setPlayingContent({
                                id: pendingPlay.id,
                                type: pendingPlay.type,
                                name: pendingPlay.name,
                                season: pendingPlay.season,
                                episode: pendingPlay.episode,
                                resumeTime: 0
                            });
                            setShowResumeModal(false);
                            setPendingPlay(null);
                        }}
                        onCancel={() => {
                            setShowResumeModal(false);
                            setPendingPlay(null);
                        }}
                    />
                )
            }
        </>
    );
}
