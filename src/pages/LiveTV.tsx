import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Hls from 'hls.js';
import { usageStatsService } from '../services/usageStatsService';
import { isLiveChannelVisible, shouldBlockAdultCategories } from '../services/contentGate';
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
import { scheduledRecordingService } from '../services/scheduledRecordingService';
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
import { channelEpgKey, needsEpgRefetch } from '../utils/liveEpgSchedule';
import { createTtlMemo } from '../utils/ttlMemo';
import type { EPGProgram, LiveStream, LiveCategory, MiniPlayerExpandDetail } from './liveTv/types';
import { LiveTvLoading } from './liveTv/LiveTvLoading';
import { LiveTvError } from './liveTv/LiveTvError';
import { LiveTvToolbar } from './liveTv/LiveTvToolbar';
import { LiveTvSelectedPanel } from './liveTv/LiveTvSelectedPanel';
import { LiveTvChannelCard } from './liveTv/LiveTvChannelCard';

/** Prazo pro pedido do celular esperar a lista de canais carregar. */
const REMOTE_TUNE_WAIT_MS = 15000;

/** Zapping rápido não busca EPG dos canais de passagem — só de onde o dedo
 *  parou. Curto de propósito: acima disso o mini-guia parece travado. */
const EPG_ZAP_DEBOUNCE_MS = 350;
/** O guia do provedor tem validade de horas; refazer a cadeia a cada zap ou a
 *  cada minuto não traz informação nova. */
const EPG_MEMO_TTL_MS = 5 * 60 * 1000;
/** Teto de canais guardados no memo (zapar a lista inteira não pode reter o
 *  guia de milhares de canais). */
const EPG_MEMO_MAX_CHANNELS = 80;
/** De quanto em quanto tempo se PERGUNTA se o guia ainda cobre o agora. */
const EPG_TICK_MS = 60000;



// Channel card approximate dimensions
const CARD_WIDTH = 200; // min-width of grid column
const CARD_HEIGHT = 80; // approximate card height with gap
const GRID_GAP = 16; // gap between cards
const KIDS_ALLOWED_PATTERNS = ['infantil', 'infantis', 'kids', 'criança', '24 horas infantis'];
const BLOCKED_CATEGORY_PATTERNS = ['adult', 'adulto', '+18', '18+', 'xxx', 'erotic', 'erótico'];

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
    const [epgData, setEpgData] = useState<EPGProgram[]>([]);
    const [currentProgram, setCurrentProgram] = useState<EPGProgram | null>(null);
    const [upcomingPrograms, setUpcomingPrograms] = useState<EPGProgram[]>([]);
    const [visibleCount, setVisibleCount] = useState(0);
    const [itemsPerPage, setItemsPerPage] = useState(48); // Default fallback
    const [progressTick, setProgressTick] = useState(0);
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
    const [sendMobileMsg, setSendMobileMsg] = useState('');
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

    // Calculate items per page based on window dimensions
    useEffect(() => {
        const calculateItemsPerPage = () => {
            // Use window dimensions directly - more reliable
            const availableWidth = window.innerWidth - 100; // sidebar + padding
            const availableHeight = window.innerHeight - 150; // header + padding

            // Calculate how many columns fit
            const columns = Math.max(1, Math.floor(availableWidth / (CARD_WIDTH + GRID_GAP)));
            // Calculate how many rows fit + buffer for scroll
            const rows = Math.max(3, Math.ceil(availableHeight / (CARD_HEIGHT + GRID_GAP)) + 3);

            const calculatedItems = columns * rows;

            setItemsPerPage(calculatedItems);
            setVisibleCount(calculatedItems);
        };

        // Initial calculation
        calculateItemsPerPage();

        // Recalculate after layout is ready
        setTimeout(calculateItemsPerPage, 200);

        // Listen to window resize
        window.addEventListener('resize', calculateItemsPerPage);

        return () => {
            window.removeEventListener('resize', calculateItemsPerPage);
        };
    }, []);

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

    // Update progress bar every 10 seconds
    useEffect(() => {
        if (!currentProgram) return;
        const interval = setInterval(() => {
            setProgressTick(t => t + 1);
        }, 10000);
        return () => clearInterval(interval);
    }, [currentProgram]);


    // Memo do mini-guia: junta buscas do mesmo canal (zapping rápido dispara
    // várias) e devolve na hora o guia de um canal já visitado.
    const epgMemo = useMemo(
        () => createTtlMemo<EPGProgram[]>({ ttlMs: EPG_MEMO_TTL_MS, maxEntries: EPG_MEMO_MAX_CHANNELS }),
        []
    );
    // Guia em memória do canal ATUAL, pro tick decidir se precisa de rede.
    const epgDataRef = useRef<EPGProgram[]>([]);
    useEffect(() => { epgDataRef.current = epgData; }, [epgData]);

    // The guide follows the selected channel — or the PLAYING one, so the
    // player's mini-EPG survives "Assistir Agora" clearing the side panel.
    const epgChannel = selectedChannel ?? playingChannel;
    // Identidade do canal em PRIMITIVAS: com os objetos nas deps o efeito
    // remontava (e refazia a cadeia inteira) a cada render da página.
    const epgKey = channelEpgKey(epgChannel);
    const epgChannelId = epgChannel?.epg_channel_id || '';
    const epgChannelName = epgChannel?.name || '';
    const epgStreamId = epgChannel?.stream_id;

    // Fetch EPG when channel is selected
    useEffect(() => {
        // Allow EPG fetch if we have any identifier (epg_channel_id OR name)
        if (!epgKey) {
            queueMicrotask(() => {
                setEpgData([]);
                setCurrentProgram(null);
                setUpcomingPrograms([]);
            });
            return;
        }

        // Canal novo: o guia do canal anterior não conta como cobertura.
        epgDataRef.current = [];
        let cancelled = false;

        const fetchEPG = async () => {
            try {
                // Pass both EPG ID and channel name (for Open-EPG Portugal and meuguia.tv fallback)
                const programs = await epgMemo.run(
                    epgKey,
                    () => epgService.fetchChannelEPG(epgChannelId, epgChannelName, epgStreamId)
                );
                // ⛔ O usuário já zapeou: o guia deste canal não entra na tela
                // (antes, cadeias fora de ordem pintavam o canal de passagem).
                if (cancelled) return;
                setEpgData(programs);

                const current = epgService.getCurrentProgram(programs);
                setCurrentProgram(current);

                const upcoming = epgService.getUpcomingPrograms(programs, current, 3);
                setUpcomingPrograms(upcoming);
            } catch (error) {
                // Network hiccup on the EPG source: keep whatever guide data we
                // already have instead of crashing the refresh loop.
                console.warn('[EPG] Fetch failed, keeping previous data:', error);
            }
        };

        // Guia já em memória pinta na hora; canal novo espera o dedo parar.
        const firstFetch = setTimeout(() => { void fetchEPG(); }, epgMemo.peek(epgKey) ? 0 : EPG_ZAP_DEBOUNCE_MS);
        // O tick não refaz a busca por refazer: só quando o guia em memória
        // deixa de cobrir o agora (o "agora/a seguir" sai do array de memória
        // no tick de 10 s do progresso).
        const intervalId = setInterval(() => {
            if (cancelled || !needsEpgRefetch(epgDataRef.current, Date.now())) return;
            void fetchEPG();
        }, EPG_TICK_MS);

        return () => {
            cancelled = true;
            clearTimeout(firstFetch);
            clearInterval(intervalId);
        };
    }, [epgKey, epgChannelId, epgChannelName, epgStreamId, epgMemo]);

    // Turn the current program over locally on the 10s progress tick, from the
    // already-fetched EPG (no network). Without this the "agora/a seguir" — in
    // the mini-EPG and in the phone guide it feeds — only advances on the 60s
    // refetch, so a boundary could sit up to a minute stale. Guarded by program
    // id and deferred (queueMicrotask) so it just converges, never loops.
    useEffect(() => {
        if (epgData.length === 0) return;
        const current = epgService.getCurrentProgram(epgData);
        if ((current?.id ?? '') === (currentProgram?.id ?? '')) return;
        queueMicrotask(() => {
            setCurrentProgram(current);
            setUpcomingPrograms(epgService.getUpcomingPrograms(epgData, current, 3));
        });
    }, [progressTick, epgData, currentProgram]);

    // Phone web-remote → "trocar canal": the server forwards a playChannel
    // command over the shared media:control channel. Look the id up in the
    // gated list (same filter the phone sees) and zap to it. Subscribed once;
    // the current channel list lives in a ref to keep this handler stable.
    useEffect(() => {
        const handler = (_e: unknown, action: string, arg?: unknown, arg2?: unknown) => {
            if (action === 'openMultiview') {
                // 🎛️ Pedido do celular: abre o mosaico por cima da TV ao vivo.
                setShowMultiView(true);
                return;
            }
            if (action === 'playChannel') {
                const id = String(arg ?? '');
                const name = typeof arg2 === 'string' ? arg2 : '';
                if (zapStreamsRef.current.length === 0 && !streamsLoadedRef.current) {
                    pendingRemoteTuneRef.current = { id, name };
                    // A lista pode nunca carregar (erro de rede/provedor): sem
                    // este prazo o celular ficaria esperando pra sempre.
                    window.setTimeout(() => {
                        if (pendingRemoteTuneRef.current?.id !== id) return;
                        pendingRemoteTuneRef.current = null;
                        window.ipcRenderer.send('web-remote:play-channel-result', { status: 'notFound', channelId: id });
                    }, REMOTE_TUNE_WAIT_MS);
                    return;
                }
                tuneFromRemote(id, name);
                return;
            }
            if (action === 'scheduleNext') {
                // Phone asked to record this channel's NEXT program: resolve it
                // from the EPG and hand it to the scheduler (runs on this PC).
                const id = String(arg ?? '');
                const channel = zapStreamsRef.current.find(s => String(s.stream_id) === id);
                if (!channel) return;
                void (async () => {
                    try {
                        const programs = await epgService.fetchChannelEPG(
                            channel.epg_channel_id || '', channel.name, channel.stream_id);
                        const current = epgService.getCurrentProgram(programs);
                        const next = epgService.getUpcomingPrograms(programs, current, 1)[0] || null;
                        if (!next) {
                            window.ipcRenderer.send('web-remote:schedule-result', { status: 'error', title: '' });
                            return;
                        }
                        scheduledRecordingService.add({
                            channelName: channel.name,
                            streamId: channel.stream_id,
                            title: next.title,
                            startIso: next.start,
                            endIso: next.end,
                        });
                        window.ipcRenderer.send('web-remote:schedule-result', { status: 'ok', title: next.title });
                    } catch {
                        window.ipcRenderer.send('web-remote:schedule-result', { status: 'error', title: '' });
                    }
                })();
                return;
            }
            if (action === 'requestEpg') {
                // Phone tapped a channel's ⓘ: fetch its now/next on demand and
                // push it back to the guide. Best-effort — silent on failure.
                const id = String(arg ?? '');
                const channel = zapStreamsRef.current.find(s => String(s.stream_id) === id);
                if (!channel) return;
                void (async () => {
                    try {
                        const programs = await epgService.fetchChannelEPG(
                            channel.epg_channel_id || '', channel.name, channel.stream_id);
                        const current = epgService.getCurrentProgram(programs);
                        const next = epgService.getUpcomingPrograms(programs, current, 1)[0] || null;
                        window.ipcRenderer.send('web-remote:channel-epg', {
                            channelId: id,
                            now: current?.title || '',
                            nowStart: current ? epgService.formatTime(current.start) : '',
                            nowEnd: current ? epgService.formatTime(current.end) : '',
                            next: next?.title || '',
                        });
                    } catch { /* keep quiet; phone shows "sem info" */ }
                })();
            }
        };
        window.ipcRenderer.on('media:control', handler);
        return () => window.ipcRenderer.off('media:control', handler);
    }, [tuneFromRemote]);

    // Tell the phone guide the page is gone (shows the "open TV ao vivo" hint)
    // when LiveTV unmounts.
    useEffect(() => {
        return () => {
            window.ipcRenderer.send('web-remote:guide', { channels: [], playingId: '', epg: null });
        };
    }, []);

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
        try {
            const result = await window.ipcRenderer.invoke('categories:get-live');
            if (result.success) {
                setCategories(asList(result.data));

                // For Kids profile: extract allowed category IDs (only infantis)
                if (isKidsProfile) {
                    const allowedIds = new Set<string>();
                    asList<{ category_id: string; category_name: string }>(result.data).forEach((cat) => {
                        const lowerName = cat.category_name.toLowerCase();
                        if (KIDS_ALLOWED_PATTERNS.some(p => lowerName.includes(p))) {
                            allowedIds.add(cat.category_id);
                        }
                    });
                    setAllowedCategoryIds(allowedIds);
                }

                // For Parental Control: block adult categories
                const parentalConfig = parentalService.getConfig();
                if (parentalConfig.enabled && parentalConfig.blockAdultCategories && !parentalService.isSessionUnlocked()) {
                    const blockedIds = new Set<string>();
                    asList<{ category_id: string; category_name: string }>(result.data).forEach((cat) => {
                        const lowerName = cat.category_name.toLowerCase();
                        if (BLOCKED_CATEGORY_PATTERNS.some(p => lowerName.includes(p))) {
                            blockedIds.add(cat.category_id);
                        }
                    });
                    setBlockedCategoryIds(blockedIds);
                } else {
                    setBlockedCategoryIds(new Set());
                }
            } else if (gateValendo()) {
                setError(result.error || 'Failed to load categories');
            }
        } catch (err) {
            console.error('Failed to load categories:', err);
            if (gateValendo()) setError(err instanceof Error ? err.message : 'Failed to load categories');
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
            return sortBy === 'recent' ? streams : [...streams].sort((a, b) => compareCatalogItems(sortBy, a, b));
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

    // Em erro a página não publica lista NENHUMA. O `return` da tela de erro
    // esconde a grade, mas hook não para em return: o efeito do guia continua
    // rodando e mandando esta lista pro celular, que resolve o canal só contra
    // ela — sem isto, o celular sintoniza canal adulto no desktop com a tela
    // de erro no ar.
    const filteredStreams = useMemo(() => (error ? [] : variantsResult.groups.filter(stream => {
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

        // Parental (blacklist de categoria) + perfil infantil (whitelist de
        // categoria e whitelist por canal) — as três no contentGate.
        const visivel = isLiveChannelVisible(
            { streamId: String(stream.stream_id), categoryId: stream.category_id },
            {
                blockedCategoryIds,
                allowedCategoryIds: isKidsProfile ? allowedCategoryIds : null,
                kidsAllowedChannelIds: isKidsProfile ? kidsAllowedChannelIds : null
            }
        );
        if (!visivel) return false;

        return matchesSearch && matchesCategory;
    })), [error, variantsResult, searchQuery, selectedCategory, favoriteChannelIds, blockedCategoryIds, isKidsProfile, allowedCategoryIds, kidsAllowedChannelIds, onlyWithEpg, hiddenIds, showHidden]);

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
    }, [searchQuery, selectedCategory, itemsPerPage]);

    // Push the second-screen guide to the phone web-remote: the gated channel
    // list (so the phone can't switch to a blocked channel) + the now/next EPG
    // of the playing channel. Guarded by a signature so identical guides don't
    // spam the socket on every unrelated re-render. The main-side listener is
    // always registered; when the remote is off it just broadcasts to nobody.
    useEffect(() => {
        // Keep the tap-to-switch handler's channel list fresh (mutated here in
        // an effect, never during render).
        zapStreamsRef.current = filteredStreams;
        streamsLoadedRef.current = streams.length > 0;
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
    }, [filteredStreams, streams.length, playingChannel, currentProgram, upcomingPrograms, consumePendingTune, tuneFromRemote]);

    // 🧬 Índice de variantes de qualidade (Globo SP ↔ Globo [4K]): o custo das
    // regex é pago UMA vez por lista, não a cada render da página.
    const qualityIndex = useMemo(() => buildChannelVariantIndex(streams), [streams]);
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

    // Memoized so AsyncVideoPlayer's URL effect (which lists buildStreamUrl in
    // its deps) doesn't re-run on every LiveTV render. Without this, the rapid
    // re-runs cancel + restart the load, which under the experimental MPV path
    // could mount→unmount MpvPlayerView (launch then immediate stop).
    const buildLiveStreamUrl = useCallback(async (channel: LiveStream): Promise<string> => {
        try {
            const result = await window.ipcRenderer.invoke('auth:get-credentials');

            if (result.success) {
                // M3U carries the play URL on the channel itself; Xtream keeps
                // the classic URL (same rule the favorites probe uses — #D175).
                const semPortal = urlDoCanalAoVivoSemPortal(result.credentials, channel);
                if (semPortal !== null) return semPortal;
                // Stalker portals: direct_source carries the raw cmd; the main
                // process resolves it (create_link) into a playable URL.
                const link = await window.ipcRenderer.invoke('stalker:create-link', {
                    cmd: channel.direct_source
                }) as { success: boolean; url?: string; error?: string };
                if (link.success && link.url) return link.url;
                throw new Error(link.error || 'Falha ao resolver o canal Stalker');
            }

            throw new Error('Credenciais não encontradas');
        } catch (error) {
            console.error('❌ Error building live stream URL:', error);
            throw error;
        }
    }, []);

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

    /**
     * Prévia do canal selecionado no painel lateral.
     *
     * Era um ref-callback que baixava `hls.js@latest` do jsdelivr em runtime —
     * código remoto, sem versão fixa e sem SRI, num renderer cujo preload
     * expõe `auth:get-credentials`. Agora o hls.js vem do próprio bundle
     * (chunk `vendor-hls`), o que também é o que permite `script-src 'self'`.
     *
     * Duas coisas que o callback antigo não fazia e que passam a importar
     * porque ele deixou de depender de um CDN alcançável (antes, sem rede, a
     * promessa rejeitava e a prévia simplesmente não existia):
     *
     * 1. NÃO roda enquanto o player real está aberto. Zapear pelo controle
     *    remoto, pelo botão aleatório ou pela tecla de mídia seta os DOIS
     *    canais (`setSelectedChannel` + `setPlayingChannel`), e dois <video>
     *    na mesma fonte ao vivo é exatamente a armadilha do PR #344 — o
     *    provedor entrega uma conexão só e o player de verdade fica sem stream.
     * 2. Destrói a instância na saída. Sem isso cada troca de canal vazava um
     *    Hls, um worker e uma conexão com o provedor.
     */
    useEffect(() => {
        const videoEl = previewVideoRef.current;
        if (!videoEl || !selectedChannel || playingChannel) return;
        let cancelado = false;
        let hls: Hls | null = null;
        void (async () => {
            try {
                const url = await buildLiveStreamUrl(selectedChannel);
                if (cancelado) return;
                if (url.includes('.m3u8') && Hls.isSupported()) {
                    hls = new Hls({ enableWorker: true, lowLatencyMode: false });
                    hls.on(Hls.Events.ERROR, (_evt, data) => {
                        // Prévia é enfeite: erro fatal encerra em vez de ficar
                        // reconectando em segundo plano atrás do painel.
                        if (data.fatal) { hls?.destroy(); hls = null; }
                    });
                    hls.loadSource(url);
                    hls.attachMedia(videoEl);
                    hls.on(Hls.Events.MANIFEST_PARSED, () => { void videoEl.play().catch(() => { }); });
                    return;
                }
                if (url.includes('.m3u8') && !videoEl.canPlayType('application/vnd.apple.mpegurl')) return;
                videoEl.src = url;
                await videoEl.play();
            } catch (error) {
                console.error('Preview load error:', error);
            }
        })();
        return () => {
            cancelado = true;
            hls?.destroy();
            videoEl.removeAttribute('src');
            videoEl.load();
        };
    }, [selectedChannel, playingChannel, buildLiveStreamUrl]);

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

    if (loading) {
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
        <div style={{ position: 'relative', height: '100vh', overflow: 'hidden' }}>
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
                        qualityVariants={variantsResult.variantsOf.get(String(selectedChannel.stream_id)) ?? []}
                        previewVideoRef={previewVideoRef}
                        currentProgram={currentProgram}
                        upcomingPrograms={upcomingPrograms}
                        progressTick={progressTick}
                        replayablePrograms={replayablePrograms}
                        favoriteChannelIds={favoriteChannelIds}
                        setFavoriteChannelIds={setFavoriteChannelIds}
                        sendMobileMsg={sendMobileMsg}
                        setSendMobileMsg={setSendMobileMsg}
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

                <div ref={scrollContainerRef} className="livetv-scroll-container p-8" style={{ paddingLeft: '60px', position: 'relative', zIndex: 1, height: 'calc(100vh - 120px)', overflowY: 'auto', paddingRight: '8px', scrollbarWidth: 'thin', scrollbarColor: 'rgba(var(--ns-accent-rgb), 0.4) transparent' }}>
                    <style>{`
                        .channel-card {
                            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
                            transform-origin: center;
                            animation: channelFadeIn 0.4s ease backwards;
                        }
                        @keyframes channelFadeIn {
                            from { opacity: 0; transform: translateY(10px) scale(0.98); }
                            to { opacity: 1; transform: translateY(0) scale(1); }
                        }
                        .channel-card:hover {
                            transform: translateY(-4px) scale(1.02);
                            background: linear-gradient(135deg, rgba(59, 130, 246, 0.2) 0%, rgba(31, 41, 55, 0.95) 100%) !important;
                            border-color: rgba(59, 130, 246, 0.4) !important;
                            box-shadow: 0 15px 40px -10px rgba(59, 130, 246, 0.35);
                        }
                        .channel-card:hover .channel-logo { transform: scale(1.1); }
                        .channel-logo { transition: transform 0.3s ease; }
                        .channel-card:active { transform: translateY(-2px) scale(0.98); }
                        .channels-grid {
                            display: grid;
                            grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
                            gap: 16px;
                            overflow: hidden;
                            padding-right: 8px;
                        }
                        @media (max-width: 1200px) {
                            .channels-grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
                        }
                        @media (max-width: 768px) {
                            .channels-grid { grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
                        }
                        @media (max-width: 480px) {
                            .channels-grid { grid-template-columns: 1fr; }
                        }
                        /* LiveTV Scrollbar Styling */
                        .livetv-scroll-container::-webkit-scrollbar {
                            width: 6px;
                        }
                        .livetv-scroll-container::-webkit-scrollbar-track {
                            background: transparent;
                        }
                        .livetv-scroll-container::-webkit-scrollbar-thumb {
                            background: linear-gradient(180deg, var(--ns-accent), var(--ns-accent-grad-to));
                            border-radius: 3px;
                        }
                    `}</style>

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
                    channels={pickMosaicChannels(variantsResult.groups, favoriteChannelIds)}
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
                        void window.ipcRenderer.invoke('multiview:open', { initialChannelId: selectedChannel?.stream_id });
                        setShowMultiView(false);
                    }}
                    onClose={() => setShowMultiView(false)}
                />
            )}
        </div >
    );
}
