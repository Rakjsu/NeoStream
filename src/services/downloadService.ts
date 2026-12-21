/**
 * Download Service
 * Manages content downloads with progress tracking and queue management
 */

import { appNotificationService } from './episodeNotificationService';
import { lerMaxConexoes, limiteEfetivoDeDownloads } from '../utils/providerConnections';
import { urlDeArquivoLocal } from '../utils/urlDeArquivoLocal';

/** O que a série ocupa — alimenta o modal de confirmação da exclusão. */
export function resumoDaSerie(serie: { seriesName: string; seasons: { episodes: DownloadItem[] }[] }): {
    nome: string;
    episodios: number;
    bytes: number;
} {
    // flatMap nas temporadas: pegar só `seasons[0]` mostraria um terço do
    // tamanho, e a pessoa aprovaria a exclusão vendo o número errado.
    const episodios = serie.seasons.flatMap(temporada => temporada.episodes);
    return {
        nome: serie.seriesName,
        episodios: episodios.length,
        // `size` ausente viraria NaN no total, e "NaN B" no modal é um
        // convite pra confirmar às cegas.
        bytes: episodios.reduce((soma, item) => soma + (item.size || 0), 0),
    };
}

export interface DownloadItem {
    id: string;
    name: string;
    type: 'movie' | 'series' | 'episode';
    url: string;
    cover: string;
    localCover?: string; // Cached poster path
    size: number;
    downloadedBytes: number;
    status: 'pending' | 'downloading' | 'paused' | 'completed' | 'failed';
    /** Velocidade instantânea (bytes/s) — só durante o download. */
    speedBps?: number;
    progress: number;
    filePath?: string;
    error?: string;
    createdAt: number;
    completedAt?: number;
    // Series specific
    seriesName?: string;
    seriesId?: string;
    season?: number;
    episode?: number;
    // Metadata
    plot?: string;
    rating?: string;
    year?: string;
    genres?: string[];
    duration?: number;
    tmdbId?: number;
}

export interface StorageInfo {
    used: number;
    total: number;
    available: number;
    downloadsPath: string;
}

type DownloadEventCallback = (item: DownloadItem) => void;

interface CacheImageResult {
    success: boolean;
    localPath?: string;
}

interface DownloadStartResult {
    success: boolean;
    filePath?: string;
    size?: number;
    error?: string;
}

interface DownloadProgressPayload {
    id: string;
    progress: number;
    downloadedBytes: number;
    totalBytes: number;
}

function getErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error ? error.message : fallback;
}

class DownloadService {
    private downloads: Map<string, DownloadItem> = new Map();
    private queue: string[] = [];
    private isProcessing: boolean = false;
    private maxConcurrent: number = 2;
    /**
     * 🔌 Teto declarado pelo provedor (`user_info.max_connections`).
     * `undefined` = ainda não perguntamos; `null` = perguntamos e ele não
     * declara nada utilizável.
     */
    private limiteDoProvedor: number | null | undefined = undefined;
    private perguntandoOLimite: Promise<void> | null = null;
    private nightOnly: boolean = false;
    private speedMarks: Map<string, { bytes: number; ts: number }> = new Map();
    private activeDownloads: number = 0;
    private listeners: Map<string, DownloadEventCallback[]> = new Map();
    private dbName = 'neostream_downloads';
    private storeName = 'downloads';
    private db: IDBDatabase | null = null;
    // Abertura do IndexedDB + primeira carga. Quem PRECISA persistir espera
    // aqui: saveDownload é no-op com `db` nulo, e um registro feito antes do
    // banco abrir sumia no próximo boot.
    private ready: Promise<void>;

    constructor() {
        // ⚙️ Config da fila persistida (limite simultâneo + modo madrugada).
        try {
            const saved = Number(localStorage.getItem('neostream_dl_max_concurrent'));
            if (saved >= 1 && saved <= 4) this.maxConcurrent = saved;
            this.nightOnly = localStorage.getItem('neostream_dl_night_only') === 'on';
        } catch { /* storage indisponível */ }
        // 🌙 Reavalia a fila periodicamente (a janela da madrugada abre sozinha).
        setInterval(() => { void this.processQueue(); }, 5 * 60_000);
        this.ready = this.initDB().catch(() => undefined);
    }

    private async initDB(): Promise<void> {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, 1);

            request.onerror = () => reject(request.error);

            request.onsuccess = () => {
                this.db = request.result;
                // Só resolve depois da carga: quem escreve logo no boot
                // (transferência recebida do celular) seria sobrescrito pelo
                // snapshot antigo do getAll se corresse em paralelo.
                void this.loadDownloads().then(resolve, resolve);
            };

            request.onupgradeneeded = (event) => {
                const db = (event.target as IDBOpenDBRequest).result;
                if (!db.objectStoreNames.contains(this.storeName)) {
                    db.createObjectStore(this.storeName, { keyPath: 'id' });
                }
            };
        });
    }

    private async loadDownloads(): Promise<void> {
        if (!this.db) return;

        const transaction = this.db.transaction(this.storeName, 'readonly');
        const store = transaction.objectStore(this.storeName);
        const request = store.getAll();

        await new Promise<void>(resolve => {
            request.onsuccess = () => {
                const items = request.result as DownloadItem[];
                items.forEach(item => {
                    // Reset downloading items to paused on app restart
                    if (item.status === 'downloading') {
                        item.status = 'paused';
                    }
                    this.downloads.set(item.id, item);
                });
                resolve();
            };
            request.onerror = () => resolve();
        });
    }

    // Abre o banco de novo quando ele não abriu no boot ou foi fechado pelo
    // navegador (versão trocada, limpeza de armazenamento).
    private async garantirBanco(): Promise<IDBDatabase | null> {
        if (this.db) return this.db;
        // Boot ainda abrindo: espera em vez de abrir uma 2ª conexão (a do
        // initDB sobrescreveria esta e ela vazaria).
        await this.ready;
        if (this.db) return this.db;
        try {
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
                const request = indexedDB.open(this.dbName, 1);
                request.onupgradeneeded = () => {
                    if (!request.result.objectStoreNames.contains(this.storeName)) {
                        request.result.createObjectStore(this.storeName, { keyPath: 'id' });
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            db.onclose = () => { if (this.db === db) this.db = null; };
            this.db = db;
            return db;
        } catch {
            return null;
        }
    }

    // Só resolve quando a transação TERMINOU (oncomplete). Antes o put/delete
    // saía sem esperar: quem fazia `await saveDownload` seguia com o dado
    // ainda não gravado, e uma falha (disco cheio, banco fechado) sumia muda.
    private async gravar(operacao: (store: IDBObjectStore) => void): Promise<void> {
        try {
            const db = await this.garantirBanco();
            if (!db) throw new Error('banco de downloads indisponível');
            await new Promise<void>((resolve, reject) => {
                let tx: IDBTransaction;
                try {
                    tx = db.transaction(this.storeName, 'readwrite');
                } catch (erro) {
                    // Conexão fechada: descarta para reabrir na próxima gravação.
                    if (this.db === db) this.db = null;
                    reject(erro);
                    return;
                }
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error ?? new Error('erro na transação'));
                tx.onabort = () => reject(tx.error ?? new Error('transação abortada'));
                operacao(tx.objectStore(this.storeName));
            });
        } catch (erro) {
            console.error('[downloads] falha ao gravar no IndexedDB:', erro);
            this.avisarFalhaDeGravacao(erro);
        }
    }

    private avisouFalhaDeGravacao = false;
    // A tela é avisada uma vez só (evento 'persistError'), não a cada tick.
    private avisarFalhaDeGravacao(erro: unknown): void {
        if (this.avisouFalhaDeGravacao) return;
        this.avisouFalhaDeGravacao = true;
        this.emit('persistError', { id: '', error: String(erro) } as unknown as DownloadItem);
    }

    private saveDownload(item: DownloadItem): Promise<void> {
        return this.gravar(store => { store.put(item); });
    }

    private deleteDownloadFromDB(id: string): Promise<void> {
        return this.gravar(store => { store.delete(id); });
    }

    // Event handling
    on(event: string, callback: DownloadEventCallback): void {
        if (!this.listeners.has(event)) {
            this.listeners.set(event, []);
        }
        this.listeners.get(event)!.push(callback);
    }

    off(event: string, callback: DownloadEventCallback): void {
        const callbacks = this.listeners.get(event);
        if (callbacks) {
            const index = callbacks.indexOf(callback);
            if (index > -1) {
                callbacks.splice(index, 1);
            }
        }
    }

    private emit(event: string, item: DownloadItem): void {
        const callbacks = this.listeners.get(event);
        if (callbacks) {
            callbacks.forEach(cb => cb(item));
        }
    }

    // Generate unique ID
    private generateId(type: string, name: string): string {
        const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '_');
        return `${type}_${normalized}_${Date.now()}`;
    }

    // Add to download queue
    async addDownload(
        name: string,
        type: 'movie' | 'series' | 'episode',
        url: string,
        cover: string,
        seriesInfo?: { seriesName: string; seriesId?: string; season: number; episode: number },
        metadata?: {
            plot?: string;
            rating?: string;
            year?: string;
            genres?: string[];
            duration?: number;
            tmdbId?: number;
        }
    ): Promise<DownloadItem> {
        const id = this.generateId(type, name);

        // Check if already exists - prevent duplicates
        const existing = this.downloads.get(id);
        if (existing) {
                        return existing;
        }

        // Cache the cover image - for episodes, use seriesName to avoid duplicates
        let localCover: string | undefined;
        try {
            // For episodes, use seriesName as cache key so all eps share same poster
            const cacheKey = type === 'episode' && seriesInfo?.seriesName
                ? `series_${seriesInfo.seriesName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`
                : id;

            // First check if we already have the poster cached for this series
            if (type === 'episode' && seriesInfo?.seriesName) {
                const existingEp = Array.from(this.downloads.values()).find(
                    item => item.seriesName === seriesInfo.seriesName && item.localCover
                );
                if (existingEp?.localCover) {
                    localCover = existingEp.localCover;
                }
            }

            // Only download if we don't have it cached
            if (!localCover) {
                const cacheResult = await window.ipcRenderer.invoke('download:cache-image', {
                    url: cover,
                    id: cacheKey
                }) as CacheImageResult;
                if (cacheResult.success) {
                    localCover = cacheResult.localPath;
                }
            }
        } catch (e) {
            console.warn('Failed to cache cover image:', e);
        }

        const item: DownloadItem = {
            id,
            name,
            type,
            url,
            cover,
            localCover,
            size: 0,
            downloadedBytes: 0,
            status: 'pending',
            progress: 0,
            createdAt: Date.now(),
            ...(seriesInfo && {
                seriesName: seriesInfo.seriesName,
                seriesId: seriesInfo.seriesId,
                season: seriesInfo.season,
                episode: seriesInfo.episode
            }),
            ...(metadata && {
                plot: metadata.plot,
                rating: metadata.rating,
                year: metadata.year,
                genres: metadata.genres,
                duration: metadata.duration,
                tmdbId: metadata.tmdbId
            })
        };

        this.downloads.set(id, item);
        this.queue.push(id);
        await this.saveDownload(item);
        this.emit('added', item);

        this.processQueue();

        return item;
    }

    /**
     * 📥 Item 12: registra um arquivo que chegou pronto do celular (POST
     * /transfer do controle web) como download concluído, pra ele aparecer
     * na página de Downloads e tocar offline como qualquer outro.
     *
     * O `transferId` (id do manifest do main, derivado do arquivo) torna o
     * registro IDEMPOTENTE: o mesmo recebimento pode chegar pelo evento ao vivo
     * E pela reconciliação de boot sem virar duas entradas pro mesmo arquivo.
     */
    async registerReceived(payload: {
        title: string;
        kind: 'movie' | 'episode';
        filePath: string;
        size: number;
        transferId?: string;
        seriesName?: string;
        season?: number;
        episode?: number;
    }): Promise<DownloadItem> {
        await this.ready; // sem o banco aberto, o registro sumia no próximo boot
        const id = payload.transferId
            ? `transfer_${payload.transferId}`
            : this.generateId(payload.kind, payload.title);
        const now = Date.now();
        // A grade principal esconde type==='episode' e o agrupamento por série
        // exige seriesName — sem ele o episódio recebido não aparecia em lugar
        // NENHUM da página, só comia disco. Título "Série · T1E2" é o resgate.
        const seriesName = payload.kind === 'episode'
            ? (payload.seriesName?.trim() || payload.title.split(' · ')[0].trim() || 'Recebidos do celular')
            : undefined;
        const existing = this.downloads.get(id);
        const item: DownloadItem = {
            id,
            name: payload.title,
            type: payload.kind,
            url: '',
            cover: '',
            size: payload.size,
            downloadedBytes: payload.size,
            status: 'completed',
            progress: 100,
            filePath: payload.filePath,
            createdAt: existing?.createdAt ?? now,
            completedAt: now,
            ...(seriesName && {
                seriesName,
                season: payload.season ?? 0,
                episode: payload.episode ?? 0,
            }),
        };
        this.downloads.set(id, item);
        await this.saveDownload(item);
        this.emit('added', item);
        this.emit('completed', item);
        if (!existing) appNotificationService.addDownloadNotification('complete', item.name, item.type);
        return item;
    }

    /**
     * Pergunta ao main quantas conexões o provedor aceita — UMA vez por sessão.
     *
     * O `auth:refresh-user-info` já tem cache com TTL do lado de lá e é o mesmo
     * canal que o banner de expiração da Home usa, então isto não acrescenta
     * tráfego novo ao provedor. Falha de rede deixa `null`: sem resposta, o
     * limite é o que o usuário escolheu — nunca zero.
     */
    private async descobrirLimiteDoProvedor(): Promise<void> {
        if (this.limiteDoProvedor !== undefined) return;
        if (this.perguntandoOLimite) return this.perguntandoOLimite;
        this.perguntandoOLimite = (async () => {
            try {
                const status = await window.ipcRenderer.invoke('auth:refresh-user-info') as
                    { success?: boolean; user?: unknown };
                this.limiteDoProvedor = status?.success ? lerMaxConexoes(status.user) : null;
            } catch {
                this.limiteDoProvedor = null;
            } finally {
                this.perguntandoOLimite = null;
            }
        })();
        return this.perguntandoOLimite;
    }

    /** O que a fila REALMENTE usa: o menor entre a escolha e o teto do provedor. */
    getEffectiveMaxConcurrent(): number {
        return limiteEfetivoDeDownloads(this.maxConcurrent, this.limiteDoProvedor ?? null);
    }

    /** O teto do provedor, para a tela explicar por que a escolha não vale. */
    getProviderMaxConnections(): number | null | undefined {
        return this.limiteDoProvedor;
    }

    /**
     * Versão pública para a tela: garante a resposta e devolve o teto. A fila
     * também chama isto sozinha antes de processar — a tela só antecipa, para
     * poder explicar o limite antes do primeiro download.
     */
    async ensureProviderMaxConnections(): Promise<number | null> {
        await this.descobrirLimiteDoProvedor();
        return this.limiteDoProvedor ?? null;
    }

    // Process download queue
    private async processQueue(): Promise<void> {
        // Antes de qualquer decisão de paralelismo: o provedor tem voto. A
        // primeira passagem espera a resposta; as seguintes leem da memória.
        await this.descobrirLimiteDoProvedor();
        if (this.isProcessing || this.activeDownloads >= this.getEffectiveMaxConcurrent()) {
            return;
        }

        // 🌙 Modo madrugada: a fila só anda entre 0h e 6h.
        if (this.nightOnly && new Date().getHours() >= 6) {
            return;
        }

        const pendingId = this.queue.find(id => {
            const item = this.downloads.get(id);
            return item && item.status === 'pending';
        });

        if (!pendingId) return;

        this.activeDownloads++;
        const item = this.downloads.get(pendingId)!;
        item.status = 'downloading';
        this.emit('started', item);
        await this.saveDownload(item);

        try {
            await this.downloadFile(item);
        } catch (error: unknown) {
            // 🗑️ Excluído/cancelado no meio (D066): o main derrubou o start de
            // propósito. Nada de "falhou" nem de salvar — o put ressuscitaria
            // no IndexedDB o item que a pessoa acabou de apagar.
            if (!this.downloads.has(pendingId)) {
                this.activeDownloads--;
                this.processQueue();
                return;
            }
            // Reler via map alarga o tipo — o TS narrowed pra 'downloading'
            // no set acima e não vê a mutação feita pelo pauseDownload.
            if (this.downloads.get(pendingId)?.status === 'paused') {
                // Pausa manual: as conexões foram destruídas de propósito e o
                // download:start rejeita — o status de pausa é o correto.
                await this.saveDownload(item);
                this.activeDownloads--;
                this.processQueue();
                return;
            }
            item.status = 'failed';
            item.error = getErrorMessage(error, 'Download failed');
            this.emit('error', item);
            await this.saveDownload(item);
            // Send failed notification
            appNotificationService.addDownloadNotification(
                'failed',
                item.name,
                item.type,
                item.localCover || item.cover,
                item.type === 'episode' ? {
                    seriesName: item.seriesName,
                    seasonNumber: item.season,
                    episodeNumber: item.episode
                } : undefined
            );
        }

        this.activeDownloads--;
        this.processQueue();
    }

    // Download file using Electron IPC
    private async downloadFile(item: DownloadItem): Promise<void> {
        return new Promise((resolve, reject) => {
            // 📶 Progresso deste download. Registrado ANTES do invoke de
            // proposito: o main comeca a emitir assim que o arquivo abre.
            const progressHandler = (_event: unknown, data: DownloadProgressPayload) => {
                if (data.id === item.id) {
                    item.progress = data.progress;
                    item.downloadedBytes = data.downloadedBytes;
                    item.size = data.totalBytes;
                    // 📶 MB/s: delta de bytes / delta de tempo entre eventos.
                    const mark = this.speedMarks.get(item.id);
                    const now = Date.now();
                    if (mark && now > mark.ts && data.downloadedBytes >= mark.bytes) {
                        item.speedBps = ((data.downloadedBytes - mark.bytes) * 1000) / (now - mark.ts);
                    }
                    this.speedMarks.set(item.id, { bytes: data.downloadedBytes, ts: now });
                    this.emit('progress', item);
                }
            };
            window.ipcRenderer.on('download:progress', progressHandler);

            /**
             * Solta o listener em TODOS os caminhos de saida. Sem isto, cada
             * download deixava um handler vivo pra sempre: o wrapper fica no
             * Map do preload (electron/preload.ts:255), entao nem o closure nem
             * o DownloadItem capturado sao coletados, e todo evento de
             * progresso passa a percorrer os N handlers acumulados.
             *
             * O sintoma visivel era outro: retomar um download registrava um
             * SEGUNDO handler com o mesmo id, os dois passavam no `data.id ===
             * item.id`, e cada evento virava dois `emit('progress')` — que na
             * tela de Downloads (src/pages/Downloads.tsx:166) sao dois
             * `loadData()`, com IPC de armazenamento em dobro.
             */
            const soltarProgresso = () => {
                window.ipcRenderer.off('download:progress', progressHandler);
            };

            // Start download via IPC
            window.ipcRenderer.invoke('download:start', {
                id: item.id,
                url: item.url,
                name: item.name,
                type: item.type,
                seriesName: item.seriesName,
                season: item.season,
                episode: item.episode
            }).then((result: DownloadStartResult) => {
                if (result.success) {
                    item.filePath = result.filePath;
                    item.size = result.size || 0;
                    item.status = 'completed';
                    item.progress = 100;
                    item.completedAt = Date.now();
                    this.emit('completed', item);
                    this.saveDownload(item);
                    // 🧠 Smart downloads: engatilha o próximo episódio da série.
                    void this.maybeQueueNextEpisode(item);
                    // Send completed notification
                    appNotificationService.addDownloadNotification(
                        'complete',
                        item.name,
                        item.type,
                        item.localCover || item.cover,
                        item.type === 'episode' ? {
                            seriesName: item.seriesName,
                            seasonNumber: item.season,
                            episodeNumber: item.episode
                        } : undefined
                    );
                    resolve();
                } else {
                    reject(new Error(result.error || 'Download failed'));
                }
            }).then(soltarProgresso, (erro) => { soltarProgresso(); reject(erro); });
        });
    }

    // ⚙️ Config da fila (Downloads → cabeçalho).
    getMaxConcurrent(): number {
        return this.maxConcurrent;
    }

    setMaxConcurrent(n: number): void {
        this.maxConcurrent = Math.min(4, Math.max(1, Math.floor(n) || 2));
        try { localStorage.setItem('neostream_dl_max_concurrent', String(this.maxConcurrent)); } catch { /* ignore */ }
        this.processQueue();
    }

    isNightOnly(): boolean {
        return this.nightOnly;
    }

    setNightOnly(on: boolean): void {
        this.nightOnly = on;
        try {
            if (on) localStorage.setItem('neostream_dl_night_only', 'on');
            else localStorage.removeItem('neostream_dl_night_only');
        } catch { /* ignore */ }
        this.processQueue();
    }

    // Pause download
    async pauseDownload(id: string): Promise<void> {
        const item = this.downloads.get(id);
        if (item && item.status === 'downloading') {
            // ⏸ Só vira "pausado" se o main pausou alguma coisa (D179). Com
            // "Download not found" o main não tinha o que parar — marcar ⏸
            // mesmo assim era mostrar pausado um download que seguia (ou já
            // tinha terminado) do outro lado.
            const resultado = await window.ipcRenderer.invoke('download:pause', { id }) as { success?: boolean } | undefined;
            if (!resultado?.success) return;
            item.status = 'paused';
            this.emit('paused', item);
            await this.saveDownload(item);
        }
    }

    // Resume download
    /** Smart downloads: baixar o próximo episódio quando um termina. */
    isSmartDownloads(): boolean {
        return localStorage.getItem('neostream_dl_smart') === '1';
    }

    setSmartDownloads(enabled: boolean): void {
        localStorage.setItem('neostream_dl_smart', enabled ? '1' : '0');
    }

    /**
     * 🧠 Ao concluir um EPISÓDIO, enfileira o seguinte da mesma série
     * (S+1E1 quando a temporada acaba). Oportunista: qualquer falha de
     * IPC/provedor simplesmente não enfileira nada.
     */
    private async maybeQueueNextEpisode(item: DownloadItem): Promise<void> {
        if (!this.isSmartDownloads()) return;
        if (item.type !== 'episode' || !item.seriesId || !item.season || !item.episode) return;
        try {
            const result = await window.ipcRenderer.invoke('series:get-info', { seriesId: item.seriesId }) as {
                success?: boolean;
                info?: { episodes?: Record<string, { id: number | string; episode_num: number | string; container_extension?: string }[]> };
            };
            const seasons = result?.info?.episodes ?? {};
            let nextSeason = item.season;
            let nextEpisode = item.episode + 1;
            let next = (seasons[String(nextSeason)] ?? []).find(ep => Number(ep.episode_num) === nextEpisode);
            if (!next) {
                nextSeason = item.season + 1;
                nextEpisode = 1;
                next = (seasons[String(nextSeason)] ?? []).find(ep => Number(ep.episode_num) === 1);
            }
            if (!next) return;
            const duplicate = Array.from(this.downloads.values()).some(existing =>
                existing.seriesId === item.seriesId
                && existing.season === nextSeason
                && existing.episode === nextEpisode
                && existing.status !== 'failed');
            if (duplicate) return;
            const urlResult = await window.ipcRenderer.invoke('streams:get-series-url', {
                streamId: next.id,
                container: next.container_extension
            }) as { success?: boolean; url?: string };
            if (!urlResult?.url) return;
            await this.addDownload(item.seriesName || item.name, 'episode', urlResult.url, item.cover, {
                seriesName: item.seriesName || item.name,
                seriesId: item.seriesId,
                season: nextSeason,
                episode: nextEpisode
            });
        } catch { /* oportunista — sem próximo episódio, sem drama */ }
    }

    async resumeDownload(id: string): Promise<void> {
        const item = this.downloads.get(id);
        if (item && (item.status === 'paused' || item.status === 'failed')) {
            item.status = 'pending';
            item.error = undefined;
            this.queue.push(id);
            await this.saveDownload(item);
            this.processQueue();
        }
    }

    /**
     * 🗑️ Para o download no main e manda apagar as sobras dele no disco
     * (os `.partN` do caminho paralelo). Vale para TODO item que não
     * terminou: pausado e que falhou também deixam partes, e `item.filePath`
     * só existe no sucesso — o `download:delete-file` nunca as alcançava.
     * O descritor é o que deixa o main achar as partes de um download que
     * ele já esqueceu (electron/downloadPaths.ts → caminhoDoDownload).
     */
    private async descartarNoMain(item: DownloadItem): Promise<void> {
        if (item.status === 'completed') return;
        try {
            await window.ipcRenderer.invoke('download:cancel', {
                id: item.id,
                name: item.name,
                type: item.type,
                seriesName: item.seriesName,
                season: item.season,
                episode: item.episode,
            });
        } catch (e) {
            console.warn('Failed to cancel download:', e);
        }
    }

    // Cancel download
    async cancelDownload(id: string): Promise<void> {
        const item = this.downloads.get(id);
        if (item) {
            // Sai do mapa ANTES do cancel: ele derruba o `download:start`, e o
            // catch do processQueue tem que ver o item como descartado.
            this.downloads.delete(id);
            this.queue = this.queue.filter(qId => qId !== id);
            await this.descartarNoMain(item);

            // Remove file if exists
            if (item.filePath) {
                await window.ipcRenderer.invoke('download:delete-file', { filePath: item.filePath });
            }

            await this.deleteDownloadFromDB(id);
            this.emit('cancelled', item);
        }
    }

    // Delete download (cancels if active, deletes file and removes from queue)
    async deleteDownload(id: string): Promise<void> {
        const item = this.downloads.get(id);
        if (item) {
            // Sai do mapa ANTES do cancel (ver cancelDownload).
            this.downloads.delete(id);
            // Qualquer status que não seja concluído (inclusive 'failed').
            await this.descartarNoMain(item);
            // Delete file if exists
            if (item.filePath) {
                await window.ipcRenderer.invoke('download:delete-file', { filePath: item.filePath });
            }
            await this.deleteDownloadFromDB(id);
            this.emit('deleted', item);
        }
    }

    // Delete entire series (all episodes + folder)
    async deleteSeries(seriesName: string): Promise<void> {
        // Find all episodes of this series
        const seriesEpisodes = Array.from(this.downloads.values()).filter(
            item => item.type === 'episode' && item.seriesName === seriesName
        );

        // Delete each episode
        for (const ep of seriesEpisodes) {
            await this.deleteDownload(ep.id);
        }

        // Delete the series folder
        try {
            await window.ipcRenderer.invoke('download:delete-folder', { folderName: seriesName });
        } catch (e) {
            console.warn('Failed to delete series folder:', e);
        }
    }

    // Get all downloads
    getDownloads(): DownloadItem[] {
        return Array.from(this.downloads.values()).sort((a, b) => b.createdAt - a.createdAt);
    }

    // Get downloads by status
    getDownloadsByStatus(status: DownloadItem['status']): DownloadItem[] {
        return this.getDownloads().filter(item => item.status === status);
    }

    // Get storage info
    async getStorageInfo(): Promise<StorageInfo> {
        try {
            const result = await window.ipcRenderer.invoke('download:get-storage-info') as StorageInfo;
            return result;
        } catch {
            return {
                used: 0,
                total: 100 * 1024 * 1024 * 1024, // 100GB default
                available: 100 * 1024 * 1024 * 1024,
                downloadsPath: ''
            };
        }
    }

    // Open downloads folder
    async openDownloadsFolder(): Promise<void> {
        await window.ipcRenderer.invoke('download:open-folder');
    }

    // Check if content is downloaded
    isDownloaded(name: string, type: string): boolean {
        return Array.from(this.downloads.values()).some(
            item => item.name === name && item.type === type && item.status === 'completed'
        );
    }

    // Check if episode is already in queue (downloading, pending, or completed)
    isEpisodeInQueue(seriesName: string, season: number, episode: number): boolean {
        return Array.from(this.downloads.values()).some(
            item => item.type === 'episode' &&
                item.seriesName === seriesName &&
                item.season === season &&
                item.episode === episode &&
                (item.status === 'pending' || item.status === 'downloading' || item.status === 'completed')
        );
    }

    // Check if any episode from a season is in queue
    isSeasonInQueue(seriesName: string, season: number): boolean {
        return Array.from(this.downloads.values()).some(
            item => item.type === 'episode' &&
                item.seriesName === seriesName &&
                item.season === season &&
                (item.status === 'pending' || item.status === 'downloading' || item.status === 'completed' || item.status === 'paused')
        );
    }

    // Check if movie is already in queue
    isMovieInQueue(movieName: string): boolean {
        return Array.from(this.downloads.values()).some(
            item => item.type === 'movie' &&
                item.name === movieName &&
                (item.status === 'pending' || item.status === 'downloading' || item.status === 'completed' || item.status === 'paused')
        );
    }

    // Count episodes in queue for a season
    getSeasonDownloadCount(seriesName: string, season: number): number {
        return Array.from(this.downloads.values()).filter(
            item => item.type === 'episode' &&
                item.seriesName === seriesName &&
                item.season === season
        ).length;
    }

    // Get download by content
    getDownloadByContent(name: string, type: string): DownloadItem | undefined {
        return Array.from(this.downloads.values()).find(
            item => item.name === name && item.type === type
        );
    }

    // Get offline file path for playback (returns file:// URL or null)
    getOfflineFilePath(name: string, type: string): string | null {
        const item = Array.from(this.downloads.values()).find(
            item => item.name === name && item.type === type && item.status === 'completed' && item.filePath
        );
        if (item?.filePath) {
            // Caminho nativo -> file:// (Windows e POSIX; o mpv confere a forma).
            return urlDeArquivoLocal(item.filePath);
        }
        return null;
    }

    // Get offline file path for series episode
    getOfflineEpisodePath(seriesName: string, season: number, episode: number): string | null {
        const item = Array.from(this.downloads.values()).find(
            item =>
                item.type === 'episode' &&
                item.seriesName === seriesName &&
                item.season === season &&
                item.episode === episode &&
                item.status === 'completed' &&
                item.filePath
        );
        if (item?.filePath) {
            return urlDeArquivoLocal(item.filePath);
        }
        return null;
    }

    // Format bytes to human readable
    formatBytes(bytes: number): string {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }

    // Get downloads grouped by series for UI display
    getDownloadsGrouped(): {
        movies: DownloadItem[];
        series: {
            seriesName: string;
            seriesId?: string;
            cover: string;
            localCover?: string;
            plot?: string;
            rating?: string;
            year?: string;
            genres?: string[];
            seasons: {
                season: number;
                episodes: DownloadItem[]
            }[]
        }[]
    } {
        const movies = Array.from(this.downloads.values())
            .filter(item => item.type === 'movie')
            .sort((a, b) => b.createdAt - a.createdAt);

        const episodeItems = Array.from(this.downloads.values())
            .filter(item => item.type === 'episode' && item.seriesName);

        // Group episodes by series
        const seriesMap = new Map<string, {
            seriesName: string;
            seriesId?: string;
            cover: string;
            localCover?: string;
            plot?: string;
            rating?: string;
            year?: string;
            genres?: string[];
            seasonsMap: Map<number, DownloadItem[]>
        }>();

        episodeItems.forEach(ep => {
            const key = ep.seriesName!;
            if (!seriesMap.has(key)) {
                seriesMap.set(key, {
                    seriesName: ep.seriesName!,
                    seriesId: ep.seriesId,
                    cover: ep.cover,
                    localCover: ep.localCover,
                    plot: ep.plot,
                    rating: ep.rating,
                    year: ep.year,
                    genres: ep.genres,
                    seasonsMap: new Map()
                });
            }
            const seriesData = seriesMap.get(key)!;
            if (!seriesData.seasonsMap.has(ep.season!)) {
                seriesData.seasonsMap.set(ep.season!, []);
            }
            seriesData.seasonsMap.get(ep.season!)!.push(ep);
        });

        // Convert to array structure
        const series = Array.from(seriesMap.values()).map(s => ({
            seriesName: s.seriesName,
            seriesId: s.seriesId,
            cover: s.cover,
            localCover: s.localCover,
            plot: s.plot,
            rating: s.rating,
            year: s.year,
            genres: s.genres,
            seasons: Array.from(s.seasonsMap.entries())
                .sort((a, b) => a[0] - b[0])
                .map(([season, episodes]) => ({
                    season,
                    episodes: episodes.sort((a, b) => (a.episode || 0) - (b.episode || 0))
                }))
        }));

        return { movies, series };
    }
}

export const downloadService = new DownloadService();
