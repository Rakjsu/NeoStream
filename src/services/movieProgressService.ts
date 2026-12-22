import { profileService } from './profileService';
import { playlistScopedKey, hasKnownPlaylistId } from './activePlaylistService';
import { syncTraktMovieWatched } from './traktService';
import { readJson } from './storageJsonCache';
import { syncTombstones, movieProgressTombstoneKey } from './syncTombstones';

export interface MovieProgress {
    movieId: string;
    movieName: string;
    profileId: string;
    currentTime: number;
    duration: number;
    progress: number; // Percentage 0-100
    watchedAt: number;
    /** 🎬 Já foi enviado como visto pro Trakt (dispara uma vez, a 85%). */
    traktSynced?: boolean;
    completed: boolean;
}

class MovieProgressService {
    /** Filmes com sync do Trakt em andamento (evita disparo duplo entre amostras). */
    private traktInFlight = new Set<string>();

    // Per-profile key, mirroring watchProgressService (series). Previously a
    // single global key `movie_watch_progress` held every profile's data and
    // filtered at query time — that leaked progress across profiles. The
    // legacy key is split into per-profile keys by migrateLegacyGlobalProgress().
    private STORAGE_KEY_PREFIX = 'movie_watch_progress';
    private LEGACY_GLOBAL_KEY = 'movie_watch_progress';

    private getStorageKey(): string {
        const activeProfile = profileService.getActiveProfile();
        if (!activeProfile) return this.STORAGE_KEY_PREFIX; // fallback (no active profile)
        this.migratePerProfileToPlaylist(activeProfile.id);
        return playlistScopedKey(this.STORAGE_KEY_PREFIX, activeProfile.id);
    }

    /**
     * One-time, idempotent migration: copy the per-profile-only key
     * `movie_watch_progress_${profileId}` into the per-(profile,playlist) key
     * for the CURRENT active playlist, then remove the old key. Skipped while
     * the active playlist id is unknown ('default' race) — re-runs next access.
     */
    private migratePerProfileToPlaylist(profileId: string): void {
        if (!hasKnownPlaylistId()) return;

        const oldKey = `${this.STORAGE_KEY_PREFIX}_${profileId}`;
        const old = localStorage.getItem(oldKey);
        if (old === null) return;

        const newKey = playlistScopedKey(this.STORAGE_KEY_PREFIX, profileId);
        if (localStorage.getItem(newKey) === null) {
            localStorage.setItem(newKey, old);
        }
        localStorage.removeItem(oldKey);
    }

    // Get all movie progress for the active profile
    private getProgress(): MovieProgress[] {
        return readJson<MovieProgress[]>(this.getStorageKey(), []);
    }

    /**
     * Índice movieId → progresso, memoizado pela IDENTIDADE do array parseado
     * (que só muda quando o texto no localStorage muda). Os cards da grade
     * consultavam `getMoviePositionById` um a um, o que era uma varredura
     * linear do histórico inteiro por card.
     */
    private indexCache = new WeakMap<MovieProgress[], Map<string, MovieProgress>>();
    private readonly indiceVazio: ReadonlyMap<string, MovieProgress> = new Map();
    getProgressIndex(): ReadonlyMap<string, MovieProgress> {
        // Sem perfil ativo a chave cai no prefixo legado — mesma guarda que
        // getMoviePositionById sempre teve.
        if (!profileService.getActiveProfile()) return this.indiceVazio;
        const progress = this.getProgress();
        // Sem histórico salvo o readJson devolve um [] novo a cada chamada: sem
        // um índice vazio FIXO, a identidade mudava a cada render e refazia os
        // memos que dependem dele (a grade de Filmes com 40 mil itens).
        if (progress.length === 0) return this.indiceVazio;
        const cached = this.indexCache.get(progress);
        if (cached) return cached;
        const index = new Map<string, MovieProgress>();
        // Primeiro vence, pra casar com o `.find()` que existia antes.
        for (const entry of progress) if (!index.has(entry.movieId)) index.set(entry.movieId, entry);
        this.indexCache.set(progress, index);
        return index;
    }

    // Save movie progress for the active profile
    // Disco cheio (QuotaExceeded) nao pode estourar no player nem deixar o resto do fluxo pela metade.
    private saveProgress(progress: MovieProgress[]): boolean {
        try {
            localStorage.setItem(this.getStorageKey(), JSON.stringify(progress));
            return true;
        } catch (error) {
            console.warn('[movieProgress] falha ao gravar o progresso:', error);
            return false;
        }
    }

    /** Todas as entradas do perfil/playlist ativos (pro backfill do Trakt). */
    getAllEntries(): MovieProgress[] {
        return this.getProgress();
    }

    /** Pull do Trakt: marca visto SEM disparar novo sync (traktSynced=true). */
    markWatchedFromTrakt(movieId: string, movieName: string): void {
        const activeProfile = profileService.getActiveProfile();
        if (!activeProfile) return;
        const progress = this.getProgress();
        if (progress.some(p => p.movieId === movieId)) return;
        progress.push({
            movieId,
            movieName,
            profileId: activeProfile.id,
            currentTime: 0,
            duration: 0,
            progress: 96,
            watchedAt: Date.now(),
            traktSynced: true,
            completed: true
        });
        this.saveProgress(progress);
    }

    /** Marca traktSynced sem mexer no progresso (backfill do histórico). */
    markTraktSynced(movieId: string): void {
        const progress = this.getProgress();
        const entry = progress.find(p => p.movieId === movieId);
        if (!entry || entry.traktSynced) return;
        entry.traktSynced = true;
        this.saveProgress(progress);
    }

    /**
     * Save/update movie watch progress.
     * `watchedAt` explícito = amostra vinda do CELULAR: guardamos o carimbo de
     * ORIGEM em vez do relógio daqui. Carimbar Date.now() jogava fora o
     * updatedAt do push e, com o PC adiantado, toda amostra seguinte falhava o
     * LWW — o "continuar assistindo" do PC congelava na primeira.
     */
    saveMovieTime(
        movieId: string,
        movieName: string,
        currentTime: number,
        duration: number,
        watchedAt: number = Date.now()
    ): void {
        // Mesma guarda do irmão de séries (watchProgressService.saveVideoTime):
        // sem duração válida o percentual é lixo. Com `duration` 0 e
        // `currentTime` > 0 ele vira Infinity, e Infinity >= 95/85 grava o filme
        // como VISTO e ainda dispara o "visto" no Trakt, que não tem desfazer.
        // Nenhuma tela manda 0 hoje, mas TODAS deixam passar Infinity (testam
        // `duration > 0`): era assim que uma transmissão ao vivo — que cai no
        // ramo de FILME do AsyncVideoPlayer — criava entrada de filme com
        // `duration: Infinity` e `progress: 0` no histórico.
        if (!Number.isFinite(duration) || duration <= 0) return;

        const activeProfile = profileService.getActiveProfile();
        if (!activeProfile) return;

        const progress = this.getProgress();
        const progressPercent = (currentTime / duration) * 100;
        const completed = progressPercent >= 95;

        // 🎬 Trakt: a PRIMEIRA vez que o filme cruza 85% vira "visto" lá — 85 e
        // não 95 porque créditos longos não podem impedir o sync. Quando o Trakt
        // confirma, um evento avisa o player pra mostrar o feedback visível.
        const previousEntry = progress.find(p => p.movieId === movieId && p.profileId === activeProfile.id);
        // So grava traktSynced=true DEPOIS que o Trakt confirma: se a chamada
        // falhar (sem rede/sem login), a proxima amostra >= 85% tenta de novo.
        const shouldSyncTrakt = progressPercent >= 85 && !previousEntry?.traktSynced
            && !this.traktInFlight.has(movieId);
        if (shouldSyncTrakt) {
            this.traktInFlight.add(movieId);
            void syncTraktMovieWatched(movieName).then(synced => {
                this.traktInFlight.delete(movieId);
                if (!synced) return;
                this.markTraktSynced(movieId);
                try {
                    window.dispatchEvent(new CustomEvent('trakt:synced', { detail: { title: movieName } }));
                } catch { /* ambiente de teste sem CustomEvent */ }
            });
        }

        const existing = progress.findIndex((p) => p.movieId === movieId);

        const entry: MovieProgress = {
            movieId,
            movieName,
            profileId: activeProfile.id,
            currentTime,
            duration,
            progress: progressPercent,
            watchedAt,
            completed,
            traktSynced: previousEntry?.traktSynced,
        };

        if (existing >= 0) {
            progress[existing] = entry;
        } else {
            progress.push(entry);
        }

        this.saveProgress(progress);

        // 🔄 Item 11: avisa o WebRemoteBridge pra espelhar a posição no celular.
        try {
            window.dispatchEvent(new CustomEvent('progress:sample', {
                detail: { kind: 'movie', movieId, title: movieName, positionSec: currentTime, durationSec: duration, updatedAt: entry.watchedAt },
            }));
        } catch { /* ambiente de teste sem CustomEvent */ }
    }

    // Get specific movie progress (active profile)
    getMoviePositionById(movieId: string): MovieProgress | null {
        if (!profileService.getActiveProfile()) return null;
        return this.getProgressIndex().get(movieId) || null;
    }

    // Get movies in progress (1-94%)
    getMoviesInProgress(): string[] {
        if (!profileService.getActiveProfile()) return [];
        return this.getProgress()
            .filter((p) => p.progress > 0 && p.progress < 95)
            .map((p) => p.movieId);
    }

    // Get watched/completed movies (95%+)
    getWatchedMovies(): string[] {
        if (!profileService.getActiveProfile()) return [];
        return this.getProgress()
            .filter((p) => p.progress >= 95 || p.completed)
            .map((p) => p.movieId);
    }

    // Read-only watch history for the active profile (every movie with progress)
    getHistory(): MovieProgress[] {
        if (!profileService.getActiveProfile()) return [];
        return this.getProgress();
    }

    // Clear a single movie's progress (active profile)
    clearMovieProgress(movieId: string): void {
        const progress = this.getProgress();
        const filtered = progress.filter((p) => p.movieId !== movieId);
        // 🪦 Ledger de remoções: o merge do sync entre máquinas é newest-wins por
        // item, então sem o carimbo a cópia da outra máquina devolve o filme pra
        // "Continuar assistindo" no ciclo seguinte. Reassistir depois vence o
        // carimbo (watchedAt novo), igual aos favoritos. Só carimba se algo saiu
        // mesmo — senão um clique à toa plantaria uma remoção capaz de apagar
        // dado fresco do outro PC.
        if (filtered.length !== progress.length) {
            syncTombstones.record(this.getStorageKey(), movieProgressTombstoneKey(movieId));
        }
        this.saveProgress(filtered);
    }

    // Clear all movie progress for the active profile
    clearAllProgress(): void {
        const key = this.getStorageKey();
        syncTombstones.recordMany(
            key,
            this.getProgress()
                .filter((p) => p && typeof p.movieId === 'string')
                .map((p) => movieProgressTombstoneKey(p.movieId)),
        );
        localStorage.removeItem(key);
    }

    /**
     * One-time migration: split the legacy global `movie_watch_progress` array
     * (entries tagged with profileId) into per-profile keys
     * `movie_watch_progress_${profileId}`, then drop the legacy key. Idempotent
     * and safe to call on every boot (no-op once the legacy key is gone).
     */
    migrateLegacyGlobalProgress(): void {
        const legacy = localStorage.getItem(this.LEGACY_GLOBAL_KEY);
        if (!legacy) return;

        let entries: MovieProgress[];
        try {
            entries = JSON.parse(legacy);
        } catch {
            localStorage.removeItem(this.LEGACY_GLOBAL_KEY);
            return;
        }
        if (!Array.isArray(entries)) {
            localStorage.removeItem(this.LEGACY_GLOBAL_KEY);
            return;
        }

        // Group by profileId and merge into each profile's per-profile key.
        const byProfile = new Map<string, MovieProgress[]>();
        for (const entry of entries) {
            if (!entry || typeof entry.profileId !== 'string') continue;
            const list = byProfile.get(entry.profileId) ?? [];
            list.push(entry);
            byProfile.set(entry.profileId, list);
        }

        for (const [profileId, list] of byProfile) {
            const key = `${this.STORAGE_KEY_PREFIX}_${profileId}`;
            const existing: MovieProgress[] = (() => {
                const stored = localStorage.getItem(key);
                if (!stored) return [];
                try { return JSON.parse(stored); } catch { return []; }
            })();
            // Merge: keep the most-recent entry per movieId.
            const merged = new Map<string, MovieProgress>();
            for (const e of [...existing, ...list]) {
                const prev = merged.get(e.movieId);
                if (!prev || e.watchedAt > prev.watchedAt) merged.set(e.movieId, e);
            }
            localStorage.setItem(key, JSON.stringify([...merged.values()]));
        }

        localStorage.removeItem(this.LEGACY_GLOBAL_KEY);
    }
}

export const movieProgressService = new MovieProgressService();
