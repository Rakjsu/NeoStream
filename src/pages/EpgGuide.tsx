import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { LiveStream, Category as LiveCategory } from '../types/streams';
import AsyncVideoPlayer from '../components/AsyncVideoPlayer';
import { LazyImage } from '../components/LazyImage';
import { scanEpgForKeywords } from '../services/epgKeywordAlertService';
import { profileService } from '../services/profileService';
import { parentalService } from '../services/parentalService';
import { favoritesService } from '../services/favoritesService';
import { useLanguage, languageService } from '../services/languageService';
import {
    categoryHue,
    FAVORITES_CATEGORY,
    guideCategoryStreams,
    getGuideWindow,
    listGuideDays,
    windowForDay,
    buildTimeTicks,
    programToBlock,
    nowOffsetPx,
    isAiringNow,
    formatGuideTime,
    shiftWindow,
    clampWindow,
    searchPrograms,
    isReplayable,
    replayDurationMinutes,
    computeGuideRowWindow,
    mergeGuideGenres,
    HALF_HOUR_MS,
    PX_PER_HALF_HOUR,
    WINDOW_HALF_HOURS,
    WINDOW_SHIFT_MS
} from '../utils/epgGuide';
import type { ProgramSearchResult } from '../utils/epgGuide';
import { getTimeshiftUrl } from '../services/timeshiftService';
import { reminderService, reminderId } from '../services/reminderService';
import { scheduledRecordingService, scheduleId } from '../services/scheduledRecordingService';
import { MAX_PADRAO_REGRA, recordingRuleService, regraIgnorada } from '../services/recordingRuleService';
import { epgEmCache, loadChannelEpg, snapshotEpgCache } from '../services/guiaEpgCache';
import { aplicarRegrasDeGravacao, dispararVarreduraEpg, filtrarCanaisPermitidos } from '../services/epgVarreduraRegras';

interface EPGProgram {
    id: string;
    start: string;
    end: string;
    title: string;
    description?: string;
    category?: string;
    channel_id: string;
}

const CHANNEL_COL_WIDTH = 220;
const ROW_HEIGHT = 64;
const HEADER_HEIGHT = 40;
const TIMELINE_WIDTH = WINDOW_HALF_HOURS * PX_PER_HALF_HOUR;
const GUIDE_OVERSCAN_ROWS = 6;
/** Janela de coalescência das resoluções de EPG (um setState por leva). */
const EPG_BATCH_MS = 120;

// Cache de EPG por canal + limitador de concorrência: services/guiaEpgCache
// (compartilhados com a varredura em segundo plano das regras e alertas).

export function EpgGuide() {
    const [streams, setStreams] = useState<LiveStream[]>([]);
    const [categories, setCategories] = useState<LiveCategory[]>([]);
    const [selectedCategory, setSelectedCategory] = useState<string>('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    // Virtualização por linha: a grade guarda a linha do topo, não uma contagem
    // que só cresce (o `visibleRows` antigo nunca encolhia — 600 linhas vivas
    // depois de percorrer uma categoria grande).
    const [scrollRow, setScrollRow] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(0);
    // Mapa mutável + contador de versão: copiar um objeto com milhares de canais
    // a cada leva era O(n) por lote. Quem depende do EPG reage a `epgVersion`.
    const [epgByChannel] = useState<Map<string, EPGProgram[]>>(() => new Map());
    const [epgVersion, setEpgVersion] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    const [playingChannel, setPlayingChannel] = useState<LiveStream | null>(null);
    // Catch-up/replay playback (timeshift) of an already-aired program
    const [timeshiftPlayback, setTimeshiftPlayback] = useState<{ channel: LiveStream; program: EPGProgram } | null>(null);
    // Small action popover for program blocks: CURRENT program on archive
    // channels ("watch live" / "watch from start" / "download"), PAST
    // replayable programs ("watch from start" / "download") and FUTURE
    // programs ("remind me" / "remove reminder").
    const [programPopover, setProgramPopover] = useState<{
        channel: LiveStream;
        program: EPGProgram;
        anchor: { x: number; y: number };
    } | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const isKidsProfile = profileService.getActiveProfile()?.isKids || false;
    const { t } = useLanguage();

    // ⭐ Favoritos como categoria, igual à TV ao vivo. Instantâneo da
    // montagem: a rota é lazy (App.tsx:363) e a grade não favorita nada.
    const [favoriteChannelIds] = useState<Set<string>>(
        () => new Set(favoritesService.getAll().filter(f => f.type === 'channel').map(f => f.id))
    );

    // Pageable window (◀/▶ shift it by 2h; "Hoje/Agora" resets to default).
    const [guideWindow, setGuideWindow] = useState(() => getGuideWindow());
    const ticks = useMemo(() => buildTimeTicks(guideWindow), [guideWindow]);
    // 📅 Salto por dia: dias alcançáveis pela faixa de EPG do provedor.
    const guideDays = useMemo(() => listGuideDays(now), [now]);

    // Program search over the already-loaded EPG data
    const [searchQuery, setSearchQuery] = useState('');
    // A busca varre todo o cache: só roda depois de uma pausa na digitação.
    const [debouncedQuery, setDebouncedQuery] = useState('');
    useEffect(() => {
        // Campo vazio zera já (0 ms): senão o próximo termo mostraria o resultado
        // do anterior por 200 ms.
        const id = setTimeout(() => setDebouncedQuery(searchQuery), searchQuery === '' ? 0 : 200);
        return () => clearTimeout(id);
    }, [searchQuery]);
    const [pendingScrollChannel, setPendingScrollChannel] = useState<string | null>(null);
    const [highlightedChannel, setHighlightedChannel] = useState<string | null>(null);
    // 🔁 Regras de gravação automática (painel + versão pra reaplicar o matching).
    const [showRules, setShowRules] = useState(false);
    const [rulesVersion, setRulesVersion] = useState(0);
    const [rulePattern, setRulePattern] = useState('');
    const [ruleChannel, setRuleChannel] = useState('');
    const [ruleRefused, setRuleRefused] = useState(false);
    const [ruleSkip, setRuleSkip] = useState(false);
    const [ruleKeep, setRuleKeep] = useState('');
    const rowRefs = useRef(new Map<string, HTMLDivElement>());

    // "Now" line updates every minute
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 60000);
        return () => clearInterval(id);
    }, []);

    // 🔎 Alertas por keyword: varre a programação carregada (só futuros) e
    // notifica matches inéditos — debounce de 2s por leva de EPG.
    useEffect(() => {
        const timer = setTimeout(() => {
            scanEpgForKeywords([...epgByChannel.entries()]);
        }, 2000);
        return () => clearTimeout(timer);
    }, [epgByChannel, epgVersion]);

    // Program reminders: re-render on changes (🔔 indicators + popover label)
    const [reminderVersion, setReminderVersion] = useState(0);
    useEffect(() => reminderService.subscribe(() => setReminderVersion(v => v + 1)), []);
    const reminderIds = useMemo(() => {
        void reminderVersion; // dependency: re-read the list on every change
        return new Set(reminderService.list().map(r => r.id));
    }, [reminderVersion]);

    // Scheduled recordings: same pattern (⏺ indicator + popover label)
    const [scheduleVersion, setScheduleVersion] = useState(0);
    useEffect(() => scheduledRecordingService.subscribe(() => setScheduleVersion(v => v + 1)), []);

    // 🔁 Agenda automaticamente os programas futuros da grade que casam com
    // alguma regra de gravação (dedupe pelo scheduleId). A grade é só o que já
    // está carregado aqui — quem cobre o resto dos canais, com o Guia fechado,
    // é a varredura em segundo plano (services/epgVarreduraRegras).
    useEffect(() => {
        void rulesVersion; // dependência: reaplicar quando a lista de regras muda
        aplicarRegrasDeGravacao(streams, name => epgByChannel.get(name));
    }, [streams, epgByChannel, epgVersion, rulesVersion]);
    const scheduleIds = useMemo(() => {
        void scheduleVersion;
        return new Set(scheduledRecordingService.list().map(s => s.id));
    }, [scheduleVersion]);

    // Load channels + categories, applying the same gating as LiveTV
    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setLoading(true);
            setError('');
            try {
                const [streamsResult, categoriesResult] = await Promise.all([
                    window.ipcRenderer.invoke('streams:get-live'),
                    window.ipcRenderer.invoke('categories:get-live')
                ]);
                if (cancelled) return;

                if (!streamsResult.success) {
                    setError(streamsResult.error || 'Failed to load channels');
                    return;
                }

                const allCategories: LiveCategory[] = categoriesResult?.success ? (categoriesResult.data || []) : [];
                const parentalConfig = parentalService.getConfig();
                const blockParental = parentalConfig.enabled && parentalConfig.blockAdultCategories && !parentalService.isSessionUnlocked();

                const { categorias: allowedCategories, streams: allowedStreams } = filtrarCanaisPermitidos(
                    (streamsResult.data || []) as LiveStream[],
                    allCategories,
                    { bloquearAdulto: blockParental, perfilInfantil: isKidsProfile, canaisMarcados: profileService.getKidsAllowedChannelIds() }
                );
                const allowedIds = new Set(allowedCategories.map(c => c.category_id));

                setCategories(allowedCategories);
                setStreams(allowedStreams);
                setSelectedCategory(prev =>
                    prev && allowedIds.has(prev) ? prev : (allowedCategories[0]?.category_id || '')
                );
            } catch (err: unknown) {
                if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to connect to server');
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void load();
        return () => { cancelled = true; };
    }, [isKidsProfile]);

    // Channels of the selected category (only these render rows)
    // 🎭 Item 34: filtro por gênero — só existe quando o XMLTV traz <category>.
    const [genreFilter, setGenreFilter] = useState('');
    // Gêneros acumulados canal a canal: o cálculo anterior varria TODOS os
    // canais carregados × TODOS os programas de cada um a cada canal que
    // resolvia (com 500 canais isso dava dezenas de milhões de Set.add só no
    // carregamento). `genreScanned` marca quem já foi contabilizado.
    const [availableGenres, setAvailableGenres] = useState<string[]>([]);
    const genreScanned = useRef(new Set<string>());
    // A fusão fica FORA do updater do setState de propósito: ela marca canais em
    // `genreScanned`, e um updater pode ser reexecutado com o mesmo `prev` —
    // na segunda passada tudo já estaria marcado e o resultado voltaria vazio.
    const knownGenres = useRef<string[]>([]);
    useEffect(() => {
        const next = mergeGuideGenres(knownGenres.current, epgByChannel, genreScanned.current);
        if (next === knownGenres.current) return;
        knownGenres.current = next;
        setAvailableGenres(next);
    }, [epgByChannel, epgVersion]);

    const categoryStreams = useMemo(
        () => guideCategoryStreams(streams, selectedCategory, favoriteChannelIds),
        [streams, selectedCategory, favoriteChannelIds]
    );
    // O filtro de gênero é o ÚNICO recorte que depende do EPG carregado. Sem
    // ele a lista é devolvida com a MESMA identidade, para que um canal que
    // resolve não invalide a grade inteira.
    const filteredStreams = useMemo(() => {
        void epgVersion; // dependência: o mapa é mutável, a versão avisa da leva
        if (!genreFilter) return categoryStreams;
        return categoryStreams.filter(s => {
            // EPG é lazy: canal ainda sem programas carregados não some.
            const programs = epgByChannel.get(s.name);
            if (programs === undefined) return true;
            return programs.some(p => p.category === genreFilter);
        });
    }, [categoryStreams, genreFilter, epgByChannel, epgVersion]);

    const rowWindow = useMemo(() => computeGuideRowWindow({
        scrollRow,
        viewportHeight,
        rowHeight: ROW_HEIGHT,
        rowCount: filteredStreams.length,
        overscanRows: GUIDE_OVERSCAN_ROWS
    }), [scrollRow, viewportHeight, filteredStreams.length]);

    const renderedStreams = useMemo(
        () => filteredStreams.slice(rowWindow.start, rowWindow.end),
        [filteredStreams, rowWindow.start, rowWindow.end]
    );

    // Back to the top when the category changes.
    useEffect(() => {
        queueMicrotask(() => setScrollRow(0));
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
    }, [selectedCategory]);

    // Altura do viewport da grade (a janela de linhas depende dela). Reatado
    // quando o scroller aparece — durante o loading ele nem existe.
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const measure = () => setViewportHeight(prev => (prev === el.clientHeight ? prev : el.clientHeight));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [loading]);

    // Resoluções de EPG coalescidas: um setState por leva, não um por canal.
    // Cada setState re-renderiza a grade, e com 4 buscas simultâneas as
    // resoluções chegam em rajada.
    const epgBuffer = useRef<Record<string, EPGProgram[]>>({});
    const epgFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const publishEpg = useCallback((channelName: string, programs: EPGProgram[]) => {
        epgBuffer.current[channelName] = programs;
        if (epgFlushTimer.current !== null) return;
        epgFlushTimer.current = setTimeout(() => {
            epgFlushTimer.current = null;
            const batch = epgBuffer.current;
            epgBuffer.current = {};
            for (const [name, programs] of Object.entries(batch)) epgByChannel.set(name, programs);
            setEpgVersion(v => v + 1);
        }, EPG_BATCH_MS);
    }, [epgByChannel]);
    useEffect(() => () => {
        if (epgFlushTimer.current !== null) clearTimeout(epgFlushTimer.current);
    }, []);

    // Lazy EPG fetch for the rendered rows (concurrency-limited, module-cached)
    useEffect(() => {
        let cancelled = false;
        for (const channel of renderedStreams) {
            const cached = epgEmCache(channel);
            if (cached) {
                if (!epgByChannel.has(channel.name)) publishEpg(channel.name, cached);
                continue;
            }
            void loadChannelEpg(channel).then(programs => {
                if (!cancelled) publishEpg(channel.name, programs);
            });
        }
        return () => { cancelled = true; };
        // epgByChannel intentionally omitted: it is only written here, and
        // including it would re-run the loop on every fetch resolution.
        // eslint-disable-next-line react-hooks/exhaustive-deps -- epgByChannel só é escrito aqui; nas deps repetiria o laço a cada resposta
    }, [renderedStreams, publishEpg]);

    // Rolagem: só a LINHA do topo vira estado — dentro da mesma linha a janela
    // é idêntica, então publicar o pixel seria re-render sem mudança nenhuma.
    const handleScroll = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        const row = Math.max(0, Math.floor(Math.max(0, el.scrollTop - HEADER_HEIGHT) / ROW_HEIGHT));
        setScrollRow(prev => (prev === row ? prev : row));
    }, []);

    // Time paging: shift the visible window in 2h steps, clamped to the data range
    const pageWindow = useCallback((direction: 1 | -1) => {
        setGuideWindow(w => shiftWindow(w, direction * WINDOW_SHIFT_MS));
    }, []);
    const resetWindow = useCallback(() => {
        setGuideWindow(getGuideWindow());
    }, []);

    // Search over everything already fetched (module cache + this page's state)
    const searchResults = useMemo<ProgramSearchResult[]>(() => {
        void epgVersion; // dependência: o mapa é mutável, a versão avisa da leva
        if (searchQuery === '' || !debouncedQuery.trim()) return [];
        const merged = new Map<string, EPGProgram[]>(snapshotEpgCache());
        for (const [name, programs] of epgByChannel) merged.set(name, programs);
        return searchPrograms(merged, debouncedQuery);
    }, [searchQuery, debouncedQuery, epgByChannel, epgVersion]);

    const goToSearchResult = useCallback((result: ProgramSearchResult) => {
        setSearchQuery('');
        const channel = streams.find(s => s.name === result.channelKey);
        if (!channel) return;
        // Page the window so the program's start is visible
        setGuideWindow(w => {
            if (result.startMs >= w.start && result.startMs < w.end) return w;
            const span = w.end - w.start;
            const start = Math.floor(result.startMs / HALF_HOUR_MS) * HALF_HOUR_MS - HALF_HOUR_MS;
            return clampWindow({ start, end: start + span });
        });
        // Switch category if needed; the effect below scrolls once the row exists
        if (channel.category_id !== selectedCategory) setSelectedCategory(channel.category_id);
        setPendingScrollChannel(channel.name);
    }, [streams, selectedCategory]);

    // Scroll to (and briefly highlight) the searched channel's row once rendered
    useEffect(() => {
        if (!pendingScrollChannel) return;
        const index = filteredStreams.findIndex(s => s.name === pendingScrollChannel);
        if (index === -1) return;
        const row = rowRefs.current.get(pendingScrollChannel);
        if (!row) {
            // Linha fora da janela virtual: leva o scroller até a altura dela
            // (ROW_HEIGHT é fixo) — o render seguinte a monta e este efeito
            // roda de novo para centralizar de fato.
            if (scrollRef.current) scrollRef.current.scrollTop = index * ROW_HEIGHT;
            return;
        }
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setHighlightedChannel(pendingScrollChannel);
        setPendingScrollChannel(null);
        const timer = setTimeout(() => setHighlightedChannel(null), 2200);
        return () => clearTimeout(timer);
    }, [pendingScrollChannel, filteredStreams, rowWindow.start, rowWindow.end]);

    const buildLiveStreamUrl = async (channel: LiveStream): Promise<string> => {
        const result = await window.ipcRenderer.invoke('auth:get-credentials');
        if (result.success) {
            const { url, username, password } = result.credentials;
            return `${url}/live/${username}/${password}/${channel.stream_id}.m3u8`;
        }
        throw new Error('Credenciais não encontradas');
    };

    const startReplay = useCallback((channel: LiveStream, program: EPGProgram) => {
        setProgramPopover(null);
        setTimeshiftPlayback({ channel, program });
    }, []);

    // ⬇ Baixa o replay como gravação: resolve a URL de timeshift e entrega
    // pro pipeline do DVR (ffmpeg copy grava até o stream do programa acabar).
    const downloadReplay = useCallback(async (channel: LiveStream, program: EPGProgram) => {
        setProgramPopover(null);
        try {
            const result = await getTimeshiftUrl({
                streamId: channel.stream_id,
                startIso: program.start,
                durationMin: replayDurationMinutes(program.start, program.end)
            });
            if (result?.url) {
                await window.ipcRenderer.invoke('dvr:start', {
                    url: result.url,
                    channelName: `${channel.name} - ${program.title}`
                });
            }
        } catch { /* provedor sem timeshift utilizável */ }
    }, []);

    // Timeshift URL builder for the AsyncVideoPlayer — the main process picks
    // the URL form (probe) and converts the start to provider-local time.
    const buildTimeshiftStreamUrl = useCallback(async (channel: LiveStream): Promise<string> => {
        const program = timeshiftPlayback?.program;
        if (!program) throw new Error('Programa de replay não selecionado');
        const result = await getTimeshiftUrl({
            streamId: channel.stream_id,
            startIso: program.start,
            durationMin: replayDurationMinutes(program.start, program.end)
        });
        return result.url;
    }, [timeshiftPlayback]);

    const nowLineLeft = nowOffsetPx(now, guideWindow);

    if (loading) {
        return (
            <div style={pageWrapperStyle}>
                <div style={backdropStyle} />
                <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '16px' }}>
                    <div style={{
                        width: '48px', height: '48px', borderRadius: '50%',
                        border: '3px solid rgba(var(--ns-accent-rgb), 0.2)', borderTopColor: 'var(--ns-accent)',
                        animation: 'guideSpin 0.8s linear infinite'
                    }} />
                    <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: '15px', fontWeight: 500 }}>
                        {t('guide', 'loading')}
                    </span>
                    <style>{`@keyframes guideSpin { to { transform: rotate(360deg); } }`}</style>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div style={pageWrapperStyle}>
                <div style={backdropStyle} />
                <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '12px' }}>
                    <span style={{ fontSize: '40px' }}>📡</span>
                    <p style={{ color: '#f87171', fontSize: '14px', maxWidth: '420px', textAlign: 'center' }}>{error}</p>
                </div>
            </div>
        );
    }

    return (
        <div style={pageWrapperStyle}>
            <div style={backdropStyle} />
            <style>{`
                .guide-scroll::-webkit-scrollbar { width: 6px; height: 6px; }
                .guide-scroll::-webkit-scrollbar-track { background: transparent; }
                .guide-scroll::-webkit-scrollbar-thumb {
                    background: linear-gradient(180deg, var(--ns-accent), var(--ns-accent-grad-to));
                    border-radius: 3px;
                }
                .guide-program:hover { filter: brightness(1.25); }
                .guide-channel-cell:hover { background: rgba(var(--ns-accent-rgb), 0.12) !important; }
                .guide-pager-btn:hover { background: rgba(var(--ns-accent-rgb), 0.25) !important; }
                .guide-search-result:hover { background: rgba(var(--ns-accent-rgb), 0.18) !important; }
                .guide-popover-action:hover { background: rgba(var(--ns-accent-rgb), 0.18) !important; }
                .guide-replay-hint { opacity: 0; transition: opacity 0.15s ease; }
                .guide-program-replay:hover .guide-replay-hint { opacity: 1; }
                .guide-row-highlight { animation: guideRowFlash 2.2s ease; }
                @keyframes guideRowFlash {
                    0%, 55% { background: rgba(var(--ns-accent-rgb), 0.22); }
                    100% { background: transparent; }
                }
            `}</style>

            {/* Header: title + category selector */}
            <div style={{
                position: 'relative', zIndex: 2,
                display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap',
                padding: '20px 24px 16px 60px'
            }}>
                <h1 style={{
                    fontSize: '24px', fontWeight: 800, margin: 0,
                    background: 'linear-gradient(135deg, #ffffff 0%, var(--ns-accent-light) 100%)',
                    WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent'
                }}>
                    {t('guide', 'title')}
                </h1>
                <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    aria-label={t('guide', 'category')}
                    style={{
                        background: 'rgba(31, 41, 55, 0.9)',
                        color: 'white',
                        border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
                        borderRadius: '10px',
                        padding: '8px 14px',
                        fontSize: '14px',
                        fontWeight: 500,
                        cursor: 'pointer',
                        outline: 'none',
                        maxWidth: '320px'
                    }}
                >
                    {/* ⭐ some no perfil infantil pelo mesmo motivo do
                        CategoryMenu.tsx:710-713: a lista é do adulto. */}
                    {!isKidsProfile && favoriteChannelIds.size > 0 && (
                        <option value={FAVORITES_CATEGORY}>⭐ {t('categories', 'favoriteChannels')}</option>
                    )}
                    {categories.map(cat => (
                        <option key={cat.category_id} value={cat.category_id}>
                            {cat.category_name}
                        </option>
                    ))}
                </select>

                {/* 🎭 Item 34: gênero do XMLTV (some quando o provedor não envia) */}
                {availableGenres.length > 0 && (
                    <select
                        value={genreFilter}
                        onChange={(e) => setGenreFilter(e.target.value)}
                        style={{
                            padding: '8px 12px',
                            borderRadius: 8,
                            background: 'rgba(255,255,255,0.08)',
                            color: 'white',
                            border: '1px solid rgba(255,255,255,0.2)',
                            fontSize: 13
                        }}
                    >
                        <option value="">{t('guide', 'allGenres')}</option>
                        {availableGenres.map(genre => (
                            <option key={genre} value={genre}>{genre}</option>
                        ))}
                    </select>
                )}

                {/* Time paging: ◀ Hoje/Agora ▶ */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                        className="guide-pager-btn"
                        onClick={() => pageWindow(-1)}
                        aria-label={t('guide', 'earlier')}
                        title={t('guide', 'earlier')}
                        style={pagerButtonStyle}
                    >
                        ◀
                    </button>
                    <button
                        className="guide-pager-btn"
                        onClick={resetWindow}
                        title={t('guide', 'today')}
                        style={{ ...pagerButtonStyle, width: 'auto', padding: '0 12px', fontSize: '12px', fontWeight: 600 }}
                    >
                        {t('guide', 'today')}
                    </button>
                    <button
                        className="guide-pager-btn"
                        onClick={() => pageWindow(1)}
                        aria-label={t('guide', 'later')}
                        title={t('guide', 'later')}
                        style={pagerButtonStyle}
                    >
                        ▶
                    </button>
                    <button
                        onClick={() => { setRuleRefused(false); setShowRules(true); }}
                        title={t('guide', 'rulesButton')}
                        style={{ padding: '8px 12px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'white', fontSize: 14, cursor: 'pointer' }}
                    >
                        🔁
                    </button>
                    {showRules && (
                        <div
                            onClick={() => setShowRules(false)}
                            style={{ position: 'fixed', inset: 0, zIndex: 9100, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                            <div
                                onClick={(e) => e.stopPropagation()}
                                style={{ width: 460, maxHeight: 'calc(70 * var(--ns-vh))', overflowY: 'auto', background: 'var(--ns-bg-panel, #181829)', border: '1px solid rgba(var(--ns-accent-rgb), 0.35)', borderRadius: 14, padding: 18 }}
                            >
                                <div style={{ color: 'white', fontWeight: 700, fontSize: 15, marginBottom: 12 }}>
                                    {t('guide', 'rulesTitle')}
                                </div>
                                <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                                    <input
                                        value={rulePattern}
                                        onChange={(e) => { setRulePattern(e.target.value); setRuleRefused(false); }}
                                        placeholder={t('guide', 'rulesPattern')}
                                        style={{ flex: 2, padding: '9px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.07)', color: 'white', fontSize: 13, outline: 'none' }}
                                    />
                                    <input
                                        value={ruleChannel}
                                        onChange={(e) => { setRuleChannel(e.target.value); setRuleRefused(false); }}
                                        placeholder={t('guide', 'rulesChannel')}
                                        style={{ flex: 1, padding: '9px 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.07)', color: 'white', fontSize: 13, outline: 'none' }}
                                    />
                                    <button
                                        onClick={() => {
                                            if (recordingRuleService.add(rulePattern, ruleChannel || undefined, { pularReprises: ruleSkip, manterUltimas: ruleKeep })) {
                                                setRulePattern('');
                                                setRuleChannel('');
                                                setRuleSkip(false);
                                                setRuleKeep('');
                                                setRuleRefused(false);
                                                setRulesVersion(v => v + 1);
                                                // A grade só cobre as linhas carregadas; a
                                                // varredura cobre o resto dos canais.
                                                void dispararVarreduraEpg();
                                            } else {
                                                setRuleRefused(rulePattern.trim() !== '');
                                            }
                                        }}
                                        style={{ padding: '9px 14px', borderRadius: 8, border: '1px solid rgba(var(--ns-accent-rgb), 0.5)', background: 'rgba(var(--ns-accent-rgb), 0.2)', color: 'white', fontSize: 14, cursor: 'pointer' }}
                                    >
                                        ＋
                                    </button>
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, margin: '-6px 0 12px', color: 'rgba(255,255,255,0.75)', fontSize: 12 }}>
                                    <label title={t('guide', 'rulesSkipRerunsHint')} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                                        <input type="checkbox" checked={ruleSkip} onChange={(e) => setRuleSkip(e.target.checked)} />
                                        {t('guide', 'rulesSkipReruns')}
                                    </label>
                                    <label title={t('guide', 'rulesKeepLastHint')} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        {t('guide', 'rulesKeepLast')}
                                        <input
                                            type="number"
                                            min={1}
                                            max={999}
                                            value={ruleKeep}
                                            placeholder={t('guide', 'rulesKeepLastAll')}
                                            onChange={(e) => setRuleKeep(e.target.value)}
                                            style={{ width: 64, padding: '4px 6px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.07)', color: 'white', fontSize: 12, outline: 'none' }}
                                        />
                                    </label>
                                </div>
                                {ruleRefused && (
                                    <div role="alert" style={{ color: '#fbbf24', fontSize: 12, margin: '-6px 0 12px' }}>
                                        {t('guide', 'rulesRefused').replace('{max}', String(MAX_PADRAO_REGRA))}
                                    </div>
                                )}
                                {recordingRuleService.list().length === 0 && (
                                    <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>{t('guide', 'rulesEmpty')}</div>
                                )}
                                {recordingRuleService.list().map(rule => (
                                    <div key={rule.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 4px', borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
                                        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', color: 'white', fontSize: 13, fontFamily: 'monospace' }}>
                                            /{rule.pattern}/i
                                            {regraIgnorada(rule) && (
                                                <span style={{ display: 'block', color: '#fbbf24', fontSize: 12, fontFamily: 'inherit', marginTop: 3 }}>
                                                    ⚠️ {t('guide', 'rulesIgnored')}
                                                </span>
                                            )}
                                        </span>
                                        {rule.channelName && (
                                            <span style={{ color: 'rgba(148,163,184,0.9)', fontSize: 12 }}>📡 {rule.channelName}</span>
                                        )}
                                        <label title={t('guide', 'rulesSkipRerunsHint')} style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'rgba(255,255,255,0.7)', fontSize: 11, cursor: 'pointer' }}>
                                            <input
                                                type="checkbox"
                                                checked={rule.pularReprises === true}
                                                aria-label={t('guide', 'rulesSkipReruns')}
                                                onChange={(e) => { recordingRuleService.atualizar(rule.id, { pularReprises: e.target.checked }); setRulesVersion(v => v + 1); }}
                                            />
                                            {t('guide', 'rulesSkipRerunsBadge')}
                                        </label>
                                        <label title={t('guide', 'rulesKeepLastHint')} style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'rgba(255,255,255,0.7)', fontSize: 11 }}>
                                            {t('guide', 'rulesKeepLastBadge')}
                                            <input
                                                key={`${rule.id}:${rule.manterUltimas ?? ''}`}
                                                type="number"
                                                min={1}
                                                max={999}
                                                defaultValue={rule.manterUltimas ?? ''}
                                                placeholder={t('guide', 'rulesKeepLastAll')}
                                                aria-label={t('guide', 'rulesKeepLast')}
                                                onBlur={(e) => { recordingRuleService.atualizar(rule.id, { manterUltimas: e.target.value }); setRulesVersion(v => v + 1); }}
                                                style={{ width: 56, padding: '3px 5px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.07)', color: 'white', fontSize: 11, outline: 'none' }}
                                            />
                                        </label>
                                        <button
                                            onClick={() => { recordingRuleService.remove(rule.id); setRuleRefused(false); setRulesVersion(v => v + 1); }}
                                            style={{ border: 'none', background: 'transparent', color: 'rgba(255,255,255,0.55)', cursor: 'pointer', fontSize: 13 }}
                                        >
                                            ✕
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    {/* 📅 Menu de salto: escolhe o dia e a janela pula pras 08:00 dele */}
                    <select
                        value=""
                        onChange={(e) => { if (e.target.value) setGuideWindow(windowForDay(Number(e.target.value), now)); }}
                        aria-label={t('guide', 'jumpToDay')}
                        title={t('guide', 'jumpToDay')}
                        style={{ ...pagerButtonStyle, width: 'auto', padding: '0 10px', fontSize: '13px', cursor: 'pointer' }}
                    >
                        <option value="" disabled>📅</option>
                        {guideDays.map(dayMs => (
                            <option key={dayMs} value={dayMs} style={{ color: '#000' }}>
                                {new Date(dayMs).toLocaleDateString([], { weekday: 'short', day: '2-digit', month: '2-digit' })}
                            </option>
                        ))}
                    </select>
                </div>

                {/* Program search across the loaded EPG data */}
                <div style={{ position: 'relative', flex: '0 1 300px', minWidth: '210px' }}>
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={t('guide', 'searchPlaceholder')}
                        aria-label={t('guide', 'searchPlaceholder')}
                        style={{
                            width: '100%',
                            boxSizing: 'border-box',
                            background: 'rgba(31, 41, 55, 0.9)',
                            color: 'white',
                            border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
                            borderRadius: '10px',
                            padding: '8px 14px',
                            fontSize: '13px',
                            outline: 'none'
                        }}
                    />
                    {searchQuery.trim() !== '' && (
                        <div
                            className="guide-scroll"
                            style={{
                                position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0,
                                zIndex: 60, maxHeight: '320px', overflowY: 'auto',
                                background: 'var(--ns-bg-panel)',
                                border: '1px solid rgba(var(--ns-accent-rgb), 0.35)',
                                borderRadius: '10px',
                                boxShadow: '0 12px 32px rgba(0, 0, 0, 0.5)'
                            }}
                        >
                            {searchResults.length === 0 ? (
                                <div style={{ padding: '12px 14px', fontSize: '12px', fontStyle: 'italic', color: 'rgba(148, 163, 184, 0.9)' }}>
                                    {t('guide', 'searchNoResults')}
                                </div>
                            ) : (
                                searchResults.map(result => (
                                    <button
                                        key={result.channelKey + result.start + result.title}
                                        className="guide-search-result"
                                        onClick={() => goToSearchResult(result)}
                                        style={{
                                            display: 'block', width: '100%', textAlign: 'left',
                                            background: 'transparent', border: 'none', cursor: 'pointer',
                                            padding: '8px 14px',
                                            borderBottom: '1px solid rgba(255, 255, 255, 0.05)'
                                        }}
                                    >
                                        <div style={{
                                            fontSize: '13px', fontWeight: 600, color: 'rgba(229, 231, 235, 1)',
                                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                                        }}>
                                            {result.title}
                                        </div>
                                        <div style={{ fontSize: '11px', color: 'var(--ns-accent-light)' }}>
                                            {result.channelKey} · {formatGuideDayTime(result.startMs)}
                                        </div>
                                    </button>
                                ))
                            )}
                        </div>
                    )}
                </div>

                <span style={{ fontSize: '13px', color: 'rgba(148, 163, 184, 0.9)' }}>
                    {filteredStreams.length} {t('guide', 'channels')}
                </span>
            </div>

            {/* Guide grid */}
            <div
                ref={scrollRef}
                onScroll={handleScroll}
                className="guide-scroll"
                style={{
                    position: 'relative', zIndex: 1,
                    flex: 1, overflow: 'auto',
                    marginLeft: '60px', marginRight: '12px', marginBottom: '12px',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: '14px',
                    background: 'rgba(15, 15, 26, 0.6)'
                }}
            >
                {filteredStreams.length === 0 ? (
                    <div style={{ padding: '60px 20px', textAlign: 'center', color: 'rgba(156, 163, 175, 1)' }}>
                        <div style={{ fontSize: '48px', marginBottom: '12px', opacity: 0.5 }}>📺</div>
                        {t('guide', 'noChannels')}
                    </div>
                ) : (
                    <div style={{ position: 'relative', width: CHANNEL_COL_WIDTH + TIMELINE_WIDTH, minWidth: '100%' }}>
                        {/* Sticky time header */}
                        <div data-testid="guide-timeline-header" style={{
                            position: 'sticky', top: 0, zIndex: 30,
                            display: 'flex', height: HEADER_HEIGHT,
                            background: 'linear-gradient(180deg, var(--ns-bg-panel) 0%, var(--ns-bg-deep) 100%)',
                            borderBottom: '1px solid rgba(var(--ns-accent-rgb), 0.25)'
                        }}>
                            <div style={{
                                position: 'sticky', left: 0, zIndex: 31,
                                width: CHANNEL_COL_WIDTH, minWidth: CHANNEL_COL_WIDTH,
                                display: 'flex', alignItems: 'center', paddingLeft: '14px',
                                background: 'linear-gradient(180deg, var(--ns-bg-panel) 0%, var(--ns-bg-deep) 100%)',
                                borderRight: '1px solid rgba(255, 255, 255, 0.08)',
                                fontSize: '11px', fontWeight: 700, letterSpacing: '1px',
                                textTransform: 'uppercase', color: 'var(--ns-accent-light)'
                            }}>
                                {t('guide', 'channelsHeader')}
                            </div>
                            {ticks.map((tick, i) => (
                                <div key={tick}
                                    data-testid={i === 0 ? 'guide-tick-first' : undefined}
                                    style={{
                                        width: PX_PER_HALF_HOUR, minWidth: PX_PER_HALF_HOUR,
                                        display: 'flex', alignItems: 'center', paddingLeft: '8px',
                                        borderLeft: '1px solid rgba(255, 255, 255, 0.06)',
                                        fontSize: '12px', fontWeight: 600, color: 'rgba(203, 213, 225, 0.9)'
                                    }}>
                                    {formatGuideTime(tick)}
                                </div>
                            ))}
                        </div>

                        {/* Channel rows */}
                        <div style={{ position: 'relative' }}>
                            {/* "Now" vertical line over all rows */}
                            {nowLineLeft !== null && (
                                <div style={{
                                    position: 'absolute',
                                    left: CHANNEL_COL_WIDTH + nowLineLeft,
                                    top: 0, bottom: 0, width: '2px',
                                    background: 'linear-gradient(180deg, var(--ns-accent), var(--ns-accent-grad-to))',
                                    boxShadow: '0 0 8px rgba(var(--ns-accent-rgb), 0.7)',
                                    zIndex: 20, pointerEvents: 'none'
                                }}>
                                    <span style={{
                                        position: 'absolute', top: '2px', left: '4px',
                                        fontSize: '9px', fontWeight: 700, letterSpacing: '0.5px',
                                        textTransform: 'uppercase', color: 'var(--ns-accent-light)', whiteSpace: 'nowrap'
                                    }}>
                                        {t('guide', 'now')}
                                    </span>
                                </div>
                            )}

                            {/* Spacers da virtualização: mantêm a barra de rolagem
                                do tamanho da categoria inteira com só ~2 telas
                                de linhas montadas. */}
                            {rowWindow.topSpacer > 0 && <div style={{ height: rowWindow.topSpacer }} />}
                            {renderedStreams.map(channel => {
                                const programs = epgByChannel.get(channel.name);
                                return (
                                    <div
                                        key={channel.stream_id}
                                        className={highlightedChannel === channel.name ? 'guide-row-highlight' : undefined}
                                        ref={el => {
                                            if (el) rowRefs.current.set(channel.name, el);
                                            else rowRefs.current.delete(channel.name);
                                        }}
                                        style={{
                                            display: 'flex', height: ROW_HEIGHT,
                                            borderBottom: '1px solid rgba(255, 255, 255, 0.05)'
                                        }}
                                    >
                                        {/* Sticky channel cell */}
                                        <div
                                            className="guide-channel-cell"
                                            onClick={() => setPlayingChannel(channel)}
                                            title={channel.name}
                                            style={{
                                                position: 'sticky', left: 0, zIndex: 10,
                                                width: CHANNEL_COL_WIDTH, minWidth: CHANNEL_COL_WIDTH,
                                                display: 'flex', alignItems: 'center', gap: '10px',
                                                padding: '0 12px',
                                                background: 'linear-gradient(90deg, #14142299 0%, #14142299 100%), var(--ns-bg-deep)',
                                                borderRight: '1px solid rgba(255, 255, 255, 0.08)',
                                                cursor: 'pointer',
                                                transition: 'background 0.2s ease'
                                            }}
                                        >
                                            <div style={{
                                                width: '40px', height: '40px', minWidth: '40px',
                                                borderRadius: '8px', overflow: 'hidden',
                                                background: 'linear-gradient(145deg, rgba(55, 65, 81, 1) 0%, rgba(31, 41, 55, 1) 100%)',
                                                display: 'flex', alignItems: 'center', justifyContent: 'center'
                                            }}>
                                                {channel.stream_icon ? (
                                                    <LazyImage
                                                        src={channel.stream_icon}
                                                        alt=""
                                                        style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '3px' }}
                                                        fallback={<ChannelLetterFallback name={channel.name} />}
                                                    />
                                                ) : (
                                                    <ChannelLetterFallback name={channel.name} />
                                                )}
                                            </div>
                                            <span style={{
                                                fontSize: '13px', fontWeight: 500, color: 'rgba(229, 231, 235, 1)',
                                                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                                            }}>
                                                {channel.name}
                                            </span>
                                            {channel.tv_archive === 1 && (
                                                <span
                                                    title={t('guide', 'replayBadge').replace('{days}', String(channel.tv_archive_duration || 1))}
                                                    style={{
                                                        marginLeft: 'auto', flexShrink: 0,
                                                        fontSize: '10px', lineHeight: 1,
                                                        padding: '3px 5px', borderRadius: '6px',
                                                        background: 'rgba(var(--ns-accent-rgb), 0.18)',
                                                        border: '1px solid rgba(var(--ns-accent-rgb), 0.35)',
                                                        color: 'var(--ns-accent-light)'
                                                    }}
                                                >
                                                    ⏪
                                                </span>
                                            )}
                                        </div>

                                        {/* Timeline cell */}
                                        <div style={{ position: 'relative', width: TIMELINE_WIDTH, minWidth: TIMELINE_WIDTH }}>
                                            {/* 30-min gridlines */}
                                            {ticks.map((tick, i) => i > 0 && (
                                                <div key={tick} style={{
                                                    position: 'absolute', left: i * PX_PER_HALF_HOUR, top: 0, bottom: 0,
                                                    width: '1px', background: 'rgba(255, 255, 255, 0.04)'
                                                }} />
                                            ))}

                                            {programs === undefined ? (
                                                <span style={rowPlaceholderStyle}>{t('guide', 'loadingEpg')}</span>
                                            ) : (() => {
                                                const blocks = programs
                                                    .filter(p => !genreFilter || p.category === genreFilter)
                                                    .map(p => ({ program: p, block: programToBlock(p.start, p.end, guideWindow) }))
                                                    .filter((e): e is { program: EPGProgram; block: NonNullable<ReturnType<typeof programToBlock>> } => e.block !== null);
                                                if (blocks.length === 0) {
                                                    return <span style={rowPlaceholderStyle}>{t('guide', 'noEpg')}</span>;
                                                }
                                                return blocks.map(({ program, block }) => {
                                                    const airing = isAiringNow(program.start, program.end, now);
                                                    const replayable = !airing && isReplayable(program, channel, now);
                                                    // 🎨 Tinta da categoria do canal (cores por gênero na grade).
                                                    const hue = categoryHue(channel.category_id || channel.name);
                                                    const future = !airing && Date.parse(program.start) > now;
                                                    const hasReminder = future && reminderIds.has(reminderId(channel.name, program.start));
                                                    const hasSchedule = future && scheduleIds.has(scheduleId(channel.name, program.start));
                                                    const baseTitle = program.description ? `${program.title}\n${program.description}` : program.title;
                                                    const openPopover = (e: React.MouseEvent<HTMLDivElement>) => {
                                                        const rect = e.currentTarget.getBoundingClientRect();
                                                        setProgramPopover({
                                                            channel, program,
                                                            anchor: { x: Math.max(rect.left, e.clientX - 110), y: rect.bottom }
                                                        });
                                                    };
                                                    // Passado replayável também abre o menu: é lá que mora
                                                    // o ⬇ "Baixar como gravação" (D039). Fora da janela de
                                                    // arquivo do canal (!replayable) segue sem ação.
                                                    const handleClick = airing
                                                        ? (channel.tv_archive === 1
                                                            ? openPopover
                                                            : () => setPlayingChannel(channel))
                                                        : (future || replayable)
                                                            ? openPopover
                                                            : undefined;
                                                    return (
                                                        <div
                                                            key={program.id + program.start}
                                                            className={replayable ? 'guide-program guide-program-replay' : 'guide-program'}
                                                            onClick={handleClick}
                                                            title={replayable
                                                                ? `${t('guide', 'replayOf').replace('{title}', program.title)}\n${baseTitle}`
                                                                : baseTitle}
                                                            style={{
                                                                position: 'absolute',
                                                                left: block.left + 2,
                                                                width: Math.max(block.width - 4, 6),
                                                                top: 5, bottom: 5,
                                                                borderRadius: '8px',
                                                                padding: '6px 8px',
                                                                overflow: 'hidden',
                                                                cursor: handleClick ? 'pointer' : 'default',
                                                                background: airing
                                                                    ? 'linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.35) 0%, rgba(var(--ns-accent-grad-to-rgb), 0.25) 100%)'
                                                                    : (replayable ? 'rgba(var(--ns-accent-rgb), 0.08)' : `hsla(${hue}, 45%, 55%, 0.09)`),
                                                                border: airing
                                                                    ? '1px solid rgba(var(--ns-accent-rgb), 0.6)'
                                                                    : '1px solid rgba(255, 255, 255, 0.08)',
                                                                borderLeft: airing
                                                                    ? '1px solid rgba(var(--ns-accent-rgb), 0.6)'
                                                                    : (replayable
                                                                        ? '3px solid rgba(var(--ns-accent-rgb), 0.55)'
                                                                        : `3px solid hsla(${hue}, 55%, 55%, 0.45)`),
                                                                transition: 'filter 0.2s ease'
                                                            }}
                                                        >
                                                            {replayable && (
                                                                <span className="guide-replay-hint" aria-hidden style={{
                                                                    position: 'absolute', top: '4px', right: '6px',
                                                                    fontSize: '11px', color: 'var(--ns-accent-light)'
                                                                }}>
                                                                    ⏪
                                                                </span>
                                                            )}
                                                            {hasReminder && (
                                                                <span
                                                                    aria-hidden
                                                                    title={t('guide', 'removeReminder')}
                                                                    style={{
                                                                        position: 'absolute', top: '4px', right: hasSchedule ? '20px' : '6px',
                                                                        fontSize: '10px', lineHeight: 1
                                                                    }}
                                                                >
                                                                    🔔
                                                                </span>
                                                            )}
                                                            {hasSchedule && (
                                                                <span
                                                                    aria-hidden
                                                                    title={t('guide', 'cancelRecording')}
                                                                    style={{
                                                                        position: 'absolute', top: '4px', right: '6px',
                                                                        fontSize: '10px', lineHeight: 1, color: '#ef4444'
                                                                    }}
                                                                >
                                                                    ⏺
                                                                </span>
                                                            )}
                                                            <div style={{
                                                                fontSize: '12px', fontWeight: 600, lineHeight: '16px',
                                                                color: airing ? '#e9d5ff' : 'rgba(226, 232, 240, 0.9)',
                                                                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                                                            }}>
                                                                {program.title}
                                                            </div>
                                                            <div style={{
                                                                fontSize: '10px', color: 'rgba(148, 163, 184, 0.9)',
                                                                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                                                            }}>
                                                                {(block.clippedStart ? '◂ ' : '') +
                                                                    formatGuideTime(Date.parse(program.start)) + ' – ' +
                                                                    formatGuideTime(Date.parse(program.end)) +
                                                                    (block.clippedEnd ? ' ▸' : '')}
                                                            </div>
                                                        </div>
                                                    );
                                                });
                                            })()}
                                        </div>
                                    </div>
                                );
                            })}
                            {rowWindow.bottomSpacer > 0 && <div style={{ height: rowWindow.bottomSpacer }} />}
                        </div>
                    </div>
                )}
            </div>

            {/* Program actions: current program on archive channels (live /
                from start / download), past replayable program (from start /
                download) or future program (reminders / recording) */}
            {programPopover && (() => {
                const { channel, program } = programPopover;
                const isFutureProgram = Date.parse(program.start) > now;
                // Programa que já terminou não tem "ao vivo": o menu dele é só
                // ▶ do início e ⬇ baixar.
                const isAiringProgram = isAiringNow(program.start, program.end, now);
                const popoverReminderId = reminderId(channel.name, program.start);
                const popoverScheduleId = scheduleId(channel.name, program.start);
                const actions: ProgramPopoverAction[] = isFutureProgram
                    ? [
                        ...(reminderIds.has(popoverReminderId)
                            ? [{
                                key: 'remove-reminder',
                                icon: '🔕',
                                label: t('guide', 'removeReminder'),
                                onClick: () => {
                                    reminderService.removeReminder(popoverReminderId);
                                    setProgramPopover(null);
                                }
                            }]
                            : ([undefined, 'daily', 'weekly'] as const).map(recurrence => ({
                                key: `add-reminder-${recurrence ?? 'once'}`,
                                icon: recurrence ? '🔁' : '🔔',
                                label: t('guide', recurrence === 'daily' ? 'remindDaily'
                                    : recurrence === 'weekly' ? 'remindWeekly' : 'remind'),
                                onClick: () => {
                                    reminderService.addReminder({
                                        channelName: channel.name,
                                        streamId: channel.stream_id,
                                        categoryId: channel.category_id,
                                        title: program.title,
                                        startIso: program.start,
                                        recurrence
                                    });
                                    setProgramPopover(null);
                                }
                            }))),
                        scheduleIds.has(popoverScheduleId)
                            ? {
                                key: 'remove-recording',
                                icon: '⏹',
                                label: t('guide', 'cancelRecording'),
                                onClick: () => {
                                    scheduledRecordingService.remove(popoverScheduleId);
                                    setProgramPopover(null);
                                }
                            }
                            : {
                                key: 'add-recording',
                                icon: '⏺',
                                label: t('guide', 'scheduleRecording'),
                                onClick: () => {
                                    scheduledRecordingService.add({
                                        channelName: channel.name,
                                        streamId: channel.stream_id,
                                        title: program.title,
                                        startIso: program.start,
                                        endIso: program.end
                                    });
                                    setProgramPopover(null);
                                }
                            }
                    ]
                    : [
                        ...(isAiringProgram
                            ? [{
                                key: 'watch-live',
                                icon: '📡',
                                label: t('guide', 'watchLive'),
                                onClick: () => {
                                    setProgramPopover(null);
                                    setPlayingChannel(channel);
                                }
                            }]
                            : []),
                        {
                            key: 'watch-from-start',
                            icon: '▶',
                            label: t('guide', 'watchFromStart'),
                            onClick: () => startReplay(channel, program)
                        },
                        {
                            key: 'download-replay',
                            icon: '⬇',
                            label: t('guide', 'downloadReplay'),
                            onClick: () => { void downloadReplay(channel, program); }
                        }
                    ];
                return (
                    <ProgramActionsPopover
                        title={program.title}
                        anchor={programPopover.anchor}
                        onClose={() => setProgramPopover(null)}
                        actions={actions}
                    />
                );
            })()}

            {playingChannel && (
                <AsyncVideoPlayer
                    movie={playingChannel}
                    buildStreamUrl={buildLiveStreamUrl}
                    onClose={() => setPlayingChannel(null)}
                    customTitle={playingChannel.name}
                    contentId={playingChannel.stream_id.toString()}
                    contentType="live"
                />
            )}

            {timeshiftPlayback && (
                <AsyncVideoPlayer
                    movie={timeshiftPlayback.channel}
                    buildStreamUrl={buildTimeshiftStreamUrl}
                    onClose={() => setTimeshiftPlayback(null)}
                    customTitle={`${timeshiftPlayback.program.title} — ${timeshiftPlayback.channel.name}`}
                    contentId={`${timeshiftPlayback.channel.stream_id}-ts-${timeshiftPlayback.program.start}`}
                    contentType="live"
                />
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Small anchored action popover for a program block. Action list is
// slot-friendly: future features (e.g. reminders) just append entries.
// ---------------------------------------------------------------------------
interface ProgramPopoverAction {
    key: string;
    icon?: string;
    label: string;
    onClick: () => void;
}

function ProgramActionsPopover({ title, anchor, actions, onClose }: {
    title: string;
    anchor: { x: number; y: number };
    actions: ProgramPopoverAction[];
    onClose: () => void;
}) {
    const POPOVER_WIDTH = 232;
    const estimatedHeight = 40 + actions.length * 42;
    const left = Math.max(8, Math.min(anchor.x, window.innerWidth - POPOVER_WIDTH - 8));
    const top = Math.max(8, Math.min(anchor.y + 6, window.innerHeight - estimatedHeight - 8));
    return (
        <>
            {/* Click-away backdrop */}
            <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 80 }} />
            <div
                role="menu"
                style={{
                    position: 'fixed', left, top, zIndex: 81,
                    width: POPOVER_WIDTH, boxSizing: 'border-box',
                    background: 'var(--ns-bg-panel)',
                    border: '1px solid rgba(var(--ns-accent-rgb), 0.35)',
                    borderRadius: '12px',
                    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.55)',
                    padding: '6px'
                }}
            >
                <div style={{
                    padding: '8px 10px 6px',
                    fontSize: '11px', fontWeight: 700,
                    textTransform: 'uppercase', letterSpacing: '0.5px',
                    color: 'var(--ns-accent-light)',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                }}>
                    {title}
                </div>
                {actions.map(action => (
                    <button
                        key={action.key}
                        className="guide-popover-action"
                        role="menuitem"
                        onClick={action.onClick}
                        style={{
                            display: 'flex', alignItems: 'center', gap: '10px',
                            width: '100%', textAlign: 'left',
                            background: 'transparent', border: 'none', cursor: 'pointer',
                            borderRadius: '8px', padding: '10px 10px',
                            fontSize: '13px', fontWeight: 500,
                            color: 'rgba(229, 231, 235, 1)',
                            transition: 'background 0.15s ease'
                        }}
                    >
                        {action.icon && <span aria-hidden style={{ fontSize: '13px' }}>{action.icon}</span>}
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {action.label}
                        </span>
                    </button>
                ))}
            </div>
        </>
    );
}

/** "HH:MM" plus "dd/MM" when the timestamp falls on another day. */
function formatGuideDayTime(ms: number): string {
    const time = formatGuideTime(ms);
    const date = new Date(ms);
    const today = new Date();
    if (date.toDateString() === today.toDateString()) return time;
    return `${date.toLocaleDateString(languageService.getLocale(), { day: '2-digit', month: '2-digit' })} ${time}`;
}

function ChannelLetterFallback({ name }: { name: string }) {
    // Skip country/quality prefixes when picking the letter (e.g. "BR: Globo" → G)
    const cleaned = name.replace(/^[a-z]{2,3}\s*[:|]\s*/i, '').trim();
    const letter = (cleaned[0] || name[0] || '?').toUpperCase();
    return (
        <div style={{
            width: '100%', height: '100%',
            background: 'linear-gradient(135deg, var(--ns-accent) 0%, var(--ns-accent-grad-to) 100%)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '16px', fontWeight: 700, color: 'white'
        }}>
            {letter}
        </div>
    );
}

const pageWrapperStyle: React.CSSProperties = {
    position: 'relative',
    height: '100%',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column'
};

const backdropStyle: React.CSSProperties = {
    position: 'fixed',
    inset: 0,
    background: 'linear-gradient(135deg, var(--ns-bg-deep) 0%, var(--ns-bg-panel) 50%, var(--ns-bg-tint) 100%)',
    zIndex: 0
};

const pagerButtonStyle: React.CSSProperties = {
    width: '34px',
    height: '34px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'rgba(var(--ns-accent-rgb), 0.12)',
    color: 'var(--ns-accent-light)',
    border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
    borderRadius: '10px',
    fontSize: '11px',
    cursor: 'pointer',
    transition: 'background 0.2s ease'
};

const rowPlaceholderStyle: React.CSSProperties = {
    position: 'absolute',
    left: '12px',
    top: '50%',
    transform: 'translateY(-50%)',
    fontSize: '12px',
    fontStyle: 'italic',
    color: 'rgba(100, 116, 139, 0.8)'
};
