import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { usageStatsService } from '../services/usageStatsService';
import { isLiveChannelVisible, marcadosComVariantes, montarPortaoDeCanais, shouldBlockAdultCategories, type PortaoDeCanais } from '../services/contentGate';
import { estadoDoPortao } from '../services/checagemDoClique';
import { groupChannelVariants } from '../services/channelVariantsService';
import { fuzzyIncludes } from '../utils/catalogFilter';
import { compareCatalogItems, type CatalogSort } from '../utils/catalogSort';
import { CategoryMenu } from '../components/CategoryMenu';
import { AnimatedSearchBar } from '../components/AnimatedSearchBar';
import AsyncVideoPlayer from '../components/AsyncVideoPlayer';
import { useWindowedGrid } from '../hooks/useWindowedGrid';
import { useFavoritesHealthCheck, type MontarUrlDaSonda } from '../hooks/useFavoritesHealthCheck';
import { ehPortalStalker, urlDoCanalAoVivoSemPortal, type CredenciaisDoProvedor } from '../services/urlDoCanalAoVivo';
import { epgService } from '../services/epgService';
import { profileService } from '../services/profileService';
import { favoritesService } from '../services/favoritesService';
import { FavoritesMosaic } from '../components/FavoritesMosaic';
import { pickMosaicChannels } from '../utils/mosaic';
import { hiddenChannelsService } from '../services/hiddenChannelsService';
import { zapHistoryService } from '../services/zapHistoryService';
import { parentalService } from '../services/parentalService';
import { useLanguage } from '../services/languageService';
import { GLOBAL_SEARCH_TERM_KEY, GLOBAL_SEARCH_EVENT } from '../components/GlobalSearch';
import { MultiView } from '../components/MultiView';
import { ChannelHoverMiniGuide } from '../components/ChannelHoverMiniGuide';
import { isReplayable, replayDurationMinutes } from '../utils/epgGuide';
import { getTimeshiftUrl } from '../services/timeshiftService';
import { resolveRemoteChannel } from '../services/webRemoteTune';

import { asList } from '../utils/catalogPayload';
import { buildChannelVariantIndex, findQualityVariants } from '../utils/channelQualityVariants';
import type { EPGProgram, LiveStream, LiveCategory, MiniPlayerExpandDetail } from './liveTv/types';
import { LiveTvLoading } from './liveTv/LiveTvLoading';
import { LiveTvError } from './liveTv/LiveTvError';
import { LiveTvToolbar } from './liveTv/LiveTvToolbar';
import { LiveTvSelectedPanel } from './liveTv/LiveTvSelectedPanel';
import { LiveTvChannelCard } from './liveTv/LiveTvChannelCard';
import { useLiveEpg } from './liveTv/useLiveEpg';
import { useRemoteMediaControl } from './liveTv/useRemoteMediaControl';
import { usePreviewPlayer } from './liveTv/usePreviewPlayer';
import { useItemsPerPage } from './liveTv/useItemsPerPage';
import { buildLiveStreamUrl } from './liveTv/buildLiveStreamUrl';
import { LIVE_GRID_CSS } from './liveTv/gridStyles';
import { useFlashMessage } from '../hooks/useFlashMessage';




// LiveTV Component - Icons: 6px - Updated 2025-11-26 00:29
export function LiveTV() {
    const [streams, setStreams] = useState<LiveStream[]>([]);
    const [, setCategories] = useState<LiveCategory[]>([]);
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [sortBy, setSortBy] = useState<CatalogSort>('recent');
    const [selectedChannel, setSelectedChannel] = useState<LiveStream | null>(null);
    const [playingChannel, setPlayingChannel] = useState<LiveStream | null>(null);
    const previewVideoRef = useRef<HTMLVideoElement | null>(null);
    // ⏱️ Últimos canais zapeados (MRU) — alimenta os chips "Recentes" do overlay.
    const [zapRecent, setZapRecent] = useState<string[]>(() => zapHistoryService.getRecent());
    // Latest playlist + playing channel for the media:control zap handler,
    // kept in a ref so the handler stays stable (no re-subscribe per render).
    const zapRef = useRef<{ list: LiveStream[]; current: LiveStream | null }>({ list: [], current: null });

    useEffect(() => {
        if (!playingChannel) return;
        const next = zapHistoryService.push(String(playingChannel.stream_id));
        queueMicrotask(() => setZapRecent(next));
    }, [playingChannel]);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const gridRef = useRef<HTMLDivElement>(null);
    // Phone web-remote guide: fresh channel list for the tap-to-switch handler
    // (avoids re-subscribing the media:control listener on every zap) + the
    // last-pushed signature so we don't spam identical guides down the socket.
    const zapStreamsRef = useRef<LiveStream[]>([]);
    // 📺 Item 32: troca pro canal do lembrete quando o toast global manda.
    const consumePendingTune = useCallback(() => {
        let id = '';
        try {
            id = sessionStorage.getItem('neostream_pending_tune') ?? '';
        } catch { return; }
        if (!id) return;
        const channel = zapStreamsRef.current.find(s => String(s.stream_id) === id);
        if (!channel) return;
        try { sessionStorage.removeItem('neostream_pending_tune'); } catch { /* ok */ }
        queueMicrotask(() => {
            setSelectedChannel(null);
            setPlayingChannel(channel);
        });
    }, []);
    useEffect(() => {
        const onTunePending = () => consumePendingTune();
        window.addEventListener('live:tune-pending', onTunePending);
        return () => window.removeEventListener('live:tune-pending', onTunePending);
    }, [consumePendingTune]);
    // 📱 "Assistir no PC": o canal pedido pelo celular. Quando esta página não
    // estava aberta o main navega pra cá e reenvia o comando — a lista de
    // canais pode ainda estar carregando, então o pedido fica pendente até ela
    // chegar. Todo pedido termina com uma resposta pro celular (nunca silêncio).
    const pendingRemoteTuneRef = useRef<{ id: string; name: string } | null>(null);
    // Lista já carregada? Sem isto um filtro que não devolve nada seria
    // confundido com "ainda carregando" e o celular esperaria o prazo inteiro.
    const streamsLoadedRef = useRef(false);
    const tuneFromRemote = useCallback((id: string, name: string) => {
        const channel = resolveRemoteChannel(zapStreamsRef.current, id, name);
        if (channel) {
            queueMicrotask(() => {
                setSelectedChannel(null);
                setPlayingChannel(channel);
            });
        }
        window.ipcRenderer.send('web-remote:play-channel-result', { status: channel ? 'ok' : 'notFound', channelId: id });
    }, []);
    const lastGuideSigRef = useRef<string>('');
    const isKidsProfile = profileService.getActiveProfile()?.isKids || false;
    const [allowedCategoryIds, setAllowedCategoryIds] = useState<Set<string>>(new Set());
    // 👶 Whitelist de canais dos perfis kids (união) + se existe algum perfil kids.
    const [kidsAllowedChannelIds, setKidsAllowedChannelIds] = useState<Set<string>>(() => profileService.getKidsAllowedChannelIds());
    const [hasKidsProfiles] = useState(() => profileService.getAllProfiles().some(p => p.isKids));
    // 📋 Mini-guia flutuante no hover do canal (atraso anti-ruído no enter).
    const [hoverGuide, setHoverGuide] = useState<{ streamId: string | number; epgChannelId: string; name: string; x: number; y: number } | null>(null);
    const hoverGuideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [blockedCategoryIds, setBlockedCategoryIds] = useState<Set<string>>(new Set());
    const [pipResumeTime, setPipResumeTime] = useState<number | null>(null);
    // Catch-up/replay playback (timeshift) of an already-aired program
    const [replayPlayback, setReplayPlayback] = useState<{ channel: LiveStream; program: EPGProgram } | null>(null);
    // Multi-view mosaic (2x2 simultaneous live channels)
    const [showMultiView, setShowMultiView] = useState(false);
    // 📱 Feedback do "enviar pro celular" (app mobile conectado no controle web)
    const { message: sendMobileMsg, show: avisarEnvioAoCelular } = useFlashMessage(4000);
    // Favorite channel ids (⭐): re-read whenever the star toggles.
    // 🧩 Item 33: mosaico de miniaturas dos favoritos (rodizio de capturas).
    const [showFavMosaic, setShowFavMosaic] = useState(false);
    const [favoriteChannelIds, setFavoriteChannelIds] = useState<Set<string>>(() =>
        new Set(favoritesService.getAll().filter(f => f.type === 'channel').map(f => f.id)));
    // 📅 Filtro "só canais com EPG mapeado" (epg_channel_id) — persistido.
    const [onlyWithEpg, setOnlyWithEpgState] = useState(() => localStorage.getItem('neostream_live_only_epg') === 'on');
    // 🙈 Canais ocultos (clique direito no card oculta/mostra); o modo
    // showHidden inverte a lista pra revelar SÓ os ocultos e poder desfazer.
    const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => hiddenChannelsService.getAll());
    const [showHidden, setShowHidden] = useState(false);
    const { t } = useLanguage();

    const { itemsPerPage, visibleCount, setVisibleCount } = useItemsPerPage();

    // Global search term-bridge: consume (read + remove) the term stored by
    // the Ctrl+K overlay, both on mount (cross-page navigation) and on the
    // event (already on this page).
    useEffect(() => {
        const consumeGlobalSearchTerm = () => {
            const term = sessionStorage.getItem(GLOBAL_SEARCH_TERM_KEY);
            if (term !== null) {
                sessionStorage.removeItem(GLOBAL_SEARCH_TERM_KEY);
                setSearchQuery(term);
            }
        };
        consumeGlobalSearchTerm();
        window.addEventListener(GLOBAL_SEARCH_EVENT, consumeGlobalSearchTerm);
        return () => window.removeEventListener(GLOBAL_SEARCH_EVENT, consumeGlobalSearchTerm);
    }, []);

    // Listen for mini player expand event to reopen full player
    useEffect(() => {
        const handleMiniPlayerExpand = (e: CustomEvent<MiniPlayerExpandDetail>) => {
            const { contentId, contentType, currentTime } = e.detail;
            if (contentType === 'live' && contentId) {
                // Find the channel in our list
                const channel = streams.find((c: LiveStream) => c.stream_id.toString() === contentId);
                if (channel) {
                    setPipResumeTime(currentTime || 0);
                    setPlayingChannel(channel);
                }
            }
        };

        window.addEventListener('miniPlayerExpand', handleMiniPlayerExpand as EventListener);
        return () => window.removeEventListener('miniPlayerExpand', handleMiniPlayerExpand as EventListener);
    }, [streams]);

    const { epgData, currentProgram, upcomingPrograms, progressTick } = useLiveEpg(selectedChannel, playingChannel);

    useRemoteMediaControl({ zapStreamsRef, streamsLoadedRef, pendingRemoteTuneRef, tuneFromRemote, setShowMultiView });

    const fetchStreams = async () => {
        setLoading(true);
        setError('');

        try {
            const result = await window.ipcRenderer.invoke('streams:get-live');

            if (result.success) {
                setStreams(asList(result.data));
            } else {
                setError(result.error || 'Failed to load channels');
            }
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Failed to connect to server');
        } finally {
            setLoading(false);
        }
    };

    // 🔒 Com o filtro dependendo das categorias, nada de lista antes de elas
    // chegarem: conjunto vazio não filtra, então a grade (e o guia do celular, e
    // o canal pedido por ele) saíam inteiros enquanto elas carregavam.
    const [categoriasProntas, setCategoriasProntas] = useState(() => !shouldBlockAdultCategories(estadoDoPortao(isKidsProfile)));

    const fetchCategories = useCallback(async () => {
        // 🚪 Falha FECHADA. Sem as categorias, `allowedCategoryIds` e
        // `blockedCategoryIds` ficam vazios — e conjunto vazio não filtra
        // nada, por desenho (contentGate.ts, com teste próprio). Com o
        // parental valendo ou no perfil infantil, uma falha desta chamada
        // abria a grade INTEIRA, categoria adulta inclusa, sem um aviso; e a
        // mesma lista ia pro guia do celular, que resolve o canal só contra
        // ela. Adulto sem parental não perde a TV por uma falha que, pra ele,
        // é cosmética (quem monta o menu de categorias é outro componente).
        const gateValendo = () => {
            const cfg = parentalService.getConfig();
            return shouldBlockAdultCategories({
                isKidsProfile,
                parentalEnabled: cfg.enabled,
                blockAdultCategories: cfg.blockAdultCategories,
                sessionUnlocked: parentalService.isSessionUnlocked(),
            });
        };
        // "Tentar novamente" recomeça fechado: a tela de erro já saiu e as
        // categorias ainda não chegaram.
        if (gateValendo()) setCategoriasProntas(false);
        try {
            const result = await window.ipcRenderer.invoke('categories:get-live');
            if (result.success) {
                setCategories(asList(result.data));

                // 🔒 Regra única do contentGate (a mesma da janela de múltiplos
                // canais, da busca e do celular). Montar aqui à mão deixava o
                // infantil de um provedor SEM categoria infantil com a whitelist
                // vazia (que não filtra) e os canais adultos na grade: o bloqueio
                // de adultas só valia com o parental ligado.
                const cfg = parentalService.getConfig();
                const portao = montarPortaoDeCanais(
                    asList<{ category_id?: unknown; category_name?: unknown }>(result.data),
                    {
                        isKidsProfile,
                        parentalEnabled: cfg.enabled,
                        blockAdultCategories: cfg.blockAdultCategories,
                        sessionUnlocked: parentalService.isSessionUnlocked(),
                    },
                    new Set()
                );
                setAllowedCategoryIds(new Set(portao.allowedCategoryIds ?? []));
                setBlockedCategoryIds(new Set(portao.blockedCategoryIds));
            } else if (gateValendo()) {
                setError(result.error || 'Failed to load categories');
            }
        } catch (err) {
            console.error('Failed to load categories:', err);
            if (gateValendo()) setError(err instanceof Error ? err.message : 'Failed to load categories');
        } finally {
            setCategoriasProntas(true);
        }
    }, [isKidsProfile]);

    useEffect(() => {
        // Deferred: both loaders flip loading state synchronously on entry.
        queueMicrotask(() => {
            void fetchStreams();
            void fetchCategories();
        });
    }, [fetchCategories]);

    // Memoized so the channel list isn't re-sorted/re-filtered on every render
    // (notably every scroll frame — the windowed grid updates scrollTop state).
    const sortedStreams = useMemo(
        () => {
            // 🏆 'mywatch': ordena pelos meus segundos assistidos por canal
            // (contentTotals do usageStats, keyed por nome do canal).
            if (sortBy === 'mywatch') {
                const totals: Record<string, { name: string; type: string; seconds: number }> = usageStatsService.getStats().contentTotals ?? {};
                const secondsOf = new Map<string, number>();
                for (const total of Object.values(totals)) {
                    if (total.type === 'live') secondsOf.set(total.name, (secondsOf.get(total.name) ?? 0) + total.seconds);
                }
                return [...streams].sort((a, b) => (secondsOf.get(b.name) ?? 0) - (secondsOf.get(a.name) ?? 0));
            }
            return [...streams].sort((a, b) => compareCatalogItems(sortBy, a, b));
        },
        [streams, sortBy]
    );

    // 🧬 Variantes FHD/HD/SD do mesmo canal viram UM card (a melhor qualidade
    // representa o grupo; as demais viram botões de qualidade na ficha).
    const [groupVariants, setGroupVariantsState] = useState(() => localStorage.getItem('neostream_group_variants') !== 'off');
    const variantsResult = useMemo(
        () => (groupVariants
            ? groupChannelVariants(sortedStreams)
            : { groups: sortedStreams, variantsOf: new Map<string, typeof sortedStreams>() }),
        [sortedStreams, groupVariants]
    );

    // 🔒 Parental (blacklist de categoria) + perfil infantil (whitelist de
    // categoria e whitelist por canal) — as três regras no contentGate.
    const portaoDosCanais = useMemo<PortaoDeCanais>(() => ({
        blockedCategoryIds,
        allowedCategoryIds: isKidsProfile ? allowedCategoryIds : null,
        kidsAllowedChannelIds: isKidsProfile ? kidsAllowedChannelIds : null
    }), [blockedCategoryIds, isKidsProfile, allowedCategoryIds, kidsAllowedChannelIds]);
    const canalVisivel = useCallback((stream: LiveStream) => isLiveChannelVisible(
        { streamId: String(stream.stream_id), categoryId: String(stream.category_id ?? '') },
        portaoDosCanais
    ), [portaoDosCanais]);
    // 🔒 Os canais que podem aparecer como OUTRA QUALIDADE: botões da ficha,
    // menu do player e a troca automática quando um canal cai. A grade só
    // confere o representante do card; as variantes saíam da lista crua, então
    // a versão de uma categoria escondida aparecia — e tocava — por ali.
    const variantesLiberadas = useMemo(() => {
        const portao: PortaoDeCanais = {
            ...portaoDosCanais,
            kidsAllowedChannelIds: portaoDosCanais.kidsAllowedChannelIds
                && marcadosComVariantes(portaoDosCanais.kidsAllowedChannelIds, variantsResult.variantsOf.values())
        };
        return streams.filter(stream => isLiveChannelVisible(
            { streamId: String(stream.stream_id), categoryId: String(stream.category_id ?? '') },
            portao
        ));
    }, [streams, portaoDosCanais, variantsResult]);
    const idsLiberados = useMemo(
        () => new Set(variantesLiberadas.map(stream => String(stream.stream_id))),
        [variantesLiberadas]
    );
    /** Botões de qualidade da ficha; sobrando uma só, não há o que escolher. */
    const qualidadesDaFicha = (channel: LiveStream): LiveStream[] => {
        const liberadas = (variantsResult.variantsOf.get(String(channel.stream_id)) ?? [])
            .filter(v => idsLiberados.has(String(v.stream_id)));
        return liberadas.length > 1 ? liberadas : [];
    };

    // Em erro a página não publica lista NENHUMA. O `return` da tela de erro
    // esconde a grade, mas hook não para em return: o efeito do guia continua
    // rodando e mandando esta lista pro celular, que resolve o canal só contra
    // ela — sem isto, o celular sintoniza canal adulto no desktop com a tela
    // de erro no ar.
    const filteredStreams = useMemo(() => (error || !categoriasProntas ? [] : variantsResult.groups.filter(stream => {
        // 🔎 Mesma busca de Filmes e Séries: sem acento e com os tokens em
        // qualquer ordem. Com `includes` literal, "sao" não achava
        // "SÃO PAULO" na grade — mas achava no Ctrl+K e no overlay de zapping
        // do player, que já normalizam acento. Três buscas, duas respostas pro
        // mesmo nome.
        const matchesSearch = fuzzyIncludes(stream.name, searchQuery);
        // 🙈 normal esconde os ocultos; "ver ocultos" mostra somente eles
        if (showHidden !== hiddenIds.has(String(stream.stream_id))) return false;
        if (onlyWithEpg && !stream.epg_channel_id) return false;
        // ⭐ Favoritos é uma CATEGORIA como as outras — e não um atalho que
        // pula as guardas. O `return` antecipado que havia aqui deixava um
        // canal adulto favoritado antes de ligar o parental aparecer e tocar
        // sem PIN, e mandava essa lista sem filtro para o guia do celular.
        const matchesCategory = selectedCategory === 'FAVORITES'
            ? favoriteChannelIds.has(String(stream.stream_id))
            : (!selectedCategory || selectedCategory === 'all' || stream.category_id === selectedCategory);

        if (!canalVisivel(stream)) return false;

        return matchesSearch && matchesCategory;
    })), [error, categoriasProntas, variantsResult, searchQuery, selectedCategory, favoriteChannelIds, canalVisivel, onlyWithEpg, hiddenIds, showHidden]);

    // Keep the zap ref current for the media:control handler (written in an
    // effect — refs must not be mutated during render).
    useEffect(() => {
        zapRef.current = { list: filteredStreams, current: playingChannel };
    });

    // Tray + phone web-remote next/previous → channel zap while a channel is
    // playing (togglePlay/stop/volume/seek are handled by the player itself).
    useEffect(() => {
        if (!window.ipcRenderer) return;
        const handler = (_event: unknown, action: unknown) => {
            if (action !== 'next' && action !== 'previous') return;
            const { list, current } = zapRef.current;
            if (!current || list.length === 0) return;
            const index = list.findIndex(s => s.stream_id === current.stream_id);
            if (index < 0) return;
            const delta = action === 'next' ? 1 : -1;
            const target = list[(index + delta + list.length) % list.length];
            if (target) {
                setSelectedChannel(target);
                setPlayingChannel(target);
            }
        };
        window.ipcRenderer.on('media:control', handler);
        return () => { window.ipcRenderer?.off('media:control', handler); };
    }, []);

    // Windowed rendering (same mechanism as VOD/Series).
    const gridWindow = useWindowedGrid({
        scrollRef: scrollContainerRef,
        gridRef,
        itemCount: filteredStreams.length
    });
    const windowStart = gridWindow.ready ? gridWindow.start : 0;
    const windowEnd = gridWindow.ready ? gridWindow.end : Math.min(visibleCount, filteredStreams.length);

    // Reset visible count when search or category changes (deferred setState)
    useEffect(() => {
        queueMicrotask(() => {
            setVisibleCount(itemsPerPage);
            setSelectedChannel(null);
        });
        if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
    }, [searchQuery, selectedCategory, itemsPerPage, setVisibleCount]);

    // Push the second-screen guide to the phone web-remote: the gated channel
    // list (so the phone can't switch to a blocked channel) + the now/next EPG
    // of the playing channel. Guarded by a signature so identical guides don't
    // spam the socket on every unrelated re-render. The main-side listener is
    // always registered; when the remote is off it just broadcasts to nobody.
    useEffect(() => {
        // Keep the tap-to-switch handler's channel list fresh (mutated here in
        // an effect, never during render).
        zapStreamsRef.current = filteredStreams;
        streamsLoadedRef.current = streams.length > 0 && categoriasProntas;
        // 📺 Item 32: sintonia pendente do lembrete (setada pelo toast global).
        consumePendingTune();
        // 📱 Canal pedido pelo celular antes da lista existir (ver o handler
        // de playChannel): agora dá pra resolver e responder.
        const pendingRemote = pendingRemoteTuneRef.current;
        if (pendingRemote && streamsLoadedRef.current) {
            pendingRemoteTuneRef.current = null;
            tuneFromRemote(pendingRemote.id, pendingRemote.name);
        }
        const playingId = playingChannel ? String(playingChannel.stream_id) : '';
        const epg = currentProgram
            ? {
                now: currentProgram.title,
                nowStart: epgService.formatTime(currentProgram.start),
                nowEnd: epgService.formatTime(currentProgram.end),
                next: upcomingPrograms[0]?.title || '',
            }
            : null;
        // Assinatura ANTES do map: quase sempre o guia é o mesmo, e materializar
        // N objetos + N strings só pra descobrir isso era lixo puro.
        const sig = [
            filteredStreams.length,
            filteredStreams[0]?.stream_id ?? '',
            filteredStreams[filteredStreams.length - 1]?.stream_id ?? '',
            playingId,
            epg ? `${epg.now}|${epg.nowStart}|${epg.next}` : '',
        ].join('~');
        if (sig === lastGuideSigRef.current) return;
        lastGuideSigRef.current = sig;
        const channels = filteredStreams.map(s => ({
            id: String(s.stream_id),
            name: s.name,
            logo: s.stream_icon || '',
            num: s.num,
        }));
        window.ipcRenderer.send('web-remote:guide', { channels, playingId, epg });
    }, [filteredStreams, streams.length, categoriasProntas, playingChannel, currentProgram, upcomingPrograms, consumePendingTune, tuneFromRemote]);

    // 🧬 Índice de variantes de qualidade (Globo SP ↔ Globo [4K]): o custo das
    // regex é pago UMA vez por lista, não a cada render da página.
    const qualityIndex = useMemo(() => buildChannelVariantIndex(variantesLiberadas), [variantesLiberadas]);
    const getChannelQualityVariants = useCallback(
        (channel: LiveStream) => findQualityVariants(channel, qualityIndex),
        [qualityIndex]
    );
    const playingQualityVariants = useMemo(
        () => (playingChannel ? getChannelQualityVariants(playingChannel) : []),
        [playingChannel, getChannelQualityVariants]
    );

    // 📺 Lista de canais do player. Era remontada (N objetos + N strings) em
    // TODO render da página — inclusive a 60 fps durante o scroll da grade —,
    // o que ainda desregistrava/registrava os atalhos de teclado do player a
    // cada tick de 10 s, porque a prop entrava nas deps daqueles efeitos.
    const playerChannelList = useMemo(() => {
        const rankOf = new Map(zapRecent.map((id, index) => [id, index]));
        return filteredStreams.map(s => {
            const id = String(s.stream_id);
            return {
                id: s.stream_id,
                name: s.name,
                logo: s.stream_icon,
                num: s.num,
                favorite: favoriteChannelIds.has(id),
                directUrl: s.direct_source || undefined,
                recentRank: rankOf.get(id)
            };
        });
    }, [filteredStreams, zapRecent, favoriteChannelIds]);

    const switchPlayingChannel = useCallback((id: string | number) => {
        const next = filteredStreams.find(s => String(s.stream_id) === String(id));
        if (next) {
            setSelectedChannel(next);
            setPlayingChannel(next);
        }
    }, [filteredStreams]);

    // Timeshift URL builder for the replay player — same shared service the
    // EPG guide uses (main process probes the URL form + provider timezone).
    const buildReplayStreamUrl = useCallback(async (channel: LiveStream): Promise<string> => {
        const program = replayPlayback?.program;
        if (!program) throw new Error('Programa de replay não selecionado');
        const result = await getTimeshiftUrl({
            streamId: channel.stream_id,
            startIso: program.start,
            durationMin: replayDurationMinutes(program.start, program.end)
        });
        return result.url;
    }, [replayPlayback]);

    usePreviewPlayer({ selectedChannel, playingChannel, previewVideoRef, buildLiveStreamUrl });

    // 🩺 Verificador de favoritos: sonda os canais da categoria ⭐ e marca
    // quem está fora do ar (a sonda roda no main — sem CORS). O resultado vale
    // só pro filtro em que foi feito: trocar categoria ou busca tira o selo
    // "⚠ FORA DO AR" dos cards e devolve o botão (D028).
    // As credenciais são lidas UMA vez por verificação e as URLs montadas sem
    // rede; em portal Stalker não há sonda — a URL só nasce de um create_link,
    // que conta no limite de conexões do portal (#D175).
    const prepararSondaDosFavoritos = useCallback(async (): Promise<MontarUrlDaSonda<LiveStream> | null> => {
        const result = await window.ipcRenderer.invoke('auth:get-credentials') as {
            success: boolean; credentials?: CredenciaisDoProvedor;
        };
        const credenciais = result?.success ? result.credentials : undefined;
        if (!credenciais) throw new Error('Credenciais não encontradas');
        if (ehPortalStalker(credenciais)) return null;
        return (channel: LiveStream) => urlDoCanalAoVivoSemPortal(credenciais, channel);
    }, []);
    const favCheck = useFavoritesHealthCheck<LiveStream>({
        resetKey: `${selectedCategory}\u0000${searchQuery}`,
        prepararSonda: prepararSondaDosFavoritos,
    });

    // Recent already-aired programs of the selected archive channel
    // (newest first, capped at 4) — each gets a ▶ Replay button.
    const replayablePrograms = selectedChannel && selectedChannel.tv_archive === 1
        ? epgData.filter(p => isReplayable(p, selectedChannel)).slice(-4).reverse()
        : [];

    if (loading || !categoriasProntas) {
        return <LiveTvLoading t={t} />;
    }


    if (error) {
        // Refaz as DUAS buscas, nesta ordem: `fetchStreams` limpa o `error` na
        // entrada e o `fetchCategories` só escreve depois do await, então
        // invertido o erro de categorias seria apagado.
        return <LiveTvError t={t} error={error} onRetry={() => { void fetchStreams(); void fetchCategories(); }} />;
    }


    // Handlers dos cards da grade (funções simples, sem hook).
    const toggleHidden = (stream: LiveStream) => setHiddenIds(hiddenChannelsService.toggle(String(stream.stream_id)));
    const toggleKids = (stream: LiveStream) => {
        profileService.toggleKidsChannel(String(stream.stream_id));
        setKidsAllowedChannelIds(profileService.getKidsAllowedChannelIds());
    };
    const startHoverGuide = (stream: LiveStream, rect: DOMRect) => {
        if (hoverGuideTimer.current) clearTimeout(hoverGuideTimer.current);
        hoverGuideTimer.current = setTimeout(() => {
            setHoverGuide({ streamId: stream.stream_id, epgChannelId: stream.epg_channel_id || '', name: stream.name, x: rect.right + 10, y: rect.top });
        }, 450);
    };
    const endHoverGuide = () => {
        if (hoverGuideTimer.current) clearTimeout(hoverGuideTimer.current);
        hoverGuideTimer.current = null;
        setHoverGuide(null);
    };

    return (
        <div style={{ position: 'relative', height: '100%', overflow: 'hidden' }}>
            {/* Animated Backdrop */}
            <div style={{
                position: 'fixed',
                inset: 0,
                background: 'linear-gradient(135deg, var(--ns-bg-deep) 0%, var(--ns-bg-panel) 50%, var(--ns-bg-tint) 100%)',
                zIndex: 0
            }} />
            <div style={{
                position: 'fixed',
                inset: 0,
                background: `
                    radial-gradient(ellipse at 20% 20%, rgba(59, 130, 246, 0.15) 0%, transparent 50%),
                    radial-gradient(ellipse at 80% 80%, rgba(var(--ns-accent-rgb), 0.1) 0%, transparent 50%),
                    radial-gradient(ellipse at 50% 50%, rgba(59, 130, 246, 0.05) 0%, transparent 70%)
                `,
                pointerEvents: 'none',
                zIndex: 0,
                animation: 'backdropPulse 8s ease-in-out infinite'
            }} />
            <style>{`
                @keyframes backdropPulse {
                    0%, 100% { opacity: 0.5; }
                    50% { opacity: 0.8; }
                }
            `}</style>
            <AnimatedSearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={t('login', 'searchChannels')}
            />
            {/* Toolbar: Multi-view + sort, grouped and aligned, left of the search. */}
            <LiveTvToolbar
                t={t}
                filteredStreams={filteredStreams}
                playingChannel={playingChannel}
                hasFavorites={favoriteChannelIds.size > 0}
                favoritesSelected={selectedCategory === 'FAVORITES'}
                favCheck={favCheck}
                groupVariants={groupVariants}
                setGroupVariantsState={setGroupVariantsState}
                onlyWithEpg={onlyWithEpg}
                setOnlyWithEpgState={setOnlyWithEpgState}
                hiddenCount={hiddenIds.size}
                showHidden={showHidden}
                setShowHidden={setShowHidden}
                sortBy={sortBy}
                setSortBy={setSortBy}
                setSelectedChannel={setSelectedChannel}
                setPlayingChannel={setPlayingChannel}
                onOpenMultiView={() => setShowMultiView(true)}
                onOpenFavMosaic={() => setShowFavMosaic(true)}
            />
            <CategoryMenu
                onSelectCategory={setSelectedCategory}
                selectedCategory={selectedCategory}
                type="live"
                isKidsProfile={isKidsProfile}
            />
            {/* Sem `ref` aqui de propósito: o scroller da grade é o div de
                baixo (`.livetv-scroll-container`). Quando os dois carregavam o
                MESMO ref, o pai sobrescrevia o filho — a ordem de anexo do
                React é de baixo para cima — e a virtualização passava a ouvir
                um container que quase nunca rola. Ver o comentário do
                `useWindowedGrid`. */}
            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflowY: 'auto', paddingTop: '40px' }}>
                {selectedChannel && (
                    <LiveTvSelectedPanel
                        t={t}
                        selectedChannel={selectedChannel}
                        qualityVariants={qualidadesDaFicha(selectedChannel)}
                        previewVideoRef={previewVideoRef}
                        currentProgram={currentProgram}
                        upcomingPrograms={upcomingPrograms}
                        progressTick={progressTick}
                        replayablePrograms={replayablePrograms}
                        favoriteChannelIds={favoriteChannelIds}
                        setFavoriteChannelIds={setFavoriteChannelIds}
                        sendMobileMsg={sendMobileMsg}
                        avisarEnvioAoCelular={avisarEnvioAoCelular}
                        setSelectedChannel={setSelectedChannel}
                        setPlayingChannel={setPlayingChannel}
                        setReplayPlayback={setReplayPlayback}
                    />
                )}

                {hoverGuide && (
                    <ChannelHoverMiniGuide
                        key={String(hoverGuide.streamId)}
                        streamId={hoverGuide.streamId}
                        epgChannelId={hoverGuide.epgChannelId}
                        channelName={hoverGuide.name}
                        x={hoverGuide.x}
                        y={hoverGuide.y}
                    />
                )}

                <div ref={scrollContainerRef} className="livetv-scroll-container p-8" style={{ paddingLeft: '60px', position: 'relative', zIndex: 1, height: 'calc(100 * var(--ns-vh) - 120px)', overflowY: 'auto', paddingRight: '8px', scrollbarWidth: 'thin', scrollbarColor: 'rgba(var(--ns-accent-rgb), 0.4) transparent' }}>
                    <style>{LIVE_GRID_CSS}</style>

                    {filteredStreams.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '60px 20px' }}>
                            <div style={{ fontSize: '64px', marginBottom: '16px', opacity: 0.5 }}>📺</div>
                            <p style={{ fontSize: '18px', color: 'rgba(156, 163, 175, 1)', fontWeight: '500' }}>{t('liveTV', 'noChannelsFound')}</p>
                            <p style={{ fontSize: '14px', color: 'rgba(107, 114, 128, 1)', marginTop: '8px' }}>{t('liveTV', 'noChannelsHint')}</p>
                        </div>
                    ) : (
                        <div ref={gridRef} className="channels-grid" style={{ animation: 'fadeInScale 0.5s ease-out' }}>
                            {gridWindow.topSpacer > 0 && (
                                <div data-spacer="true" style={{ gridColumn: '1 / -1', height: gridWindow.topSpacer }} />
                            )}
                            {filteredStreams.slice(windowStart, windowEnd).map((stream) => (
                                <LiveTvChannelCard
                                    key={stream.stream_id}
                                    t={t}
                                    stream={stream}
                                    selected={selectedChannel?.stream_id === stream.stream_id}
                                    dead={favCheck.deadIds.has(String(stream.stream_id))}
                                    showHidden={showHidden}
                                    canToggleKids={!isKidsProfile && hasKidsProfiles}
                                    kidsAllowed={kidsAllowedChannelIds.has(String(stream.stream_id))}
                                    onSelect={setSelectedChannel}
                                    onToggleHidden={toggleHidden}
                                    onToggleKids={toggleKids}
                                    onHoverStart={startHoverGuide}
                                    onHoverEnd={endHoverGuide}
                                />
                            ))}
                            {gridWindow.bottomSpacer > 0 && (
                                <div data-spacer="true" style={{ gridColumn: '1 / -1', height: gridWindow.bottomSpacer }} />
                            )}
                        </div>
                    )}
                </div>
            </div>

            {
                playingChannel && (
                    <AsyncVideoPlayer
                        movie={playingChannel}
                        buildStreamUrl={buildLiveStreamUrl}
                        onClose={() => {
                            setPlayingChannel(null);
                            setPipResumeTime(null);
                        }}
                        customTitle={playingChannel.name}
                        contentId={playingChannel.stream_id.toString()}
                        contentType="live"
                        resumeTime={pipResumeTime}
                        liveEpg={currentProgram ? {
                            nowTitle: currentProgram.title,
                            timeRange: `${epgService.formatTime(currentProgram.start)} - ${epgService.formatTime(currentProgram.end)}`,
                            progressPct: epgService.getProgramProgress(currentProgram),
                            nextTitle: upcomingPrograms[0]?.title
                        } : undefined}
                        channelList={playerChannelList}
                        onSwitchChannel={switchPlayingChannel}
                        liveQualityVariants={playingQualityVariants}
                        // Trocar a qualidade so troca o canal que toca. Isto
                        // gravava uma "qualidade preferida" no perfil que
                        // ninguem lia (#D174): o representante do grupo de
                        // variantes continua sendo a melhor qualidade.
                        onSwitchQuality={(channel: LiveStream) => setPlayingChannel(channel)}
                    />
                )
            }

            {replayPlayback && (
                <AsyncVideoPlayer
                    movie={replayPlayback.channel}
                    buildStreamUrl={buildReplayStreamUrl}
                    onClose={() => setReplayPlayback(null)}
                    customTitle={`${replayPlayback.program.title} — ${replayPlayback.channel.name}`}
                    contentId={`${replayPlayback.channel.stream_id}-ts-${replayPlayback.program.start}`}
                    contentType="live"
                />
            )}

            {/* 🧩 Item 33: mosaico de miniaturas dos favoritos */}
            {showFavMosaic && (
                <FavoritesMosaic
                    channels={pickMosaicChannels(variantsResult.groups.filter(canalVisivel), favoriteChannelIds)}
                    buildStreamUrl={buildLiveStreamUrl}
                    onTune={(channel) => {
                        setShowFavMosaic(false);
                        setSelectedChannel(null);
                        setPlayingChannel(channel);
                    }}
                    onClose={() => setShowFavMosaic(false)}
                />
            )}
            {showMultiView && (
                <MultiView
                    channels={(() => {
                        // Channel favorites land with #102; the string cast keeps
                        // this branch compiling before and after that merge.
                        const favoriteIds = new Set(favoritesService.getAll()
                            .filter(f => (f.type as string) === 'channel').map(f => f.id));
                        return filteredStreams.map(s => ({
                            id: s.stream_id,
                            name: s.name,
                            logo: s.stream_icon,
                            favorite: favoriteIds.has(String(s.stream_id))
                        }));
                    })()}
                    initialChannelId={selectedChannel?.stream_id}
                    onDetach={() => {
                        void window.ipcRenderer.invoke('multiview:open', {
                            initialChannelId: selectedChannel?.stream_id,
                            // O destrave por PIN vive no sessionStorage DESTA janela.
                            parentalLiberado: parentalService.isSessionUnlocked(),
                        });
                        setShowMultiView(false);
                    }}
                    onClose={() => setShowMultiView(false)}
                />
            )}
        </div >
    );
}
