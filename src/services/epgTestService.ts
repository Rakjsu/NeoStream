// EPG Test Service - Background test execution
// This service manages the EPG test in the background, persisting across navigation

import { epgService } from './epgService';
import { languageService } from './languageService';

export interface EpgTestResult {
    working: { channel: string; source: string; epgId: string; programCount: number; country?: 'BR' | 'ARG' | 'US' | 'PT' }[];
    notWorking: { channel: string; source: string; epgId: string; reason: string; country?: 'BR' | 'ARG' | 'US' | 'PT' }[];
    summary: { total: number; working: number; notWorking: number };
    timestamp?: number;
    isPartial?: boolean;
    scannedChannels?: string[];
    lastScannedIndex?: number;
}

export interface EpgTestProgress {
    current: number;
    total: number;
    currentChannel: string;
}

/** O que o `streams:get-live` entrega e o teste precisa: o nome, o id do
 *  stream e o tvg-id. Sem os dois ultimos o EPG do provedor so tem o nome
 *  para achar o canal (epgService.fetchFromProvider, #D036). */
type TestChannel = { name: string; stream_id: number; epg_channel_id?: string };

/** Canais testados ao mesmo tempo (baixo: o provedor limita conexoes simultaneas). */
const EPG_TEST_PARALELO = 3;

type TestMode = 'full' | 'continue' | 'retryFailed';
type TestStatus = 'idle' | 'running' | 'paused' | 'completed';

// Listeners for state updates
type StateListener = () => void;

class EpgTestService {
    private static instance: EpgTestService;

    /** A cached test result older than this is considered stale and dropped. */
    private static readonly MAX_RESULT_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

    // State
    private _status: TestStatus = 'idle';
    private _progress: EpgTestProgress = { current: 0, total: 0, currentChannel: '' };
    private _results: EpgTestResult | null = null;
    private _lastTestDate: string | null = null;
    private _isPaused: boolean = false;

    // Listeners for React components to subscribe to updates
    private listeners: Set<StateListener> = new Set();

    private constructor() {
        // Load cached results on initialization
        this.loadFromCache();
    }

    static getInstance(): EpgTestService {
        if (!EpgTestService.instance) {
            EpgTestService.instance = new EpgTestService();
        }
        return EpgTestService.instance;
    }

    // Subscribe to state changes
    subscribe(listener: StateListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private notifyListeners() {
        this.listeners.forEach(listener => listener());
    }

    // Getters for state
    get status(): TestStatus { return this._status; }
    get progress(): EpgTestProgress { return this._progress; }
    get results(): EpgTestResult | null { return this._results; }
    get lastTestDate(): string | null { return this._lastTestDate; }
    get isRunning(): boolean { return this._status === 'running'; }

    // Load results from localStorage
    private loadFromCache() {
        try {
            const cached = localStorage.getItem('epg_test_results');
            if (cached) {
                const parsed = JSON.parse(cached);
                this._results = parsed;
                if (parsed.timestamp) {
                    this._lastTestDate = new Date(parsed.timestamp).toLocaleString(languageService.getLocale());
                }
            }
        } catch (e) {
            console.error('[EPG Test] Failed to load cache:', e);
        }
    }

    // Clear cache
    clearCache() {
        localStorage.removeItem('epg_test_results');
        this._results = null;
        this._lastTestDate = null;
        this._status = 'idle';
        this.notifyListeners();
    }

    /**
     * Drop the cached EPG test result once it goes stale (>7 days old).
     *
     * `epg_test_results` is a single snapshot — one object holding the
     * working/notWorking arrays of the most recent run — not an accumulating
     * log, so it is naturally bounded by the channel count and overwritten each
     * run. The only unbounded-in-time concern is a result that lingers forever
     * after the user stops running tests; channels listed there can also go
     * stale. We treat a result older than MAX_RESULT_AGE_MS as expired and
     * clear it (same effect as clearCache), leaving fresh results untouched.
     *
     * A running/paused test is never pruned. Results without a timestamp
     * (legacy) are left alone. Returns true if a stale result was removed.
     */
    pruneOldResults(now: number = Date.now()): boolean {
        // Don't disturb an in-flight or resumable run.
        if (this._status === 'running' || this._status === 'paused') return false;

        let cached: EpgTestResult | null = this._results;
        if (!cached) {
            try {
                const raw = localStorage.getItem('epg_test_results');
                cached = raw ? (JSON.parse(raw) as EpgTestResult) : null;
            } catch {
                cached = null;
            }
        }
        if (!cached || typeof cached.timestamp !== 'number') return false;

        if (now - cached.timestamp > EpgTestService.MAX_RESULT_AGE_MS) {
            localStorage.removeItem('epg_test_results');
            this._results = null;
            this._lastTestDate = null;
            this._status = 'idle';
            this.notifyListeners();
            return true;
        }
        return false;
    }

    // Pause the test
    pause() {
        if (this._status === 'running') {
            this._isPaused = true;
            // Status will be updated when the loop detects the pause
        }
    }

    // Detect country from channel name
    private detectCountry(channelName: string, ptId: string | null, arId: string | null, usaId: string | null): 'BR' | 'ARG' | 'US' | 'PT' {
        const channelNameUpper = channelName.toUpperCase();
        if (channelNameUpper.startsWith('USA:') || channelNameUpper.includes(' USA') || usaId) {
            return 'US';
        } else if (channelNameUpper.startsWith('ARG |') || channelNameUpper.startsWith('AR:') || arId) {
            return 'ARG';
        } else if (channelNameUpper.startsWith('PT:') || channelNameUpper.startsWith('PT |') || ptId) {
            return 'PT';
        }
        return 'BR';
    }

    // Start test
    async startTest(mode: TestMode = 'full') {
        if (this._status === 'running') {
            return;
        }

        this._status = 'running';
        this._isPaused = false;
        this._progress = { current: 0, total: 0, currentChannel: 'Carregando canais...' };
        this.notifyListeners();

        try {
            const ipcRenderer = window.ipcRenderer;
            const result = await ipcRenderer.invoke('streams:get-live');

            if (!result.success || !result.data || result.data.length === 0) {
                console.error('[EPG Test] Failed to fetch live channels');
                this._status = 'idle';
                this.notifyListeners();
                return;
            }

            const allChannels = result.data as TestChannel[];
            const total = allChannels.length;

            // Initialize based on mode
            let working: EpgTestResult['working'] = [];
            let notWorking: EpgTestResult['notWorking'] = [];
            let scannedChannels: string[] = [];
            let channelsToTest: TestChannel[] = [];
            let startIndex = 0;

            if (mode === 'full') {
                if (this._results) {
                    working = [...this._results.working];
                    notWorking = [...this._results.notWorking];
                    scannedChannels = [];
                }
                channelsToTest = allChannels;
            } else if (mode === 'continue') {
                if (this._results) {
                    working = [...this._results.working];
                    notWorking = [...this._results.notWorking];
                    scannedChannels = this._results.scannedChannels || [];
                    startIndex = this._results.lastScannedIndex || 0;
                }
                channelsToTest = allChannels;
            } else if (mode === 'retryFailed') {
                if (this._results && this._results.notWorking.length > 0) {
                    working = [...this._results.working];
                    const failedChannelNames = new Set(this._results.notWorking.map(c => c.channel.toLowerCase()));
                    channelsToTest = allChannels.filter(c => failedChannelNames.has(c.name.toLowerCase()));
                    // Os que falharam saem da lista de ja escaneados: senao o laco os pula,
                    // o notWorking (zerado abaixo) perde todos e a nova tentativa nao testa nada.
                    const retestar = new Set(channelsToTest.map(c => c.name));
                    scannedChannels = (this._results.scannedChannels || []).filter(n => !retestar.has(n));
                    notWorking = []; // Clear only if we have channels to test
                } else {
                    this._status = 'idle';
                    this.notifyListeners();
                    return;
                }
            }

            // Estruturas de busca O(1): antes, scannedChannels.includes, working.filter,
            // notWorking.filter e allChannels.findIndex rodavam POR CANAL (quadratico
            // em listas de milhares de canais). Map guarda a ordem de insercao e
            // delete+set manda o canal repetido para o fim, como o filter+push fazia.
            const workingMap = new Map(working.map(w => [w.channel, w]));
            const notWorkingMap = new Map(notWorking.map(n => [n.channel, n]));
            const scannedSet = new Set(scannedChannels);
            const primeiroIndice = new Map<string, number>();
            allChannels.forEach((c, idx) => { if (!primeiroIndice.has(c.name)) primeiroIndice.set(c.name, idx); });

            const montarResultado = (isPartial: boolean, lastScannedIndex: number): EpgTestResult => ({
                working: Array.from(workingMap.values()),
                notWorking: Array.from(notWorkingMap.values()),
                summary: { total, working: workingMap.size, notWorking: notWorkingMap.size },
                timestamp: Date.now(),
                isPartial,
                scannedChannels,
                lastScannedIndex
            });

            // Testa um canal sem tocar no estado compartilhado: devolve o veredito
            // e quem aplica e o laco, na ordem da lista.
            const testarCanal = async (channel: TestChannel) => {
                // Detect source and EPG ID
                const ptId = epgService.getOpenEpgPortugalId(channel.name);
                const arId = epgService.getOpenEpgArgentinaId(channel.name);
                const usaId = epgService.getOpenEpgUSAId(channel.name);

                let source: string;
                let epgId: string;
                const country = this.detectCountry(channel.name, ptId, arId, usaId);

                if (ptId) {
                    source = 'Open-EPG Portugal';
                    epgId = ptId;
                } else if (arId) {
                    source = 'Open-EPG Argentina';
                    epgId = arId;
                } else if (usaId) {
                    source = 'Open-EPG USA';
                    epgId = usaId;
                } else {
                    source = 'mi.tv / meuguia.tv';
                    epgId = epgService.getMiTVSlug(channel.name);
                }

                try {
                    const programs = await epgService.fetchChannelEPG(channel.epg_channel_id || '', channel.name, channel.stream_id);
                    if (programs.length > 0) {
                        return { ok: true as const, item: { channel: channel.name, source, epgId, programCount: programs.length, country } };
                    }
                    return {
                        ok: false as const,
                        item: {
                            channel: channel.name,
                            source,
                            epgId,
                            // Modulo do renderer: le o idioma direto do singleton
                            // (D131). Antes dependia de uma tela injetar o `t`
                            // via setTranslateFunction; sem ela, caia num mapa
                            // proprio cravado em portugues.
                            reason: languageService.t('epg', 'noEpgData'),
                            country
                        }
                    };
                } catch (error) {
                    return {
                        ok: false as const,
                        item: { channel: channel.name, source, epgId, reason: `Erro: ${(error as Error).message}`, country }
                    };
                }
            };

            // Test each channel, EPG_TEST_PARALELO por vez (baixo de proposito: o
            // provedor limita conexoes simultaneas). A pausa e checada entre lotes.
            for (let i = startIndex; i < channelsToTest.length; i += EPG_TEST_PARALELO) {
                // Check if paused
                if (this._isPaused) {
                    const partialResults = montarResultado(
                        true,
                        mode === 'continue' ? i : (primeiroIndice.get(channelsToTest[i].name) ?? -1)
                    );
                    this._results = partialResults;
                    this._lastTestDate = new Date().toLocaleString(languageService.getLocale());
                    this._status = 'paused';
                    localStorage.setItem('epg_test_results', JSON.stringify(partialResults));
                    this.notifyListeners();
                    return;
                }

                const lote = channelsToTest.slice(i, i + EPG_TEST_PARALELO);
                const ultimo = lote[lote.length - 1];
                this._progress = { current: i + lote.length, total: channelsToTest.length, currentChannel: ultimo.name };
                this.notifyListeners();

                // Skip if already scanned (for continue mode)
                const pendentes = lote.filter(c => !scannedSet.has(c.name));
                const veredito = await Promise.all(pendentes.map(testarCanal));

                for (const v of veredito) {
                    // Remove if exists (for full rescan)
                    workingMap.delete(v.item.channel);
                    notWorkingMap.delete(v.item.channel);
                    if (v.ok) workingMap.set(v.item.channel, v.item);
                    else notWorkingMap.set(v.item.channel, v.item);
                    scannedChannels.push(v.item.channel);
                    scannedSet.add(v.item.channel);
                }

                // Update results after each lote (so pulados nao mexem no resultado)
                if (pendentes.length > 0) {
                    const currentResults = montarResultado(
                        true,
                        mode === 'continue' ? i + lote.length : (primeiroIndice.get(ultimo.name) ?? -1) + 1
                    );
                    this._results = currentResults;
                    this.notifyListeners();

                    // Save to localStorage every 50 channels
                    if (Math.floor((i + lote.length) / 50) > Math.floor(i / 50)) {
                        localStorage.setItem('epg_test_results', JSON.stringify(currentResults));
                    }
                }
            }

            // Completed
            const finalResults = montarResultado(false, allChannels.length);

            this._results = finalResults;
            this._lastTestDate = new Date().toLocaleString(languageService.getLocale());
            this._status = 'completed';
            localStorage.setItem('epg_test_results', JSON.stringify(finalResults));
            this.notifyListeners();

        } catch (error) {
            console.error('[EPG Test] Error:', error);
            this._status = 'idle';
            this.notifyListeners();
        }
    }
}

// Export singleton instance
const epgTestService = EpgTestService.getInstance();
export default epgTestService;
