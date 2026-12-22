import { useState, useEffect, useCallback, useMemo } from 'react';
import { useDLNA, type DLNADevice } from '../hooks/useDLNA';
import { mensagemDaFalhaDoCastDlna } from '../services/falhaDoCastDlna';
import { useAirPlay, type AirPlayDevice } from '../hooks/useAirPlay';
import { useChromecast, type ChromecastDevice } from '../hooks/useChromecast';
import { useLanguage } from '../services/languageService';
import { buildSeasonTailQueue, type CastQueueItem } from '../services/castQueue';
import { ModalBase } from './ModalBase';
import './CastDeviceSelector.css';

export interface CastDevice {
    id: string;
    name: string;
    type: 'dlna' | 'airplay' | 'chromecast';
    available: boolean;
    source?: 'discovered' | 'manual';
    isSamsung?: boolean;
    cast: () => void;
}

interface CastDeviceSelectorProps {
    videoUrl: string;
    videoTitle: string;
    /** Current subtitle as WebVTT text — forwarded to the TV. */
    subtitleVtt?: string | null;
    /** Movie/series ids so a subtitle can be fetched here if none is loaded. */
    tmdbId?: string | number;
    imdbId?: string;
    /**
     * Optional playlist. When present the picker casts a QUEUE: a Chromecast
     * gets the whole queue (native QUEUE_LOAD); DLNA/AirPlay have no queue
     * protocol, so they start the first item. `videoUrl`/`videoTitle` are then
     * ignored (the first queue item drives the single-cast hooks).
     */
    queue?: CastQueueItem[];
    /** Content identity + resume position, so the Chromecast cast resumes and
     * records watch history (via GlobalCastIndicator). Absent for live/queues. */
    contentId?: string;
    contentType?: 'movie' | 'series' | 'live';
    seasonNumber?: number;
    episodeNumber?: number;
    startPosition?: number;
    onClose: () => void;
    onDeviceSelected: (device: CastDevice) => void;
}

export function CastDeviceSelector({
    videoUrl,
    videoTitle,
    subtitleVtt,
    tmdbId,
    imdbId,
    queue,
    contentId,
    contentType,
    seasonNumber,
    episodeNumber,
    startPosition,
    onClose,
    onDeviceSelected
}: CastDeviceSelectorProps) {
    // A subtitle fetched here (VOD from M3U/Stalker has no embedded subs)
    // overrides whatever the player had, and rides along in the cast.
    const [fetchedVtt, setFetchedVtt] = useState<string | null>(null);
    const effectiveVtt = fetchedVtt ?? subtitleVtt;
    // Casting a single series episode → resolve the season's remaining episodes
    // in the background so a Chromecast gets a queue (⏮/⏭ + autoplay of the
    // next episode). The promise is kept so a device pick BEFORE it settles
    // waits for it (bounded) instead of silently casting a queue-less episode.
    const [tailQueue, setTailQueue] = useState<CastQueueItem[] | null>(null);
    const [tailQueuePromise, setTailQueuePromise] = useState<Promise<CastQueueItem[]> | null>(null);
    // When casting a queue, the single-cast hooks (DLNA/AirPlay/single Chromecast)
    // operate on the first item; the whole queue only goes to Chromecast below.
    const isQueue = !!queue && queue.length > 0;
    const primaryUrl = isQueue ? (queue![0].url || videoUrl) : videoUrl;
    const primaryTitle = isQueue ? (queue![0].title || videoTitle) : videoTitle;
    const dlna = useDLNA(primaryUrl, primaryTitle, effectiveVtt);
    const airplay = useAirPlay(primaryUrl, primaryTitle);
    // A single video (not a queue) carries its identity + resume position.
    const castContext = useMemo(() => (
        !isQueue && contentId
            ? { startPosition, contentId, contentType, season: seasonNumber, episode: episodeNumber }
            : undefined
    ), [isQueue, contentId, contentType, seasonNumber, episodeNumber, startPosition]);
    // "Ao vivo" não dá pra deduzir da extensão: playlist M3U manda o
    // direct_source cru (.ts, ou sem extensão), portal Stalker devolve o link
    // do create-link e o timeshift no formato (b) é um .php com query. Sem
    // olhar o contentType da tela, o canal ia como BUFFERED — a TV desenhava
    // barra de progresso falsa (o LOAD usa live ? 'LIVE' : 'BUFFERED') e ainda
    // recebia o currentTime do player local como posição inicial.
    const chromecast = useChromecast(primaryUrl, primaryTitle, contentType === 'live' || /\.m3u8(\?|$)/.test(primaryUrl), effectiveVtt, castContext);
    const { devices: dlnaDevices, discoverDevices, castToDevice, ultimaFalhaDoCast, addDevice, error: dlnaError, isDiscovering } = dlna;
    const { devices: airplayDevices, castToDevice: castToAirPlayDevice, discoverDevices: discoverAirPlay } = airplay;
    const { devices: chromecastDevices, castToDevice: castToChromecast, discoverDevices: discoverChromecast } = chromecast;
    const [view, setView] = useState<'list' | 'add'>('list');
    const [deviceName, setDeviceName] = useState('');
    const [deviceIP, setDeviceIP] = useState('');
    const [devicePort, setDevicePort] = useState('9197');
    // Cadastro manual em andamento: as sondas levam até ~3 s com a TV
    // desligada, e sem isto o botão aceitava cliques repetidos.
    const [addingDevice, setAddingDevice] = useState(false);
    // Nome do aparelho escolhido enquanto o cast não respondeu (null = ocioso).
    // Era só um booleano, e o único efeito dele na tela era apagar a lista;
    // guardando o NOME dá pra dizer em QUEM o app está tentando conectar.
    const [castingDevice, setCastingDevice] = useState<string | null>(null);
    const casting = castingDevice !== null;
    const [castError, setCastError] = useState<string | null>(null);
    const [subBusy, setSubBusy] = useState(false);
    const [subMsg, setSubMsg] = useState<string | null>(null);
    const { t } = useLanguage();

    const fetchSubtitle = useCallback(async () => {
        setSubBusy(true);
        setSubMsg(null);
        try {
            const { autoFetchSubtitle, cleanupSubtitleUrl } = await import('../services/subtitleService');
            const result = await autoFetchSubtitle({ title: videoTitle, tmdbId, imdbId });
            if (result?.vttContent) {
                setFetchedVtt(result.vttContent);
                cleanupSubtitleUrl(result.url);
                setSubMsg(t('cast', 'subtitleReady'));
            } else {
                setSubMsg(t('cast', 'subtitleNotFound'));
            }
        } catch {
            setSubMsg(t('cast', 'subtitleNotFound'));
        } finally {
            setSubBusy(false);
        }
    }, [videoTitle, tmdbId, imdbId, t]);

    const handleCast = useCallback(async (device: DLNADevice) => {
        setCastingDevice(device.name);
        setCastError(null);

        const success = await castToDevice(device);

        if (success) {
            onDeviceSelected({
                id: device.id,
                name: device.name,
                type: 'dlna',
                available: true,
                isSamsung: device.isSamsung,
                cast: () => { }
            });
            setTimeout(() => onClose(), 500);
        } else {
            // A falha DESTA tentativa, com o código do main traduzido. O
            // `dlnaError` da closure é o do render de antes do clique (#D098).
            setCastError(mensagemDaFalhaDoCastDlna(ultimaFalhaDoCast(), t));
        }
        setCastingDevice(null);
    }, [castToDevice, ultimaFalhaDoCast, onClose, onDeviceSelected, t]);

    const handleChromecast = useCallback(async (device: ChromecastDevice) => {
        setCastingDevice(device.name);
        setCastError(null);
        let success: boolean;
        if (isQueue) {
            // Native Chromecast queue (QUEUE_LOAD) for the whole season/playlist.
            // A subtitle fetched here rides along on the first (now-playing) item;
            // items that already carry their own subtitleVtt keep it.
            const items = queue!.filter(i => i.url).map((it, idx) =>
                idx === 0 && effectiveVtt && !it.subtitleVtt ? { ...it, subtitleVtt: effectiveVtt } : it
            );
            const res = await window.ipcRenderer.invoke('cast:play-queue', { deviceId: device.id, items })
                .catch(() => null) as { success: boolean } | null;
            success = !!res?.success;
        } else if (contentType === 'series' && tailQueuePromise) {
            // Single episode of a series → season queue from this episode
            // onward, so ⏮/⏭ work and the next episode autoplays. If the
            // background resolve hasn't settled yet (user picked a device
            // fast), WAIT for it (bounded) instead of silently casting a
            // queue-less episode — that was the "remote has no buttons" bug.
            const resolved: CastQueueItem[] = tailQueue ?? await Promise.race([
                tailQueuePromise,
                new Promise<CastQueueItem[]>(resolve => setTimeout(() => resolve([]), 10000)),
            ]).catch(() => [] as CastQueueItem[]);
            if (!resolved || resolved.length <= 1) {
                // Season didn't resolve — honest fallback to the single episode.
                success = await castToChromecast(device);
                if (success) {
                    onDeviceSelected({ id: device.id, name: device.name, type: 'chromecast', available: true, cast: () => { } });
                    setTimeout(() => onClose(), 500);
                } else {
                    setCastError(t('cast', 'failedToTransmit'));
                }
                setCastingDevice(null);
                return;
            }
            const items = resolved.map((it, idx) => idx === 0
                ? {
                    ...it,
                    startTime: typeof startPosition === 'number' && startPosition > 5 ? startPosition : undefined,
                    subtitleVtt: effectiveVtt && !it.subtitleVtt ? effectiveVtt : it.subtitleVtt,
                }
                : it
            );
            const res = await window.ipcRenderer.invoke('cast:play-queue', { deviceId: device.id, items })
                .catch(() => null) as { success: boolean } | null;
            success = !!res?.success;
            // Queue refused (older receiver?) — fall back to the single episode.
            if (!success) success = await castToChromecast(device);
        } else {
            success = await castToChromecast(device);
        }
        if (success) {
            onDeviceSelected({
                id: device.id,
                name: device.name,
                type: 'chromecast',
                available: true,
                cast: () => { }
            });
            setTimeout(() => onClose(), 500);
        } else {
            setCastError(t('cast', 'failedToTransmit'));
        }
        setCastingDevice(null);
    }, [isQueue, queue, tailQueue, tailQueuePromise, contentType, startPosition, effectiveVtt, castToChromecast, onClose, onDeviceSelected, t]);

    // Irmao dos dois de cima. O AirPlay era o unico que chamava o hook cru na
    // lista, entao escolher uma Apple TV nao mexia em `casting`, nao fechava a
    // janela, nao avisava do erro e nao pausava o filme no PC.
    const handleAirplay = useCallback(async (device: AirPlayDevice) => {
        setCastingDevice(device.name);
        setCastError(null);

        const success = await castToAirPlayDevice(device);

        if (success) {
            onDeviceSelected({
                id: device.id,
                name: device.name,
                type: 'airplay',
                available: true,
                cast: () => { }
            });
            setTimeout(() => onClose(), 500);
        } else {
            setCastError(t('cast', 'failedToTransmit'));
        }
        setCastingDevice(null);
    }, [castToAirPlayDevice, onClose, onDeviceSelected, t]);

    // Auto-discover on mount. Só o DLNA: useAirPlay e useChromecast já fazem a
    // própria busca ao montar (setTimeout 0) e seguem num intervalo próprio —
    // repetir aqui dobraria o IPC na abertura (e o airplay:discover segura 2 s).
    useEffect(() => {
        discoverDevices();
    }, [discoverDevices]);

    // "Buscar na rede" procura nos TRÊS protocolos. O clique só chamava o
    // discover do DLNA: a Apple TV esperava a volta de 30 s do useAirPlay e o
    // Chromecast a de 10 s do useChromecast. O ícone segue o `isDiscovering`
    // do DLNA, a busca mais lenta (SSDP de 5 s). O `cast:discover` só cutuca
    // o mDNS e devolve o que JÁ está no mapa (castHandlers.ts) — quem responde
    // ao cutucão chega depois; por isso o Chromecast é relido quando a
    // varredura DLNA termina, junto com o fim do "Buscando...".
    const scanNetwork = useCallback(() => {
        void discoverAirPlay();
        void discoverChromecast();
        void discoverDevices().finally(() => { void discoverChromecast(); });
    }, [discoverDevices, discoverAirPlay, discoverChromecast]);

    // Series episode (no explicit queue): resolve the rest of the season.
    useEffect(() => {
        if (isQueue || contentType !== 'series' || !contentId) return;
        if (typeof seasonNumber !== 'number' || typeof episodeNumber !== 'number') return;
        let cancelled = false;
        const promise = buildSeasonTailQueue(contentId, seasonNumber, episodeNumber);
        // Deferred setState (effect purity rule); function form because a bare
        // promise would be treated as a state updater.
        queueMicrotask(() => { if (!cancelled) setTailQueuePromise(() => promise); });
        void promise.then(items => {
            if (!cancelled && items.length > 1) setTailQueue(items);
        });
        return () => { cancelled = true; };
    }, [isQueue, contentType, contentId, seasonNumber, episodeNumber]);

    const allDevices = useMemo(() => {
        const devices: CastDevice[] = [];

        dlnaDevices.forEach(device => {
            devices.push({
                id: device.id,
                name: device.name,
                type: 'dlna',
                available: device.online,
                source: device.source,
                isSamsung: device.isSamsung,
                cast: () => handleCast(device)
            });
        });

        airplayDevices.forEach(device => {
            devices.push({
                id: device.id,
                name: device.name,
                type: 'airplay',
                available: device.available,
                source: 'discovered',
                cast: () => { void handleAirplay(device); }
            });
        });

        chromecastDevices.forEach(device => {
            devices.push({
                id: device.id,
                name: device.name,
                type: 'chromecast',
                available: device.available,
                source: 'discovered',
                cast: () => { void handleChromecast(device); }
            });
        });

        return devices;
    }, [airplayDevices, chromecastDevices, dlnaDevices, handleAirplay, handleCast, handleChromecast]);

    const handleAddDevice = async () => {
        if (!deviceIP) {
            setCastError(t('cast', 'enterIP'));
            return;
        }

        setAddingDevice(true);
        const outcome = await addDevice(
            deviceName || `TV (${deviceIP})`,
            deviceIP,
            parseInt(devicePort) || 9197
        ).finally(() => setAddingDevice(false));

        if (outcome !== 'failed') {
            setView('list');
            setDeviceName('');
            setDeviceIP('');
            setDevicePort('9197');
            // D199: ninguém respondeu naquele IP. A TV foi salva (pode só
            // estar desligada), mas dizer "deu certo" em silêncio escondia o
            // IP digitado errado até a hora do cast falhar.
            setCastError(outcome === 'unverified'
                ? t('cast', 'tvDidNotAnswer').replace('{ip}', () => deviceIP)
                : null);
        } else {
            setCastError(dlnaError || t('cast', 'errorAddingDevice'));
        }
    };

    const getDeviceIcon = (type: string, source?: string) => {
        if (type === 'airplay') return '🍎';
        if (type === 'chromecast') return '📡';
        return source === 'discovered' ? '📺' : '🖥️';
    };

    const getDeviceTypeName = (type: string) => {
        switch (type) {
            case 'airplay': return 'Apple AirPlay';
            case 'chromecast': return 'Chromecast';
            default: return 'DLNA/UPnP';
        }
    };

    return (
        <>
            <style>{castStyles}</style>
            <ModalBase className="cast-overlay" aoFechar={onClose} aoClicarFora={onClose} rotulo={t('cast', 'title')}>
                <div className="cast-modal" onClick={e => e.stopPropagation()}>
                    {/* Animated Background */}
                    <div className="cast-bg">
                        <div className="cast-orb orb-1" />
                        <div className="cast-orb orb-2" />
                    </div>

                    {/* Header */}
                    <div className="cast-header">
                        <div className="cast-title-row">
                            <div className="cast-icon">📺</div>
                            <div>
                                <h2 className="cast-title">{t('cast', 'title')}</h2>
                                <p className="cast-subtitle">{primaryTitle || t('cast', 'selectDevice')}</p>
                            </div>
                        </div>
                        <button className="cast-close" onClick={onClose}>✕</button>
                    </div>

                    {/* Content */}
                    {view === 'list' ? (
                        <div className="cast-content">
                            {/* Scan Button */}
                            <button
                                className={`scan-btn ${isDiscovering ? 'scanning' : ''}`}
                                onClick={scanNetwork}
                                disabled={isDiscovering}
                            >
                                <span className="scan-icon">{isDiscovering ? '⏳' : '🔍'}</span>
                                <span>{isDiscovering ? t('cast', 'searching') : t('cast', 'searchNetwork')}</span>
                            </button>

                            {/* Attach an external subtitle (for VOD without embedded subs) */}
                            <button
                                className="scan-btn"
                                style={{ marginTop: 8, opacity: effectiveVtt ? 0.75 : 1 }}
                                onClick={() => void fetchSubtitle()}
                                disabled={subBusy}
                            >
                                <span className="scan-icon">{subBusy ? '⏳' : effectiveVtt ? '✅' : '💬'}</span>
                                <span>{effectiveVtt ? t('cast', 'subtitleReady') : t('cast', 'subtitleFetch')}</span>
                            </button>
                            {subMsg && !effectiveVtt && (
                                <div className="cast-error" style={{ background: 'transparent' }}><span>{subMsg}</span></div>
                            )}

                            {/* Queue note: only Chromecast plays the whole season */}
                            {isQueue && queue!.length > 1 && (
                                <div className="cast-help" style={{ marginBottom: 16 }}>
                                    <div className="help-icon">🎞️</div>
                                    <div className="help-text">
                                        {t('cast', 'queueHint').replace('{n}', String(queue!.length))}
                                    </div>
                                </div>
                            )}

                            {/* Error (cast attempt or device discovery) */}
                            {(castError || (!isDiscovering && dlnaError)) && (
                                <div className="cast-error">
                                    <span>⚠️</span>
                                    <span>{castError || dlnaError}</span>
                                </div>
                            )}

                            {/* Conectar demora por desenho: o LAUNCH do Chromecast espera
                                até 15 s (castClient LAUNCH_TIMEOUT_MS) e cada ação SOAP do
                                DLNA 10 s — e num episódio de série a fila da temporada pode
                                somar mais 10 s ANTES disso. Até aqui o único sinal era a
                                lista apagada, que se lê como app travado. */}
                            {castingDevice !== null && (
                                <div className="cast-connecting scanning" role="status" aria-live="polite">
                                    <span className="scan-icon">⏳</span>
                                    <span>{t('cast', 'connecting')} <strong>{castingDevice}</strong></span>
                                </div>
                            )}

                            {/* Device List */}
                            <div className="device-list">
                                {allDevices.length === 0 ? (
                                    <div className="no-devices">
                                        <div className="no-devices-icon">📡</div>
                                        <p>{t('cast', 'noDevices')}</p>
                                        <p className="no-devices-hint">{t('cast', 'addManually')}</p>
                                    </div>
                                ) : (
                                    allDevices.map((device, index) => (
                                        <button
                                            key={device.id}
                                            className={`device-item ${casting ? 'disabled' : ''}`}
                                            onClick={() => device.cast()}
                                            style={{ animationDelay: `${index * 0.05}s` }}
                                            disabled={casting}
                                        >
                                            <div className="device-icon">
                                                {getDeviceIcon(device.type, device.source)}
                                            </div>
                                            <div className="device-info">
                                                <span className="device-name">{device.name}</span>
                                                <span className="device-type">
                                                    {device.isSamsung ? 'Samsung TV' : getDeviceTypeName(device.type)}
                                                    {device.source === 'discovered' && ' • ' + t('cast', 'discovered')}
                                                </span>
                                            </div>
                                            <div className="device-status">
                                                {device.available ? (
                                                    <span className="status-dot online" />
                                                ) : (
                                                    <span className="status-dot offline" />
                                                )}
                                            </div>
                                        </button>
                                    ))
                                )}
                            </div>

                            {/* Add Device Button */}
                            <button className="add-device-btn" onClick={() => setView('add')}>
                                <span>➕</span>
                                <span>{t('cast', 'addTVManually')}</span>
                            </button>

                            {/* Help */}
                            <div className="cast-help">
                                <div className="help-icon">💡</div>
                                <div className="help-text">
                                    <strong>{t('cast', 'tip')}</strong> {t('cast', 'tipText')}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="cast-content">
                            <button className="back-btn" onClick={() => setView('list')}>
                                ← {t('cast', 'back')}
                            </button>

                            <h3 className="add-title">{t('cast', 'addSmartTV')}</h3>

                            {castError && (
                                <div className="cast-error">
                                    <span>⚠️</span>
                                    <span>{castError}</span>
                                </div>
                            )}

                            <div className="form-group">
                                <label>{t('cast', 'nameOptional')}</label>
                                <input
                                    type="text"
                                    value={deviceName}
                                    onChange={(e) => setDeviceName(e.target.value)}
                                    placeholder="Samsung TV, LG TV..."
                                    className="form-input"
                                />
                            </div>

                            <div className="form-group">
                                <label>{t('cast', 'ipAddress')} *</label>
                                <input
                                    type="text"
                                    value={deviceIP}
                                    onChange={(e) => setDeviceIP(e.target.value)}
                                    placeholder="192.168.1.100"
                                    className="form-input"
                                />
                            </div>

                            <div className="form-group">
                                <label>{t('cast', 'port')}</label>
                                <input
                                    type="text"
                                    value={devicePort}
                                    onChange={(e) => setDevicePort(e.target.value)}
                                    placeholder="9197"
                                    className="form-input"
                                />
                            </div>

                            <button className="submit-btn" onClick={handleAddDevice} disabled={addingDevice}>
                                {t('cast', 'addTV')}
                            </button>

                            <div className="cast-help">
                                <div className="help-icon">📺</div>
                                <div className="help-text">
                                    <strong>{t('cast', 'howToFindIP')}</strong> {t('cast', 'howToFindIPText')}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </ModalBase>
        </>
    );
}

// So `.orb-1`/`.orb-2` ficam aqui (o resto esta em CastDeviceSelector.css): o mesmo nome solto existe
// em ProfileSelector, e um .css importado entraria na cascata em outra ordem que este <style>.
const castStyles = `
.orb-1 {
    width: 200px;
    height: 200px;
    background: linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to));
    top: -50px;
    right: -50px;
    animation: castOrbFloat 8s ease-in-out infinite;
}
.orb-2 {
    width: 150px;
    height: 150px;
    background: linear-gradient(135deg, #3b82f6, #06b6d4);
    bottom: -30px;
    left: -30px;
    animation: castOrbFloat 10s ease-in-out infinite reverse;
}
`;
