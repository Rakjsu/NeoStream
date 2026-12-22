import { useEffect, useRef } from 'react';
import type { CastQueueItem } from '../services/castQueue';
import { watchProgressService } from '../services/watchProgressService';
import { espelharChaveTmdbNoMain } from '../services/tmdbKey';
import { getProtectedRecordings, renameProtectedRecording, toggleProtectedRecording } from '../services/dvrSweep';
import { scheduledRecordingService } from '../services/scheduledRecordingService';
import { movieProgressService } from '../services/movieProgressService';
import { usageStatsService } from '../services/usageStatsService';
import { reminderService } from '../services/reminderService';
import { favoritesService } from '../services/favoritesService';
import { getHomeRecommendations, type RecMovie, type RecSeries } from '../services/recommendationService';
import { queueService } from '../services/queueService';
import { downloadService } from '../services/downloadService';
import { applyRemoteEpisodeProgress, applyRemoteMovieProgress, localProfileTag } from '../services/progressSyncService';
import { parentalService } from '../services/parentalService';
import { profileService } from '../services/profileService';
import { indexedDBCache } from '../services/indexedDBCache';
import { getActivePlaylistId } from '../services/activePlaylistService';
import { CATALOG_REFRESH_EVENT } from '../services/catalogRefreshService';
import { asList } from '../utils/catalogPayload';
import { diaLocal } from '../utils/diaLocal';
import {
    isCategoryNameBlocked,
    isCategoryNameKidsAllowed,
    isContentGateOff,
    isItemVisibleUnderGate,
    isLiveCategoryVisible,
    isParentalActive,
    shouldBlockAdultCategories,
    toCategoryIds,
    type ContentGateState,
} from '../services/contentGate';

/**
 * Always-mounted bridge for the phone web remote's catalog second-screen.
 * The web-remote server forwards commands over media:control:
 *   - `requestCatalog`/`requestSeries`/`requestSeriesInfo` → push lists back;
 *   - `requestDevices` → discover cast targets (Chromecast + DLNA + AirPlay);
 *   - `castMovie`/`castMovieQueue`/`castEpisode` → resolve URLs and cast to the
 *     chosen device (or the first Chromecast when the phone sent no target).
 * Every cast reports back over `web-remote:cast-result` so the phone can toast.
 * Lives at the app root (like ProgramReminderBridge) so it works from any page.
 */

interface VodMovie {
    stream_id: number | string;
    name: string;
    stream_icon?: string;
    container_extension?: string;
    category_id?: number | string;
}

interface SeriesItem { series_id: number | string; name: string; cover?: string; category_id?: number | string | (number | string)[] }
interface Episode { id: number | string; episode_num: number | string; title?: string; container_extension?: string }
interface LiveChannel { stream_id: number | string; name: string; stream_icon?: string; category_id?: number | string }

/* ------------------------------------------------------------------------ *
 * 👶 Gate parental / perfil infantil do controle web.
 *
 * O bridge mandava pro celular o catálogo CRU do provedor: quem estivesse com
 * o PIN de 4 dígitos (a criança da casa, a visita a quem o controle foi dado)
 * buscava "xxx", recebia a lista inteira e mandava o filme pra TV da sala —
 * o cadeado do desktop nunca era consultado nesse caminho. As regras abaixo
 * vêm de services/contentGate, as MESMAS que a grade do app aplica; o gate é
 * relido a cada pedido porque trocar de perfil ou destravar o parental não
 * remonta este bridge.
 * ------------------------------------------------------------------------ */

type GateKind = 'movie' | 'series';

const CATEGORY_CHANNEL: Record<GateKind | 'live', string> = {
    movie: 'categories:get-vod',
    series: 'categories:get-series',
    live: 'categories:get-live',
};

interface RawCategory { category_id: string; category_name: string }

const loadCategories = async (kind: GateKind | 'live'): Promise<RawCategory[]> => {
    const result = await window.ipcRenderer.invoke(CATEGORY_CHANNEL[kind]).catch(() => null) as
        { success?: boolean; data?: unknown } | null;
    return result?.success ? asList<RawCategory>(result.data) : [];
};

const currentGateState = (): ContentGateState => {
    const config = parentalService.getConfig();
    return {
        isKidsProfile: profileService.getActiveProfile()?.isKids === true,
        parentalEnabled: config.enabled,
        blockAdultCategories: config.blockAdultCategories,
        sessionUnlocked: parentalService.isSessionUnlocked(),
    };
};

interface CatalogGate {
    state: ContentGateState;
    blockedCategoryIds: Set<string>;
    hiddenNames: Set<string>;
    cachedRatings: Map<string, string | null>;
}

const loadCatalogGate = async (kind: GateKind): Promise<CatalogGate> => {
    const state = currentGateState();
    const gate: CatalogGate = { state, blockedCategoryIds: new Set(), hiddenNames: new Set(), cachedRatings: new Map() };
    if (isContentGateOff(state)) return gate;
    if (shouldBlockAdultCategories(state)) {
        for (const cat of await loadCategories(kind)) {
            if (isCategoryNameBlocked(cat.category_name || '')) gate.blockedCategoryIds.add(String(cat.category_id));
        }
    }
    if (state.isKidsProfile) {
        gate.hiddenNames = new Set(await indexedDBCache.getHiddenItems(kind).catch(() => [] as string[]));
    }
    if (isParentalActive(state)) {
        // Perfil infantil: o título liberado pelo responsável não é
        // escondido pela classificação errada da TMDB (D115) — igual à TV.
        const opcoes = { ignorarLiberados: state.isKidsProfile };
        gate.cachedRatings = await (kind === 'series'
            ? indexedDBCache.getAllCachedSeries(opcoes)
            : indexedDBCache.getAllCachedMovies(opcoes)
        ).catch(() => new Map<string, string | null>());
    }
    return gate;
};

const passesGate = (gate: CatalogGate, name: string, categoryIds: string[]): boolean =>
    isItemVisibleUnderGate({
        categoryIds,
        name,
        blockedCategoryIds: gate.blockedCategoryIds,
        hiddenNames: gate.hiddenNames,
        cachedRatings: gate.cachedRatings,
        isRatingBlocked: rating => parentalService.isContentBlocked(rating),
        state: gate.state,
    });

const seriesCategoryIds = (series: SeriesItem): string[] => toCategoryIds(series.category_id);

/** Gate da TV ao vivo: blacklist do parental + whitelist do perfil infantil. */
const loadLiveGate = async (): Promise<{ blockedCategoryIds: Set<string>; allowedCategoryIds: Set<string> | null }> => {
    const state = currentGateState();
    if (isContentGateOff(state)) return { blockedCategoryIds: new Set(), allowedCategoryIds: null };
    const blockedCategoryIds = new Set<string>();
    const allowedCategoryIds = state.isKidsProfile ? new Set<string>() : null;
    const blockAdult = shouldBlockAdultCategories(state);
    for (const cat of await loadCategories('live')) {
        const id = String(cat.category_id);
        const name = cat.category_name || '';
        if (blockAdult && isCategoryNameBlocked(name)) blockedCategoryIds.add(id);
        if (allowedCategoryIds && isCategoryNameKidsAllowed(name)) allowedCategoryIds.add(id);
    }
    return { blockedCategoryIds, allowedCategoryIds };
};

/* ------------------------------------------------------------------------ *
 * 🔎 D106: listas do provedor que a busca do celular reusa por um instante.
 *
 * A busca do topo do controle web manda, a cada pausa da digitação,
 * requestCatalog + requestSeries + requestLiveSearch de uma vez — e cada um
 * trazia a lista INTEIRA do provedor pelo IPC (clonagem estrutural do acervo
 * todo) e refazia toLowerCase() em cada nome. As três listas ficam guardadas
 * por LISTA_DA_BUSCA_TTL_MS, já com o índice de nomes em minúsculas. O GATE
 * (perfil infantil / parental) NÃO entra aqui: continua relido a cada pedido.
 * ------------------------------------------------------------------------ */

const LISTA_DA_BUSCA_TTL_MS = 30_000;

type CanalDaBusca = 'streams:get-vod' | 'streams:get-series' | 'streams:get-live';

/** A lista do provedor e, na mesma ordem, o nome de cada item em minúsculas. */
interface ListaIndexada<T> { itens: T[]; nomes: string[] }

const LISTA_VAZIA: ListaIndexada<never> = { itens: [], nomes: [] };

/**
 * Perfil + playlist de agora. A lista guardada so vale no contexto em que foi
 * baixada: outro perfil ou outra playlist derruba a guardada na hora (N154),
 * sem esperar o prazo.
 */
const contextoDasListas = (): string => `${profileService.getActiveProfile()?.id ?? ''}|${getActivePlaylistId()}`;

/** Indice id -> item de cada lista, montado UMA vez por lista (N154). */
const indicesPorId = new WeakMap<object, Map<string, unknown>>();
const acharPorId = <T,>(lista: ListaIndexada<T>, campo: 'stream_id' | 'series_id', id: string): T | undefined => {
    let indice = indicesPorId.get(lista);
    if (!indice) {
        indice = new Map();
        for (const item of lista.itens) {
            const chave = (item as Record<string, unknown> | null | undefined)?.[campo];
            if (chave !== undefined && chave !== null && !indice.has(String(chave))) indice.set(String(chave), item);
        }
        indicesPorId.set(lista, indice);
    }
    return indice.get(id) as T | undefined;
};

/** Registro de um download recebido do celular (payload do main, item 12). */
interface TransferEntry {
    id?: string;
    kind?: string;
    title?: string;
    seriesName?: string;
    season?: number;
    episode?: number;
    filePath?: string;
    size?: number;
}

type CastTargetType = 'chromecast' | 'dlna' | 'airplay';
interface CastTarget { deviceId: string; deviceType: CastTargetType }
interface DiscoverResult { success: boolean; devices?: { id: string | number; name: string }[] }

export function WebRemoteBridge() {
    // A chave da TMDB tem que estar no main ANTES de alguem abrir o /setup —
    // o espelho do `setTmdbApiKey` so dispara quando a chave muda, e quem ja
    // tem uma configurada nunca mudaria nada. Aqui e o lugar: este e o
    // componente que existe justamente pra servir o controle web.
    useEffect(() => { espelharChaveTmdbNoMain(); }, []);

    // Last fetched movie list, so castMovie can look up the container.
    const moviesRef = useRef<Map<string, VodMovie>>(new Map());
    // Last fetched episodes (across a series' seasons), for castEpisode. Carries
    // the series/season/episode so a cast started here can write watch progress.
    const episodesRef = useRef<Map<string, { id: number | string; container: string; name: string; seriesId?: string; season?: number; episode?: number }>>(new Map());
    // What the phone is currently casting, so a poll can write "continue watching"
    // progress back to the local history (the loop the app records when it plays).
    const castingRef = useRef<
        | { kind: 'movie'; id: string; name: string }
        | { kind: 'episode'; seriesId: string; season: number; episode: number }
        | null
    >(null);
    // Last discovered cast targets, so a target id from the phone resolves a name.
    const devicesRef = useRef<Map<string, { name: string; type: CastTargetType }>>(new Map());
    // Resume positions (seconds) for "continue watching" items, keyed by
    // "movie:<id>" / "ep:<episodeId>", so a cast started from that tab resumes.
    const resumeRef = useRef<Map<string, number>>(new Map());

    // 📥 Item 12: um download enviado pelo celular chegou pelo /transfer —
    // registra como concluído pra aparecer na página de Downloads.
    //
    // O evento é fire-and-forget do main: se este bridge não estiver montado
    // (reload, crash-restart, boot) ele se perde e o arquivo fica órfão com o
    // celular reportando sucesso. Por isso o main guarda um manifest e aqui a
    // gente reconcilia as pendências ao montar, confirmando cada id registrado.
    useEffect(() => {
        // Falhou o registro? Devolve false pra pendência NÃO sair do manifest
        // (a próxima montagem tenta de novo em vez de perder o arquivo).
        const register = async (entry: TransferEntry) => {
            if (!entry?.filePath || !entry.title) return false;
            try {
                await downloadService.registerReceived({
                    title: entry.title,
                    kind: entry.kind === 'episode' ? 'episode' : 'movie',
                    filePath: entry.filePath,
                    size: entry.size ?? 0,
                    transferId: entry.id,
                    seriesName: entry.seriesName,
                    season: entry.season,
                    episode: entry.episode,
                });
                return true;
            } catch (error) {
                console.warn('[WebRemoteBridge] transferência não registrada:', error);
                return false;
            }
        };
        const consume = (ids: string[]) => {
            if (ids.length === 0) return;
            void window.ipcRenderer.invoke('transfer:consume', { ids }).catch(() => undefined);
        };

        const onReceived = (_event: unknown, payload: TransferEntry) => {
            void register(payload).then(ok => { if (ok && payload.id) consume([payload.id]); });
        };
        window.ipcRenderer.on('transfer:received', onReceived);

        void (async () => {
            const res = await window.ipcRenderer.invoke('transfer:pending').catch(() => null) as
                { success: boolean; items?: TransferEntry[] } | null;
            const done: string[] = [];
            for (const entry of res?.items ?? []) {
                if (await register(entry) && entry.id) done.push(entry.id);
            }
            consume(done);
        })();

        return () => { window.ipcRenderer.off('transfer:received', onReceived); };
    }, []);

    useEffect(() => {
        const sendCastResult = (status: 'ok' | 'no-device' | 'error', deviceName = '') =>
            window.ipcRenderer.send('web-remote:cast-result', { status, deviceName });

        // 👶 Filtrar a listagem não basta: o celular guarda os ids da lista
        // anterior e o perfil pode ter virado infantil no meio. Todo caminho
        // que RESOLVE uma URL revalida o gate agora, não no envio da lista.
        const movieAllowed = async (movieId: string): Promise<boolean> => {
            const gate = await loadCatalogGate('movie');
            if (isContentGateOff(gate.state)) return true;
            const movie = moviesRef.current.get(movieId);
            if (!movie) return false;
            return passesGate(gate, movie.name || '', toCategoryIds(movie.category_id));
        };

        const liveChannelAllowed = async (channelId: string): Promise<boolean> => {
            const liveGate = await loadLiveGate();
            if (liveGate.blockedCategoryIds.size === 0 && liveGate.allowedCategoryIds === null) return true;
            // Lista guardada (D106/N154): checar um canal nao baixa nem varre o catalogo de novo.
            const found = acharPorId(await listaDaBusca<LiveChannel>('streams:get-live'), 'stream_id', channelId);
            if (!found) return false;
            return isLiveCategoryVisible(String(found.category_id ?? ''), liveGate);
        };

        const seriesAllowed = async (seriesId: string): Promise<boolean> => {
            const gate = await loadCatalogGate('series');
            if (isContentGateOff(gate.state)) return true;
            const found = acharPorId(await listaDaBusca<SeriesItem>('streams:get-series'), 'series_id', seriesId);
            if (!found) return false; // fora do catálogo desta conta: nada a liberar
            return passesGate(gate, found.name || '', seriesCategoryIds(found));
        };

        // 🔎 D106: a lista (ou o pedido em voo) de cada catálogo que a busca do
        // celular consulta. O prazo solta a memória sozinho; falha do IPC não
        // fica guardada; desmontar desarma tudo.
        const listasDaBusca = new Map<CanalDaBusca, {
            lista: Promise<ListaIndexada<unknown>>;
            prazo: ReturnType<typeof setTimeout>;
            contexto: string;
        }>();
        const esquecerLista = (canal: CanalDaBusca) => {
            clearTimeout(listasDaBusca.get(canal)?.prazo);
            listasDaBusca.delete(canal);
        };
        const esquecerTodasAsListas = () => {
            for (const canal of [...listasDaBusca.keys()]) esquecerLista(canal);
        };
        // Catalogo atualizado (refresh periodico): a lista guardada ja e velha.
        window.addEventListener(CATALOG_REFRESH_EVENT, esquecerTodasAsListas);
        const listaDaBusca = <T,>(canal: CanalDaBusca): Promise<ListaIndexada<T>> => {
            const guardada = listasDaBusca.get(canal);
            if (guardada && guardada.contexto === contextoDasListas()) return guardada.lista as Promise<ListaIndexada<T>>;
            if (guardada) esquecerLista(canal); // outro perfil/playlist (N154)
            const lista = (window.ipcRenderer.invoke(canal) as Promise<{ success?: boolean; data?: unknown } | null>)
                .catch(() => null)
                .then((result): ListaIndexada<unknown> => {
                    if (!result?.success) {
                        // Falhou: a próxima busca tenta de novo em vez de herdar o
                        // vazio — sem derrubar um pedido mais novo do mesmo canal.
                        if (listasDaBusca.get(canal)?.lista === lista) esquecerLista(canal);
                        return LISTA_VAZIA;
                    }
                    const itens = asList<{ name?: unknown }>(result.data);
                    return { itens, nomes: itens.map(item => String(item?.name ?? '').toLowerCase()) };
                });
            listasDaBusca.set(canal, {
                lista,
                prazo: setTimeout(() => listasDaBusca.delete(canal), LISTA_DA_BUSCA_TTL_MS),
                contexto: contextoDasListas(),
            });
            return lista as Promise<ListaIndexada<T>>;
        };

        // Push the movie list; with a query, filter the WHOLE catalog server-side
        // (not just the first 400 the phone happened to load) — the list comes
        // from listaDaBusca (D106), so a burst of searches crosses the IPC once.
        const pushCatalog = async (query = '') => {
            const acervo = await listaDaBusca<VodMovie>('streams:get-vod');
            // 👶 Só sai daqui o que a grade do desktop mostraria — inclusive no
            // `moviesRef`, que é o que o castMovie do celular consegue resolver.
            const gate = await loadCatalogGate('movie');
            const q = query.trim().toLowerCase();
            const map = new Map<string, VodMovie>();
            const matches: VodMovie[] = [];
            acervo.itens.forEach((m, i) => {
                if (!passesGate(gate, m.name || '', toCategoryIds(m.category_id))) return;
                map.set(String(m.stream_id), m);
                if (!q || acervo.nomes[i].includes(q)) matches.push(m);
            });
            moviesRef.current = map;
            window.ipcRenderer.send('web-remote:catalog', {
                query,
                items: matches.slice(0, 400).map(m => ({
                    id: String(m.stream_id),
                    name: m.name,
                    cover: m.stream_icon || '',
                })),
            });
        };

        // Live channels matching the phone's global search — straight from the
        // main-cached list, so it works even with the LiveTV page closed.
        const pushLiveSearch = async (query = '') => {
            const q = query.trim().toLowerCase();
            if (!q) {
                window.ipcRenderer.send('web-remote:live-results', { items: [] });
                return;
            }
            const canais = await listaDaBusca<LiveChannel>('streams:get-live');
            // 👶 Mesmo gate da TV ao vivo (categoria adulta fora, perfil
            // infantil só nas categorias infantis).
            const liveGate = await loadLiveGate();
            const matches = canais.itens.filter((c, i) =>
                canais.nomes[i].includes(q)
                && isLiveCategoryVisible(String(c.category_id ?? ''), liveGate));
            window.ipcRenderer.send('web-remote:live-results', {
                items: matches.slice(0, 100).map(c => ({
                    id: String(c.stream_id), name: c.name, logo: c.stream_icon || '',
                })),
            });
        };

        // Discover every cast technology and push a flat, typed list to the phone.
        const pushDevices = async () => {
            const [cc, dl, ap] = await Promise.all([
                window.ipcRenderer.invoke('cast:discover').catch(() => null) as Promise<DiscoverResult | null>,
                window.ipcRenderer.invoke('dlna:discover').catch(() => null) as Promise<DiscoverResult | null>,
                window.ipcRenderer.invoke('airplay:discover').catch(() => null) as Promise<DiscoverResult | null>,
            ]);
            const map = new Map<string, { name: string; type: CastTargetType }>();
            const items: { id: string; name: string; type: CastTargetType }[] = [];
            const add = (list: DiscoverResult | null, type: CastTargetType) => {
                for (const d of list?.devices ?? []) {
                    const id = String(d.id);
                    if (!id || !d.name) continue;
                    map.set(id, { name: d.name, type });
                    items.push({ id, name: d.name, type });
                }
            };
            add(cc, 'chromecast');
            add(dl, 'dlna');
            add(ap, 'airplay');
            devicesRef.current = map;
            window.ipcRenderer.send('web-remote:devices', { items });
        };

        // Resume a Chromecast to a saved position: the castv2 LOAD has no
        // currentTime field, so we SEEK once the media session is up.
        const resumeChromecast = (seconds: number) => {
            if (seconds <= 5) return; // not worth resuming a few seconds in
            setTimeout(() => { void window.ipcRenderer.invoke('cast:seek', { seconds }).catch(() => undefined); }, 1500);
        };

        // Cast a resolved playlist to a chosen device (or the first Chromecast when
        // the phone sent no target). Chromecast honours the whole queue; DLNA and
        // AirPlay have no queue protocol, so they start the first item. `resumeAt`
        // (seconds) resumes a Chromecast from where it was left off.
        const startCast = async (items: CastQueueItem[], target?: CastTarget, resumeAt = 0): Promise<boolean> => {
            const queue = items.filter(i => i.url);
            if (queue.length === 0) { sendCastResult('error'); return false; }
            const first = queue[0];

            if (target) {
                const name = devicesRef.current.get(target.deviceId)?.name ?? '';
                let ok: boolean;
                if (target.deviceType === 'chromecast') {
                    if (queue.length > 1) {
                        const r = await window.ipcRenderer.invoke('cast:play-queue', { deviceId: target.deviceId, items: queue })
                            .catch(() => null) as { success: boolean } | null;
                        ok = !!r?.success;
                    } else {
                        const r = await window.ipcRenderer.invoke('cast:play', {
                            deviceId: target.deviceId, url: first.url, title: first.title, live: false,
                        }).catch(() => null) as { success: boolean } | null;
                        ok = !!r?.success;
                    }
                } else if (target.deviceType === 'dlna') {
                    const r = await window.ipcRenderer.invoke('dlna:cast', {
                        deviceId: target.deviceId, url: first.url, title: first.title,
                    }).catch(() => null) as { success: boolean } | null;
                    ok = !!r?.success;
                } else {
                    const r = await window.ipcRenderer.invoke('airplay:cast', {
                        deviceId: target.deviceId, url: first.url, title: first.title,
                    }).catch(() => null) as { success: boolean } | null;
                    ok = !!r?.success;
                }
                if (ok && resumeAt > 0 && target.deviceType === 'chromecast') resumeChromecast(resumeAt);
                sendCastResult(ok ? 'ok' : 'error', name);
                // Only a Chromecast reports position back for the history poll.
                return ok && target.deviceType === 'chromecast';
            }

            // No explicit target: legacy behaviour — first Chromecast on the LAN.
            const discover = await window.ipcRenderer.invoke('cast:discover').catch(() => null) as DiscoverResult | null;
            const device = discover?.devices?.[0];
            if (!device) { sendCastResult('no-device'); return false; }
            const deviceId = String(device.id);
            let ok: boolean;
            if (queue.length > 1) {
                const r = await window.ipcRenderer.invoke('cast:play-queue', { deviceId, items: queue })
                    .catch(() => null) as { success: boolean } | null;
                ok = !!r?.success;
            } else {
                const r = await window.ipcRenderer.invoke('cast:play', {
                    deviceId, url: first.url, title: first.title, live: false,
                }).catch(() => null) as { success: boolean } | null;
                ok = !!r?.success;
            }
            if (ok && resumeAt > 0) resumeChromecast(resumeAt); // default target is a Chromecast
            sendCastResult(ok ? 'ok' : 'error', device.name);
            return ok; // default target is a Chromecast → position is pollable
        };

        const castMovie = async (movieId: string, target?: CastTarget) => {
            const movie = moviesRef.current.get(movieId);
            if (!movie || !(await movieAllowed(movieId))) { sendCastResult('error'); return; }
            const urlRes = await window.ipcRenderer.invoke('streams:get-vod-url', {
                streamId: movie.stream_id,
                container: movie.container_extension || 'mp4',
            }).catch(() => null) as { success: boolean; url?: string } | null;
            const pollable = await startCast([{ url: urlRes?.url ?? '', title: movie.name }], target, resumeRef.current.get('movie:' + movieId) ?? 0);
            castingRef.current = pollable ? { kind: 'movie', id: movieId, name: movie.name } : null;
        };

        const castMovieQueue = async (movieIds: string[], target?: CastTarget) => {
            // Gate lido uma vez pra fila inteira (por item seriam N idas ao main).
            const gate = await loadCatalogGate('movie');
            const queue: CastQueueItem[] = [];
            for (const id of movieIds) {
                const movie = moviesRef.current.get(id);
                if (!movie || !passesGate(gate, movie.name || '', toCategoryIds(movie.category_id))) continue;
                const urlRes = await window.ipcRenderer.invoke('streams:get-vod-url', {
                    streamId: movie.stream_id,
                    container: movie.container_extension || 'mp4',
                }).catch(() => null) as { success: boolean; url?: string } | null;
                if (urlRes?.success && urlRes.url) queue.push({ url: urlRes.url, title: movie.name });
            }
            await startCast(queue, target);
            castingRef.current = null; // queues aren't single-item progress-tracked
        };

        const pushSeries = async (query = '') => {
            const acervo = await listaDaBusca<SeriesItem>('streams:get-series');
            const gate = await loadCatalogGate('series');
            const q = query.trim().toLowerCase();
            const matches = acervo.itens.filter((s, i) =>
                (!q || acervo.nomes[i].includes(q)) && passesGate(gate, s.name || '', seriesCategoryIds(s)));
            window.ipcRenderer.send('web-remote:series', {
                query,
                items: matches.slice(0, 400).map(s => ({
                    id: String(s.series_id), name: s.name, cover: s.cover || '',
                })),
            });
        };

        const pushSeriesInfo = async (seriesId: string) => {
            // Série bloqueada: responde vazio em vez de resolver os episódios
            // (é o que alimenta o episodesRef, de onde sai a URL do castEpisode).
            if (!(await seriesAllowed(seriesId))) {
                window.ipcRenderer.send('web-remote:series-info', { seriesId, episodes: [] });
                return;
            }
            const result = await window.ipcRenderer.invoke('series:get-info', { seriesId }).catch(() => null) as
                { success: boolean; info?: { episodes?: Record<string, Episode[]> } } | null;
            const seasons = result?.success ? (result.info?.episodes ?? {}) : {};
            const episodes: { id: string; label: string }[] = [];
            const map = new Map<string, { id: number | string; container: string; name: string; seriesId?: string; season?: number; episode?: number }>();
            for (const seasonNum of Object.keys(seasons).sort((a, b) => Number(a) - Number(b))) {
                for (const ep of seasons[seasonNum] ?? []) {
                    const id = String(ep.id);
                    const tag = `T${seasonNum}E${ep.episode_num}`;
                    const label = ep.title ? `${tag} · ${ep.title}` : tag;
                    episodes.push({ id, label });
                    map.set(id, {
                        id: ep.id, container: ep.container_extension || 'mp4', name: label,
                        seriesId, season: Number(seasonNum), episode: Number(ep.episode_num),
                    });
                }
            }
            // Merge (don't wipe) so episodes resolved for "continue watching"
            // survive a drill-down into another series and vice-versa.
            for (const [k, v] of map) episodesRef.current.set(k, v);
            window.ipcRenderer.send('web-remote:series-info', { seriesId, episodes });
        };

        // Build the "continue watching" list (movies + the resume episode of each
        // in-progress series), resolving the episode stream ids so a tap can cast
        // straight to them, and record resume positions for a seek-after-load.
        const pushContinue = async () => {
            // 👶 O histórico não é porta de fuga do gate: o que sumiu da grade
            // não pode voltar pelo "continuar assistindo" do celular.
            const movieGate = await loadCatalogGate('movie');
            const movieGateOn = !isContentGateOff(movieGate.state);
            const seriesGate = await loadCatalogGate('series');
            const seriesGateOn = !isContentGateOff(seriesGate.state);

            // Listas guardadas (D106/N154) e so os itens em andamento sao
            // consultados por id: nada de baixar nem varrer o catalogo todo.
            const vodLista = await listaDaBusca<VodMovie>('streams:get-vod');
            const seriesLista = await listaDaBusca<SeriesItem>('streams:get-series');
            const filmeLiberado = (id: string): VodMovie | undefined => {
                const m = acharPorId(vodLista, 'stream_id', id);
                return m && passesGate(movieGate, m.name || '', toCategoryIds(m.category_id)) ? m : undefined;
            };

            const items: { kind: 'movie' | 'series'; castId: string; name: string; cover: string; pct: number; at: number }[] = [];

            for (const id of movieProgressService.getMoviesInProgress()) {
                const p = movieProgressService.getMoviePositionById(id);
                if (!p || p.completed) continue;
                const movie = filmeLiberado(String(id));
                if (movie) moviesRef.current.set(String(id), movie);
                if (movieGateOn && !movie) continue; // fora da lista liberada
                resumeRef.current.set('movie:' + id, p.currentTime || 0);
                items.push({
                    kind: 'movie', castId: String(id), name: p.movieName || movie?.name || 'Filme',
                    cover: movie?.stream_icon || '', pct: Math.round(p.progress || 0), at: p.watchedAt || 0,
                });
            }

            for (const [seriesId, sp] of watchProgressService.getContinueWatching()) {
                const serie = acharPorId(seriesLista, 'series_id', String(seriesId));
                const serieLiberada = !!serie && passesGate(seriesGate, serie.name || '', seriesCategoryIds(serie));
                if (seriesGateOn && !serieLiberada) continue;
                const info = await window.ipcRenderer.invoke('series:get-info', { seriesId }).catch(() => null) as
                    { success: boolean; info?: { episodes?: Record<string, Episode[]> } } | null;
                const seasonEps = info?.success ? (info.info?.episodes?.[String(sp.lastWatchedSeason)] ?? []) : [];
                const ep = seasonEps.find(e => Number(e.episode_num) === sp.lastWatchedEpisode);
                if (!ep) continue;
                const episodeId = String(ep.id);
                const tag = `T${sp.lastWatchedSeason}E${sp.lastWatchedEpisode}`;
                episodesRef.current.set(episodeId, {
                    id: ep.id, container: ep.container_extension || 'mp4', name: `${sp.seriesName} · ${tag}`,
                    seriesId, season: sp.lastWatchedSeason, episode: sp.lastWatchedEpisode,
                });
                const prog = watchProgressService.getEpisodeProgress(seriesId, sp.lastWatchedSeason, sp.lastWatchedEpisode);
                const cur = prog?.currentTime || 0, dur = prog?.duration || 0;
                resumeRef.current.set('ep:' + episodeId, cur);
                items.push({
                    kind: 'series', castId: episodeId, name: `${sp.seriesName} · ${tag}`,
                    cover: serie?.cover || '', pct: dur > 0 ? Math.round((cur / dur) * 100) : 0, at: sp.lastWatchedAt || 0,
                });
            }

            items.sort((a, b) => b.at - a.at);
            window.ipcRenderer.send('web-remote:continue', {
                items: items.slice(0, 40).map(({ kind, castId, name, cover, pct }) => ({ kind, castId, name, cover, pct })),
            });
        };

        // Habit-based "porque você assistiu" rows for the phone's Continuar tab —
        // same engine as the Home page, fed by the main-cached catalog lists.
        const pushRecommended = async () => {
            // 👶 As recomendações saem do catálogo JÁ filtrado — o motor de
            // afinidade não pode sugerir o que a grade esconde.
            const movieGate = await loadCatalogGate('movie');
            const seriesGate = await loadCatalogGate('series');
            // Listas guardadas (D106/N154): sem baixar o catalogo de novo.
            const vod = (await listaDaBusca<VodMovie>('streams:get-vod')).itens
                .filter(m => passesGate(movieGate, m.name || '', toCategoryIds(m.category_id)));
            // Register the movies so a castMovie for a recommended id resolves.
            for (const m of vod) moviesRef.current.set(String(m.stream_id), m);
            const series = (await listaDaBusca<SeriesItem>('streams:get-series')).itens
                .filter(s => passesGate(seriesGate, s.name || '', seriesCategoryIds(s)));
            const groups = await getHomeRecommendations(
                vod as unknown as RecMovie[],
                series as unknown as RecSeries[],
            ).catch(() => []);
            window.ipcRenderer.send('web-remote:recommended', {
                groups: groups.slice(0, 5).map(g => ({
                    seed: g.seedName,
                    items: g.items.slice(0, 12).map(r => r.kind === 'vod'
                        ? {
                            kind: 'movie',
                            id: String((r.item as RecMovie).stream_id),
                            name: r.item.name,
                            cover: (r.item as RecMovie).stream_icon || (r.item as RecMovie).cover || '',
                        }
                        : {
                            kind: 'series',
                            id: String((r.item as RecSeries).series_id),
                            name: r.item.name,
                            cover: (r.item as RecSeries).cover || '',
                        }),
                })),
            });
        };

        const castEpisode = async (episodeId: string, target?: CastTarget) => {
            const ep = episodesRef.current.get(episodeId);
            if (!ep) { sendCastResult('error'); return; }
            if (ep.seriesId && !(await seriesAllowed(ep.seriesId))) { sendCastResult('error'); return; }
            const urlRes = await window.ipcRenderer.invoke('streams:get-series-url', {
                streamId: ep.id, container: ep.container,
            }).catch(() => null) as { success: boolean; url?: string } | null;
            const pollable = await startCast([{ url: urlRes?.url ?? '', title: ep.name }], target, resumeRef.current.get('ep:' + episodeId) ?? 0);
            castingRef.current = pollable && ep.seriesId && ep.season != null && ep.episode != null
                ? { kind: 'episode', seriesId: ep.seriesId, season: ep.season, episode: ep.episode }
                : null;
        };

        // REC from the phone's guide: resolve the live URL and start the DVR
        // (same ffmpeg pipeline as the player's record button). Works from any
        // page — the bridge lives at the app root.
        const recordChannel = async (channelId: string, channelName: string) => {
            const name = channelName || 'Canal';
            // 👶 Gravar é outra forma de assistir: o arquivo do canal bloqueado
            // voltaria pro celular pelo /recording. Mesmo gate da TV ao vivo.
            if (!(await liveChannelAllowed(channelId))) {
                window.ipcRenderer.send('web-remote:record-result', { status: 'error', name });
                return;
            }
            const urlRes = await window.ipcRenderer.invoke('streams:get-live-url', { streamId: channelId })
                .catch(() => null) as { success: boolean; url?: string } | null;
            if (!urlRes?.success || !urlRes.url) {
                window.ipcRenderer.send('web-remote:record-result', { status: 'error', name });
                return;
            }
            const rec = await window.ipcRenderer.invoke('dvr:start', { url: urlRes.url, channelName: name })
                .catch(() => null) as { success: boolean; id?: string } | null;
            // The id lets the phone toggle this row to ⏹ (stopRecord).
            window.ipcRenderer.send('web-remote:record-result', {
                status: rec?.success ? 'ok' : 'error', name, id: rec?.id ?? '',
            });
        };

        // 🗑 on a finished file: resolve the name back to its safe absolute path
        // (dvr:delete-file only accepts paths inside the recordings folder).
        const deleteRecording = async (name: string) => {
            const filesRes = await window.ipcRenderer.invoke('dvr:list-files').catch(() => null) as
                { success: boolean; files?: { name: string; path: string; recording: boolean }[] } | null;
            const file = (filesRes?.files ?? []).find(f => f.name === name && !f.recording);
            if (!file) {
                window.ipcRenderer.send('web-remote:record-result', { status: 'error', name });
                return;
            }
            if (getProtectedRecordings().has(file.path)) {
                window.ipcRenderer.send('web-remote:record-result', { status: 'protected', name })
                return
            }
            const res = await window.ipcRenderer.invoke('dvr:delete-file', { path: file.path })
                .catch(() => null) as { success: boolean } | null;
            window.ipcRenderer.send('web-remote:record-result', { status: res?.success ? 'deleted' : 'error', name });
        };

        // Second tap on a 🔴 row: finalize that DVR recording.
        const stopRecord = async (id: string) => {
            const res = await window.ipcRenderer.invoke('dvr:stop', { id })
                .catch(() => null) as { success: boolean } | null;
            window.ipcRenderer.send('web-remote:record-result', {
                status: res?.success ? 'stopped' : 'error', name: '', id,
            });
        };

        // Active recordings (guide 🔴 rows + the Controle tab's Gravações card),
        // the latest finished files and the pending EPG schedules, so the phone
        // sees the whole DVR (active → ready → scheduled).
        const pushRecordings = async () => {
            const res = await window.ipcRenderer.invoke('dvr:active').catch(() => null) as
                { success: boolean; recordings?: { id: string; channelName: string; seconds: number }[] } | null;
            const filesRes = await window.ipcRenderer.invoke('dvr:list-files').catch(() => null) as
                { success: boolean; files?: { name: string; path: string; sizeBytes: number; recording: boolean }[] } | null;
            const scheduled = scheduledRecordingService.list()
                .slice()
                .sort((a, b) => (Date.parse(a.startIso) || 0) - (Date.parse(b.startIso) || 0))
                .slice(0, 10)
                .map(s => ({ id: s.id, title: s.title, channelName: s.channelName, startIso: s.startIso }));
            window.ipcRenderer.send('web-remote:recordings', {
                items: (res?.recordings ?? []).map(r => ({ id: r.id, channelName: r.channelName, seconds: r.seconds })),
                files: (filesRes?.files ?? []).filter(f => !f.recording).slice(0, 10)
                    .map(f => ({ name: f.name, sizeMb: Math.round(f.sizeBytes / 1048576), locked: getProtectedRecordings().has(f.path) })),
                scheduled,
            });
        };

        // ✏️ Renomeia uma gravação pronta a pedido do celular (resolve name→path).
        const renameRecording = async (name: string, newName: string) => {
            const filesRes = await window.ipcRenderer.invoke('dvr:list-files').catch(() => null) as
                { success: boolean; files?: { name: string; path: string; recording: boolean }[] } | null;
            const file = (filesRes?.files ?? []).find(f => f.name === name && !f.recording);
            const res = file && newName.trim()
                ? await window.ipcRenderer.invoke('dvr:rename-file', { path: file.path, name: newName.trim() })
                    .catch(() => null) as { success: boolean; path?: string } | null
                : null;
            // 🔐 Mesmo motivo do confirmRename do desktop: a marca de protegida
            // é por CAMINHO, e o rename cria um caminho novo. Renomear pelo
            // celular desligava a proteção — inclusive a que faz o 🗑 do
            // próprio celular recusar o arquivo.
            if (file && res?.success && res.path) renameProtectedRecording(file.path, res.path);
            window.ipcRenderer.send('web-remote:record-result', { status: res?.success ? 'renamed' : 'error', name });
            void pushRecordings();
        };

        // 🔐 Alterna a proteção contra exclusão (mesma flag do sweep do desktop).
        const toggleProtect = async (name: string) => {
            const filesRes = await window.ipcRenderer.invoke('dvr:list-files').catch(() => null) as
                { success: boolean; files?: { name: string; path: string; recording: boolean }[] } | null;
            const file = (filesRes?.files ?? []).find(f => f.name === name && !f.recording);
            if (!file) {
                window.ipcRenderer.send('web-remote:record-result', { status: 'error', name });
                return;
            }
            toggleProtectedRecording(file.path);
            const lockedNow = getProtectedRecordings().has(file.path);
            window.ipcRenderer.send('web-remote:record-result', { status: lockedNow ? 'protected' : 'unprotected', name });
            void pushRecordings();
        };

        // ⭐ Favoritos pro app do celular (ids do provedor — mesmo servidor casa direto).
        // O addedAt vai junto pro celular resolver por last-write-wins: sem o
        // carimbo, o favorito apagado LÁ voltava a cada reconexão.
        const pushFavorites = () => {
            const items = favoritesService.getAll().slice(0, 200)
                .map(f => ({ id: f.id, type: f.type, title: f.title, addedAt: Date.parse(f.addedAt) || 0 }));
            window.ipcRenderer.send('web-remote:favorites', { items });
        };

        // 🖐️ Trackpad do celular: swipes viram teclas de navegação no app.
        const dispatchNavKey = (key: string) => {
            const keyMap: Record<string, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: 'Enter', back: 'Escape' };
            const mapped = keyMap[key];
            if (!mapped) return;
            document.dispatchEvent(new KeyboardEvent('keydown', { key: mapped, bubbles: true, cancelable: true }));
        };

        // ✖ on a scheduled row: unarm the timer (and stop it if already recording).
        const cancelSchedule = (id: string) => {
            const exists = scheduledRecordingService.list().some(s => s.id === id);
            if (exists) scheduledRecordingService.remove(id);
            window.ipcRenderer.send('web-remote:record-result', { status: exists ? 'cancelled' : 'error', name: '', id });
        };

        const asTarget = (v: unknown): CastTarget | undefined => {
            const t = v as Partial<CastTarget> | undefined;
            return t && typeof t.deviceId === 'string' && t.deviceId ? t as CastTarget : undefined;
        };

        // 📊 Stats rápidas pro controle web (hoje / últimos 7 dias / streak).
        const pushStats = () => {
            const stats = usageStatsService.getStats();
            const today = diaLocal(new Date());
            const todaySeconds = stats.dailyStats.find(d => d.date === today)?.totalSeconds || 0;
            const cutoff = Date.now() - 7 * 86400_000;
            const weekSeconds = stats.dailyStats
                .filter(d => Date.parse(d.date + 'T12:00:00') >= cutoff)
                .reduce((sum, d) => sum + d.totalSeconds, 0);
            window.ipcRenderer.send('web-remote:stats', { todaySeconds, weekSeconds, streak: stats.watchStreak || 0 });
        };

        // ⏰ Lembretes do guia pro celular (id + título + horário).
        const pushReminders = () => {
            const items = reminderService.list().map(reminder => ({
                id: reminder.id,
                title: reminder.title,
                channelName: reminder.channelName,
                startIso: reminder.startIso,
            }));
            window.ipcRenderer.send('web-remote:reminders', { items });
        };

        // 🔄 Item 11: sync de posições PC ↔ celular. Filme casa por stream_id;
        // episódio casa por nome da série (cache id ↔ nome montado sob demanda).
        let applyingRemoteProgress = false;
        let seriesNameCache: Map<string, string> | null = null;
        const loadSeriesNames = async (): Promise<Map<string, string>> => {
            if (seriesNameCache) return seriesNameCache;
            const result = await window.ipcRenderer.invoke('streams:get-series').catch(() => null) as
                { success: boolean; data?: SeriesItem[] } | null;
            const map = new Map<string, string>();
            for (const s of (result?.success ? result.data ?? [] : [])) map.set(String(s.series_id), s.name || '');
            seriesNameCache = map;
            return map;
        };
        const applyRemoteProgress = async (raw: unknown) => {
            const report = (raw ?? {}) as { kind?: string; movieId?: string; title?: string; season?: number; episode?: number; positionSec?: number; durationSec?: number; updatedAt?: number; profile?: string };
            const positionSec = Number(report.positionSec), durationSec = Number(report.durationSec), updatedAt = Number(report.updatedAt);
            if (!Number.isFinite(positionSec) || !(durationSec > 0) || !Number.isFinite(updatedAt)) return;
            // Identidade de perfil e desempate vivem no progressSyncService — a
            // mesma regra que o app do celular aplica no sentido contrário.
            const sample = { positionSec, durationSec, updatedAt, profile: report.profile };
            applyingRemoteProgress = true;
            try {
                if (report.kind === 'movie' && report.movieId) {
                    applyRemoteMovieProgress(report.movieId, String(report.title ?? ''), sample);
                } else if (report.kind === 'episode' && report.title && Number.isInteger(report.season) && Number.isInteger(report.episode)) {
                    const names = await loadSeriesNames();
                    const wanted = String(report.title).trim().toLowerCase();
                    let seriesId = '';
                    for (const [id, name] of names) {
                        if (name.trim().toLowerCase() === wanted) { seriesId = id; break; }
                    }
                    if (!seriesId) return; // série fora do catálogo local — o Trakt cobre.
                    applyRemoteEpisodeProgress(seriesId, report.season!, report.episode!, sample);
                }
            } finally {
                applyingRemoteProgress = false;
            }
        };
        // O espelho de posição roda dentro do onTimeUpdate do player. Um throw
        // aqui (ex.: canal fora da whitelist do preload) sobe pelo event handler
        // do <video> e derruba a reprodução — então NUNCA deixe escapar.
        const sendProgress = (payload: unknown) => {
            try {
                window.ipcRenderer.send('web-remote:progress', payload);
            } catch (error) {
                console.warn('[WebRemoteBridge] progresso não espelhado:', error);
            }
        };
        // 🔄 Reconciliação: o celular reconectou e pediu o estado daqui. Sem
        // isto, o que o PC assistiu com o link fora do ar nunca chegava ao
        // celular — o contrato só transportava amostras ao vivo.
        const pushProgressSnapshot = () => {
            const items: { kind: 'movie' | 'episode'; movieId?: string; title: string; season?: number; episode?: number; positionSec: number; durationSec: number; updatedAt: number }[] = [];
            for (const id of movieProgressService.getMoviesInProgress()) {
                const p = movieProgressService.getMoviePositionById(id);
                if (!p || p.completed || !(p.duration > 0) || !(p.currentTime > 0)) continue;
                items.push({
                    kind: 'movie', movieId: String(id), title: p.movieName || '',
                    positionSec: p.currentTime, durationSec: p.duration, updatedAt: p.watchedAt || 0,
                });
            }
            for (const [seriesId, sp] of watchProgressService.getContinueWatching()) {
                const prog = watchProgressService.getEpisodeProgress(seriesId, sp.lastWatchedSeason, sp.lastWatchedEpisode);
                if (!prog || !(prog.duration > 0) || !(prog.currentTime > 0)) continue;
                items.push({
                    kind: 'episode', title: sp.seriesName || '',
                    season: sp.lastWatchedSeason, episode: sp.lastWatchedEpisode,
                    positionSec: prog.currentTime, durationSec: prog.duration, updatedAt: sp.lastWatchedAt || 0,
                });
            }
            const valid = items.filter(i => i.title && i.updatedAt > 0).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40);
            if (valid.length === 0) return;
            try {
                window.ipcRenderer.send('web-remote:progress-snapshot', { items: valid });
            } catch (error) {
                console.warn('[WebRemoteBridge] snapshot de progresso não enviado:', error);
            }
        };
        const onLocalProgressSample = (event: Event) => {
            if (applyingRemoteProgress) return; // eco do que o celular acabou de mandar
            const detail = (event as CustomEvent).detail as { kind?: string; movieId?: string; title?: string; seriesId?: string; season?: number; episode?: number; positionSec?: number; durationSec?: number; updatedAt?: number } | undefined;
            if (!detail) return;
            const profile = localProfileTag();
            if (detail.kind === 'movie') {
                sendProgress({ kind: 'movie', movieId: detail.movieId, title: detail.title, positionSec: detail.positionSec, durationSec: detail.durationSec, updatedAt: detail.updatedAt, profile });
            } else if (detail.kind === 'episode' && detail.seriesId) {
                void loadSeriesNames().then(names => {
                    const seriesName = names.get(String(detail.seriesId));
                    if (!seriesName) return;
                    sendProgress({ kind: 'episode', title: seriesName, season: detail.season, episode: detail.episode, positionSec: detail.positionSec, durationSec: detail.durationSec, updatedAt: detail.updatedAt, profile });
                });
            }
        };
        window.addEventListener('progress:sample', onLocalProgressSample);

        const handler = (_e: unknown, action: string, arg?: unknown, target?: unknown) => {
            if (action === 'requestCatalog') void pushCatalog(typeof arg === 'string' ? arg : '');
            else if (action === 'requestLiveSearch') void pushLiveSearch(typeof arg === 'string' ? arg : '');
            else if (action === 'requestContinue') void pushContinue();
            else if (action === 'requestRecommended') void pushRecommended();
            else if (action === 'requestStats') pushStats();
            else if (action === 'requestReminders') pushReminders();
            else if (action === 'cancelReminder') {
                if (typeof arg === 'string' && arg) reminderService.removeReminder(arg);
                pushReminders();
            }
            else if (action === 'requestDevices') void pushDevices();
            else if (action === 'recordChannel') void recordChannel(String(arg ?? ''), typeof target === 'string' ? target : '');
            else if (action === 'stopRecord') void stopRecord(String(arg ?? ''));
            else if (action === 'deleteRecording') void deleteRecording(String(arg ?? ''));
            else if (action === 'renameRecording') void renameRecording(String(arg ?? ''), String(target ?? ''));
            else if (action === 'toggleProtectRecording') void toggleProtect(String(arg ?? ''));
            else if (action === 'navKey') dispatchNavKey(String(arg ?? ''));
            else if (action === 'requestFavorites') pushFavorites();
            else if (action === 'requestRecordings') void pushRecordings();
            else if (action === 'cancelSchedule') cancelSchedule(String(arg ?? ''));
            else if (action === 'castMovie') void castMovie(String(arg ?? ''), asTarget(target));
            // 🎉 Item 40 (modo festa): o filme cai na fila manual da TV — o
            // VOD toca o próximo da fila quando o atual termina (item 32).
            else if (action === 'partyAdd') {
                const movieId = String(arg ?? '');
                void movieAllowed(movieId).then(allowed => {
                    const movie = allowed ? moviesRef.current.get(movieId) : undefined;
                    if (movie) queueService.add({ id: String(movie.stream_id), name: movie.name, cover: movie.stream_icon });
                });
            }
            else if (action === 'castMovieQueue') void castMovieQueue(Array.isArray(arg) ? (arg as string[]) : [], asTarget(target));
            else if (action === 'requestSeries') void pushSeries(typeof arg === 'string' ? arg : '');
            else if (action === 'requestSeriesInfo') void pushSeriesInfo(String(arg ?? ''));
            else if (action === 'castEpisode') void castEpisode(String(arg ?? ''), asTarget(target));
            else if (action === 'reportProgress') void applyRemoteProgress(arg);
            else if (action === 'requestProgress') pushProgressSnapshot();
        };
        window.ipcRenderer.on('media:control', handler);

        // While the phone is casting a movie/episode, mirror the Chromecast's
        // position into the local watch history every ~5s, so "continuar
        // assistindo" reflects what was watched on the TV. Clears when it stops.
        const historyPoll = setInterval(() => {
            const casting = castingRef.current;
            if (!casting) return;
            void (async () => {
                const st = await window.ipcRenderer.invoke('cast:get-status').catch(() => null) as
                    { success: boolean; active?: boolean; currentTime?: number | null; duration?: number | null } | null;
                if (!st?.success || !st.active) { castingRef.current = null; return; }
                const cur = st.currentTime ?? 0, dur = st.duration ?? 0;
                if (dur <= 0 || cur <= 0) return;
                if (casting.kind === 'movie') movieProgressService.saveMovieTime(casting.id, casting.name, cur, dur);
                else watchProgressService.saveVideoTime(casting.seriesId, casting.season, casting.episode, cur, dur);
            })();
        }, 5000);

        return () => {
            window.ipcRenderer.off('media:control', handler);
            window.removeEventListener('progress:sample', onLocalProgressSample);
            clearInterval(historyPoll);
            window.removeEventListener(CATALOG_REFRESH_EVENT, esquecerTodasAsListas);
            esquecerTodasAsListas();
        };
    }, []);

    return null;
}
