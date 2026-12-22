// App Notification Service
// Centralized notification system for all app notifications

import { profileService } from './profileService';
import { playlistScopedKey } from './activePlaylistService';
import { favoritesService } from './favoritesService';
import { watchProgressService } from './watchProgressService';
import { languageService } from './languageService';
import { sortedSeasonKeys } from '../utils/seriesEpisodes';
import { asList } from '../utils/catalogPayload';
import { estadoDoPortao } from './checagemDoClique';
import { carregarPortaoDoCatalogo } from './portaoDoCatalogo';
import { isContentGateOff, toCategoryIds, type ContentGateState } from './contentGate';

/**
 * 🔒 O portão do perfil ATIVO para o aviso de episódio novo (sino e toast).
 *
 * Quem monitora são favoritos e progresso, que só guardam id e nome: a categoria
 * (o que diz se o título é adulto) está no catálogo. Sem consultá-lo, série que o
 * perfil não pode ver avisava com nome e capa. Só é montado quando há aviso a dar
 * E o filtro está valendo; sem filtro nada é carregado. LANÇA se não souber
 * julgar — quem chama não avisa (falha FECHA).
 */
async function carregarJulgamentoDeSeries(estado: ContentGateState): Promise<(nome: string, id: string) => boolean> {
    const [filtro, resposta] = await Promise.all([
        carregarPortaoDoCatalogo(estado, ['series']),
        window.ipcRenderer.invoke('streams:get-series') as Promise<{ success?: boolean; data?: unknown } | null>,
    ]);
    if (!resposta?.success) throw new Error('streams:get-series falhou');
    const catalogo = new Map(asList<Record<string, unknown>>(resposta.data).map(item => [
        String(item.series_id ?? ''),
        { name: String(item.name ?? ''), categoryIds: toCategoryIds(item.category_id) },
    ]));
    return (nome, id) => {
        // Fora do catálogo não há categoria para julgar: não avisa.
        const entrada = catalogo.get(id);
        if (!entrada) return false;
        // Pelo nome do catálogo E pelo que ficou salvo no favorito/progresso.
        return filtro({ kind: 'series', name: entrada.name, categoryIds: entrada.categoryIds })
            && (nome === '' || nome === entrada.name || filtro({ kind: 'series', name: nome, categoryIds: entrada.categoryIds }));
    };
}

// Notification types
export type NotificationType =
    | 'new_season'
    | 'new_episodes'
    | 'epg_keyword'
    | 'download_complete'
    | 'download_failed'
    | 'download_started'
    | 'program_reminder'
    | 'dvr_recording'
    | 'wrapped_annual'
    | 'weekly_summary';

export interface NotificationI18n {
    titleKey: string;
    /** Emoji (ou similar) colado antes do titulo traduzido. */
    titlePrefix?: string;
    messageKey: string;
    params?: Record<string, string | number>;
}

type Traduzir = (section: string, key: string) => string;

/** Titulo e corpo para exibir: por chave quando ha, senao o texto salvo. */
export function textoDaNotificacao(
    notification: Pick<AppNotification, 'title' | 'message' | 'i18n'>,
    t: Traduzir = (section, key) => languageService.t(section, key)
): { title: string; message: string } {
    const i = notification.i18n;
    if (!i) return { title: notification.title, message: notification.message };
    let message = t('notifications', i.messageKey);
    for (const [nome, valor] of Object.entries(i.params ?? {})) {
        message = message.replace(`{${nome}}`, () => String(valor));
    }
    return {
        title: `${i.titlePrefix ? `${i.titlePrefix} ` : ''}${t('notifications', i.titleKey)}`,
        message,
    };
}

export interface AppNotification {
    id: string;
    type: NotificationType;
    title: string;
    message: string;
    poster?: string;
    contentId?: string;
    contentType?: 'movie' | 'series' | 'episode';
    createdAt: string;
    read: boolean;
    /**
     * Texto por CHAVE (secao `notifications`): o painel monta titulo e corpo na
     * hora de exibir, no idioma atual. `title`/`message` guardam o texto ja
     * pronto (idioma da hora) e valem para notificacoes antigas e para os
     * avisos que ainda nao usam chave.
     */
    i18n?: NotificationI18n;
    // Extra data for specific types
    meta?: {
        seriesId?: string;
        seriesName?: string;
        seasonNumber?: number;
        episodeNumber?: number;
        newSeasons?: number;
        newEpisodes?: number;
    };
}

export interface SeriesEpisodeData {
    seriesId: string;
    seriesName: string;
    poster: string;
    lastKnownSeasons: number;
    lastKnownEpisodes: number;
    lastChecked: string;
}

type NotificationCallback = (notifications: AppNotification[]) => void;

/** How often the background new-episode check runs while the app is open. */
export const EPISODE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h

class AppNotificationService {
    private readonly STORAGE_KEY_PREFIX = 'app_notifications';
    private readonly SERIES_DATA_KEY_PREFIX = 'series_episode_data';
    private listeners: NotificationCallback[] = [];
    private isCheckingEpisodes = false;
    // Background periodic check bookkeeping (single shared timer).
    private periodicTimer: ReturnType<typeof setInterval> | null = null;

    // Get storage key for current profile
    private getStorageKey(suffix: string): string {
        const activeProfile = profileService.getActiveProfile();
        if (!activeProfile) return `${suffix}_default`;
        return `${suffix}_${activeProfile.id}`;
    }

    /**
     * Chave dos TOTAIS do provedor — por (perfil, PLAYLIST), como o progresso.
     *
     * O `series_id` do Xtream é um inteiro por provedor e colide entre
     * playlists: com a chave só por perfil, o total da playlist A ficava
     * valendo para a série de mesmo id da playlist B. Isso já fabricava
     * "📺 Novos Episódios" ao trocar de playlist, e passaria a marcar série
     * como concluída sem ela estar.
     */
    private getSeriesDataKey(): string {
        const activeProfile = profileService.getActiveProfile();
        if (!activeProfile) return `${this.SERIES_DATA_KEY_PREFIX}_default`;
        return playlistScopedKey(this.SERIES_DATA_KEY_PREFIX, activeProfile.id);
    }

    // Get stored series data
    private getSeriesData(): Map<string, SeriesEpisodeData> {
        try {
            const key = this.getSeriesDataKey();
            const data = localStorage.getItem(key);
            if (!data) return new Map();
            const parsed = JSON.parse(data);
            return new Map(Object.entries(parsed));
        } catch {
            return new Map();
        }
    }

    // Save series data
    private saveSeriesData(data: Map<string, SeriesEpisodeData>): void {
        const key = this.getSeriesDataKey();
        const obj = Object.fromEntries(data);
        localStorage.setItem(key, JSON.stringify(obj));
    }

    // Get all notifications
    getNotifications(): AppNotification[] {
        try {
            const key = this.getStorageKey(this.STORAGE_KEY_PREFIX);
            const data = localStorage.getItem(key);
            if (!data) return [];
            return JSON.parse(data);
        } catch {
            return [];
        }
    }

    // Save notifications
    private saveNotifications(notifications: AppNotification[]): void {
        const key = this.getStorageKey(this.STORAGE_KEY_PREFIX);
        // Keep only last 50 notifications
        const trimmed = notifications.slice(0, 50);
        localStorage.setItem(key, JSON.stringify(trimmed));
        this.notifyListeners(trimmed);
    }

    // Add notification (public method for external use)
    addNotification(notification: Omit<AppNotification, 'id' | 'createdAt' | 'read'>): AppNotification {
        const notifications = this.getNotifications();

        const newNotification: AppNotification = {
            ...notification,
            id: `${notification.type}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            createdAt: new Date().toISOString(),
            read: false
        };

        notifications.unshift(newNotification);
        this.saveNotifications(notifications);

        return newNotification;
    }

    // Add download notification
    addDownloadNotification(
        status: 'started' | 'complete' | 'failed',
        contentName: string,
        contentType: 'movie' | 'series' | 'episode',
        poster?: string,
        meta?: { seriesName?: string; seasonNumber?: number; episodeNumber?: number }
    ): AppNotification {
        const typeMap = {
            started: 'download_started' as NotificationType,
            complete: 'download_complete' as NotificationType,
            failed: 'download_failed' as NotificationType
        };

        const t = (section: string, key: string) => languageService.t(section, key);

        const titleMap = {
            started: `📥 ${t('notifications', 'downloadStarted')}`,
            complete: `✅ ${t('notifications', 'downloadComplete')}`,
            failed: `❌ ${t('notifications', 'downloadFailed')}`
        };

        const i18nMap: Record<typeof status, NotificationI18n> = {
            started: { titleKey: 'downloadStarted', titlePrefix: '📥', messageKey: 'downloadStartedBody', params: { name: contentName } },
            complete: { titleKey: 'downloadComplete', titlePrefix: '✅', messageKey: 'downloadCompleteBody', params: { name: contentName } },
            failed: { titleKey: 'downloadFailed', titlePrefix: '❌', messageKey: 'downloadFailedBody', params: { name: contentName } },
        };

        return this.addNotification({
            type: typeMap[status],
            title: titleMap[status],
            message: textoDaNotificacao({ title: '', message: '', i18n: i18nMap[status] }, t).message,
            i18n: i18nMap[status],
            poster,
            contentType,
            meta
        });
    }

    // Get unread count
    getUnreadCount(): number {
        return this.getNotifications().filter(n => !n.read).length;
    }

    // Mark notification as read
    markAsRead(notificationId: string): void {
        const notifications = this.getNotifications();
        const notification = notifications.find(n => n.id === notificationId);
        if (notification) {
            notification.read = true;
            this.saveNotifications(notifications);
        }
    }

    // Mark all as read
    markAllAsRead(): void {
        const notifications = this.getNotifications();
        notifications.forEach(n => n.read = true);
        this.saveNotifications(notifications);
    }

    // Clear all notifications
    clearAll(): void {
        this.saveNotifications([]);
    }

    // Delete a specific notification
    deleteNotification(notificationId: string): void {
        const notifications = this.getNotifications().filter(n => n.id !== notificationId);
        this.saveNotifications(notifications);
    }

    // Subscribe to notification changes
    subscribe(callback: NotificationCallback): () => void {
        this.listeners.push(callback);
        return () => {
            this.listeners = this.listeners.filter(l => l !== callback);
        };
    }

    // Notify all listeners
    private notifyListeners(notifications: AppNotification[]): void {
        this.listeners.forEach(callback => callback(notifications));
    }

    // ========== Episode Checking ==========

    // Get all series to monitor (favorites + watched)
    private async getSeriesToMonitor(): Promise<Array<{ id: string; name: string; poster: string }>> {
        const seriesMap = new Map<string, { id: string; name: string; poster: string }>();

        // Get favorites (series only)
        const favorites = favoritesService.getAll().filter(f => f.type === 'series');
        favorites.forEach(f => {
            seriesMap.set(f.id, { id: f.id, name: f.title, poster: f.poster });
        });

        // Get series with watch progress
        const continueWatching = watchProgressService.getContinueWatching();
        continueWatching.forEach((progress, seriesId) => {
            if (!seriesMap.has(seriesId)) {
                seriesMap.set(seriesId, {
                    id: seriesId,
                    name: progress.seriesName,
                    poster: ''
                });
            }
        });

        return Array.from(seriesMap.values());
    }

    /**
     * Totais (temporadas/episódios) de uma série, pelo handler do main.
     *
     * Era um `fetch()` CRU do renderer para
     * `${url}/player_api.php?username=…&password=…&action=get_series_info`,
     * montado com as credenciais lidas por `auth:get-credentials`. Fora da
     * pilha do main isso (a) ignorava a `certificatePolicy` — provedor com
     * certificado inválido que o app aceita em todo o resto falhava só aqui,
     * deixando o sino mudo; (b) só falava Xtream: em M3U/Stalker a URL do
     * `player_api.php` nem existe, então a checagem nunca funcionou nessas
     * playlists; e (c) trazia usuário e senha para dentro do renderer sem
     * necessidade.
     *
     * `series:get-info` já resolve os três — axios + `resolveProviderHttpsAgent`
     * no Xtream, e a mesma forma `{episodes: {...}}` montada da lista em
     * M3U/Stalker. É o mesmo handler que o ContentDetailModal consome.
     */
    private async fetchSeriesInfo(seriesId: string): Promise<{ seasons: number; episodes: number; poster: string } | null> {
        try {
            const result = await window.ipcRenderer.invoke('series:get-info', { seriesId }) as {
                success?: boolean;
                info?: { episodes?: Record<string, unknown[]>; info?: { cover?: string } };
            };
            if (!result?.success || !result.info) return null;

            const episodes = result.info.episodes || {};
            const seasonKeys = sortedSeasonKeys(episodes);

            // "Deu certo" sem NENHUMA temporada é o mesmo caso que o
            // ContentDetailModal já trata como erro: `series_id` posicional da
            // M3U deslocado (série nova no meio empurra todo mundo), Stalker
            // sem temporadas, ou painel que responde erro em HTTP 200. Gravar
            // 0/0 como total conhecido apagaria o baseline e fabricaria um
            // "🎉 Nova Temporada" falso na rodada seguinte, quando o provedor
            // voltasse ao normal.
            if (seasonKeys.length === 0) return null;

            let totalEpisodes = 0;
            seasonKeys.forEach(season => {
                totalEpisodes += (episodes[season] || []).length;
            });

            return {
                seasons: seasonKeys.length,
                episodes: totalEpisodes,
                // M3U/Stalker não mandam `info.cover`: o poster cai no do item
                // monitorado (favorito / continuar assistindo).
                poster: result.info.info?.cover || ''
            };
        } catch (error) {
            console.error('Error fetching series info:', error);
            return null;
        }
    }

    // Check for new episodes
    async checkForNewEpisodes(): Promise<AppNotification[]> {
        if (this.isCheckingEpisodes) return [];
        this.isCheckingEpisodes = true;

        const newNotifications: AppNotification[] = [];

        try {
            const seriesToMonitor = await this.getSeriesToMonitor();
            const seriesData = this.getSeriesData();

            // Portão do perfil ativo, montado só na primeira série que tem algo
            // a avisar (e só com filtro valendo — sem filtro: nada de IPC).
            const estado = estadoDoPortao(profileService.getActiveProfile()?.isKids || false);
            let julgamento: Promise<(nome: string, id: string) => boolean> | null = null;
            const perfilPodeVer = async (s: { id: string; name: string }): Promise<boolean | null> => {
                if (isContentGateOff(estado)) return true;
                julgamento ??= carregarJulgamentoDeSeries(estado);
                try {
                    return (await julgamento)(s.name, s.id);
                } catch {
                    return null;
                }
            };

            for (const series of seriesToMonitor) {
                const currentInfo = await this.fetchSeriesInfo(series.id);
                if (!currentInfo) continue;

                const storedData = seriesData.get(series.id);
                const poster = currentInfo.poster || series.poster;

                // Série que o perfil não pode ver não avisa. Barrada: aprende o
                // total mesmo assim (não vira rajada quando o filtro mudar).
                // Sem saber julgar (catálogo fora do ar): nem avisa nem aprende,
                // para a próxima rodada tentar de novo.
                let podeAvisar = true;
                if (storedData && (currentInfo.seasons > storedData.lastKnownSeasons || currentInfo.episodes > storedData.lastKnownEpisodes)) {
                    const veredito = await perfilPodeVer(series);
                    if (veredito === null) continue;
                    podeAvisar = veredito;
                }

                if (storedData && podeAvisar) {
                    const newSeasons = currentInfo.seasons - storedData.lastKnownSeasons;
                    const newEpisodes = currentInfo.episodes - storedData.lastKnownEpisodes;

                    if (newSeasons > 0) {
                        const notification = this.addNotification({
                            type: 'new_season',
                            title: `🎉 ${languageService.t('notifications', 'newSeason')}`,
                            message: languageService
                                .t('notifications', newSeasons > 1 ? 'newSeasonBodyMany' : 'newSeasonBodyOne')
                                .replace('{count}', String(newSeasons))
                                .replace('{name}', () => series.name),
                            i18n: {
                                titleKey: 'newSeason',
                                titlePrefix: '🎉',
                                messageKey: newSeasons > 1 ? 'newSeasonBodyMany' : 'newSeasonBodyOne',
                                params: { count: newSeasons, name: series.name },
                            },
                            poster,
                            contentType: 'series',
                            contentId: series.id,
                            meta: {
                                seriesId: series.id,
                                seriesName: series.name,
                                newSeasons,
                                newEpisodes
                            }
                        });
                        newNotifications.push(notification);
                                            } else if (newEpisodes > 0) {
                        const notification = this.addNotification({
                            type: 'new_episodes',
                            title: `📺 ${languageService.t('notifications', 'newEpisodes')}`,
                            message: languageService
                                .t('notifications', newEpisodes > 1 ? 'newEpisodesBodyMany' : 'newEpisodesBodyOne')
                                .replace('{count}', String(newEpisodes))
                                .replace('{name}', () => series.name),
                            i18n: {
                                titleKey: 'newEpisodes',
                                titlePrefix: '📺',
                                messageKey: newEpisodes > 1 ? 'newEpisodesBodyMany' : 'newEpisodesBodyOne',
                                params: { count: newEpisodes, name: series.name },
                            },
                            poster,
                            contentType: 'series',
                            contentId: series.id,
                            meta: {
                                seriesId: series.id,
                                seriesName: series.name,
                                newEpisodes
                            }
                        });
                        newNotifications.push(notification);
                                            }
                }

                // Update stored data
                seriesData.set(series.id, {
                    seriesId: series.id,
                    seriesName: series.name,
                    poster,
                    lastKnownSeasons: currentInfo.seasons,
                    lastKnownEpisodes: currentInfo.episodes,
                    lastChecked: new Date().toISOString()
                });

                await new Promise(resolve => setTimeout(resolve, 100));
            }

            this.saveSeriesData(seriesData);
            
        } catch (error) {
            console.error('[Notifications] Error checking for new episodes:', error);
        } finally {
            this.isCheckingEpisodes = false;
        }

        return newNotifications;
    }

    // ========== Background periodic check ==========

    /** True while the background interval is running. */
    isPeriodicCheckRunning(): boolean {
        return this.periodicTimer !== null;
    }

    /**
     * Start (idempotent) the background new-episode check: runs once now, then
     * every `intervalMs` (default 6h). Overlap is prevented by the existing
     * `isCheckingEpisodes` guard inside checkForNewEpisodes (a tick that fires
     * while a prior run is still in flight is a no-op), and the per-series API
     * throttle is honoured because the same method is reused.
     *
     * Returns a teardown function that clears the interval. Calling start again
     * while already running is a no-op (the same single timer is kept), so
     * multiple mounts/unmounts can't spawn parallel intervals.
     */
    startPeriodicCheck(
        intervalMs: number = EPISODE_CHECK_INTERVAL_MS,
        options: { runImmediately?: boolean } = {}
    ): () => void {
        if (this.periodicTimer !== null) {
            // Already running — share the existing timer.
            return () => this.stopPeriodicCheck();
        }

        // Optionally run once on start. The caller (EpisodeToast) already does a
        // delayed one-shot to surface toasts, so it passes runImmediately:false
        // and relies on this only for the recurring cadence. The guard inside
        // checkForNewEpisodes swallows any overlap either way.
        if (options.runImmediately) {
            void this.checkForNewEpisodes();
        }

        this.periodicTimer = setInterval(() => {
            void this.checkForNewEpisodes();
        }, intervalMs);

        return () => this.stopPeriodicCheck();
    }

    /** Clear the background interval (no-op if not running). */
    stopPeriodicCheck(): void {
        if (this.periodicTimer !== null) {
            clearInterval(this.periodicTimer);
            this.periodicTimer = null;
        }
    }

    // Remove series from tracking
    removeSeriesFromTracking(seriesId: string): void {
        const seriesData = this.getSeriesData();
        seriesData.delete(seriesId);
        this.saveSeriesData(seriesData);
    }

    /**
     * Drop tracked-series entries that are no longer monitored.
     *
     * `series_episode_data_<profile>` accumulates one entry per series we ever
     * checked for new episodes and is never pruned automatically
     * (removeSeriesFromTracking is only called by hand). The monitored set is
     * "favorites + series with watch progress" (see getSeriesToMonitor): once a
     * series leaves both, its entry is dead weight. This removes exactly those
     * stale entries and is a no-op when nothing is stale.
     *
     * Returns the number of entries removed (handy for tests/telemetry).
     */
    async pruneStaleSeriesData(): Promise<number> {
        const seriesData = this.getSeriesData();
        if (seriesData.size === 0) return 0;

        const monitored = await this.getSeriesToMonitor();
        const monitoredIds = new Set(monitored.map(s => s.id));

        let removed = 0;
        for (const seriesId of Array.from(seriesData.keys())) {
            if (!monitoredIds.has(seriesId)) {
                seriesData.delete(seriesId);
                removed += 1;
            }
        }

        if (removed > 0) {
            this.saveSeriesData(seriesData);
        }
        return removed;
    }
}

export const appNotificationService = new AppNotificationService();

// Re-export for backward compatibility
export const episodeNotificationService = appNotificationService;

// Type alias for backwards compatibility
export type EpisodeNotification = AppNotification;
