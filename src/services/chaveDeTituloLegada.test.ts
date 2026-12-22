import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { indexedDBCache } from './indexedDBCache';
import { contentKeysOf, criarFiltroDeItens, legacyContentKey, normalizeContentName } from './contentGate';

/**
 * N135/N148 — a chave de titulo passou a manter as letras de qualquer alfabeto
 * e a tirar so a marca do acento. O que foi gravado com a chave antiga
 * (ocultos e classificacoes) tem de continuar valendo.
 */

/** Grava direto na store, do jeito que a versao antiga gravava. */
async function gravarAntigo(store: string, valor: Record<string, unknown>): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        const abrir = indexedDB.open('iptv_kids_filter', 1);
        abrir.onerror = () => reject(abrir.error);
        abrir.onsuccess = () => {
            const db = abrir.result;
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).put(valor);
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
        };
    });
}

describe('chave antiga de titulo continua valendo (N135)', () => {
    beforeEach(async () => {
        await indexedDBCache.clearAll();
        await indexedDBCache.clearHiddenItems();
    });

    it('a chave antiga de "Café" era "caf" e a nova e "cafe"', () => {
        expect(legacyContentKey('Café')).toBe('caf');
        expect(normalizeContentName('Café')).toBe('cafe');
        expect(contentKeysOf('Café')).toEqual(['cafe', 'caf']);
        // titulo sem letra latina: a antiga era vazia e nao entra na busca
        expect(contentKeysOf('千と千尋')).toEqual([normalizeContentName('千と千尋')]);
    });

    it('titulo oculto com a chave antiga continua oculto', async () => {
        await gravarAntigo('hidden_items', { id: 'movie_caf', type: 'movie', name: 'caf', hiddenAt: 1 });

        expect(await indexedDBCache.isItemHidden('movie', 'Café')).toBe(true);
        expect(await indexedDBCache.getHiddenItems('movie')).toEqual(['caf']);

        const filtro = criarFiltroDeItens({
            blockedCategoryIds: new Set(),
            hiddenNames: new Set(['caf']),
            cachedRatings: new Map(),
            isRatingBlocked: () => false,
            state: { isKidsProfile: true, parentalEnabled: false, blockAdultCategories: false, sessionUnlocked: false },
        });
        expect(filtro('Café', [])).toBe(false);
        expect(filtro('Outro filme', [])).toBe(true);
    });

    it('classificacao em cache com a chave antiga ainda bloqueia pelo parental', () => {
        const filtro = criarFiltroDeItens({
            blockedCategoryIds: new Set(),
            hiddenNames: new Set(),
            cachedRatings: new Map([['caf', '18']]),
            isRatingBlocked: rating => rating === '18',
            state: { isKidsProfile: false, parentalEnabled: true, blockAdultCategories: false, sessionUnlocked: false },
        });
        expect(filtro('Café', [])).toBe(false);
    });

    it('getCachedMovie acha o registro antigo', async () => {
        await gravarAntigo('movies_cache', { name: 'caf', certification: '16', genres: [], cachedAt: Date.now() });
        expect((await indexedDBCache.getCachedMovie('Café'))?.certification).toBe('16');
    });

    it('titulos sem letra latina diferentes nao se misturam', async () => {
        await indexedDBCache.hideItem('movie', '千と千尋の神隠し');
        expect(await indexedDBCache.isItemHidden('movie', '千と千尋の神隠し')).toBe(true);
        expect(await indexedDBCache.isItemHidden('movie', '君の名は。')).toBe(false);
    });

    it('"Ação" e "Aço" nao dividem mais a mesma chave', async () => {
        await indexedDBCache.hideItem('movie', 'Ação');
        expect(await indexedDBCache.isItemHidden('movie', 'Aço')).toBe(false);
    });

    it('chave vazia nao grava cache nem oculto', async () => {
        await indexedDBCache.hideItem('movie', '!!!');
        await indexedDBCache.setCacheMovie('...', '18', []);
        expect(await indexedDBCache.getHiddenItems('movie')).toEqual([]);
        expect((await indexedDBCache.getAllCachedMovies()).size).toBe(0);
    });

    it('liberar um titulo gravado com a chave antiga o libera de verdade', async () => {
        await gravarAntigo('hidden_items', { id: 'movie_caf', type: 'movie', name: 'caf', hiddenAt: 1 });
        await indexedDBCache.liberarItem('movie', 'Café');
        expect(await indexedDBCache.isItemHidden('movie', 'Café')).toBe(false);
        expect(await indexedDBCache.getHiddenItems('movie')).toEqual([]);
    });

    it('desfazer o oculto (unhideItem) apaga tambem o registro da chave antiga', async () => {
        await gravarAntigo('hidden_items', { id: 'movie_caf', type: 'movie', name: 'caf', hiddenAt: 1 });
        await indexedDBCache.unhideItem('movie', 'Café');
        expect(await indexedDBCache.isItemHidden('movie', 'Café')).toBe(false);
    });

    it('liberacao gravada na chave antiga vale (isItemLiberado) e revogar volta a esconder', async () => {
        await gravarAntigo('hidden_items', { id: 'movie_caf', type: 'movie', name: 'caf', hiddenAt: 1, liberadoEm: 5 });
        expect(await indexedDBCache.isItemLiberado('movie', 'Café')).toBe(true);
        expect(await indexedDBCache.isItemHidden('movie', 'Café')).toBe(false);

        await indexedDBCache.revogarLiberacao('movie', 'Café');
        expect(await indexedDBCache.isItemLiberado('movie', 'Café')).toBe(false);
        expect(await indexedDBCache.isItemHidden('movie', 'Café')).toBe(true);
    });

    it('liberado antes da atualizacao: a reclassificacao com a chave nova nao volta a bloquear', async () => {
        await gravarAntigo('hidden_items', { id: 'movie_caf', type: 'movie', name: 'caf', titulo: 'Café', hiddenAt: 1, liberadoEm: 5 });
        await indexedDBCache.setCacheMovie('Café', '18', []);
        await indexedDBCache.setCacheMovie('Outro', '18', []);

        const notas = await indexedDBCache.getAllCachedMovies({ ignorarLiberados: true });
        expect([...notas.keys()]).toEqual(['outro']);

        // O caminho de fundo tenta esconder de novo: a decisao do responsavel vale.
        await indexedDBCache.hideItem('movie', 'Café');
        expect(await indexedDBCache.isItemHidden('movie', 'Café')).toBe(false);
        expect(await indexedDBCache.getHiddenItems('movie')).toEqual([]);
    });

    it('liberado depois da atualizacao: a classificacao antiga que sobrou no cache tambem sai', async () => {
        await gravarAntigo('movies_cache', { name: 'caf', certification: '18', genres: [], cachedAt: Date.now() });
        await indexedDBCache.liberarItem('movie', 'Café');

        expect((await indexedDBCache.getAllCachedMovies({ ignorarLiberados: true })).size).toBe(0);
        // Sem o recorte (perfil adulto com parental), a classificacao continua la.
        expect((await indexedDBCache.getAllCachedMovies()).get('caf')).toBe('18');
    });

    it('liberar "Café" nao abre "Caf", outro titulo cuja chave nova e igual a antiga do liberado', async () => {
        await indexedDBCache.setCacheMovie('Caf', '18', []);
        await indexedDBCache.setCacheMovie('Café', '18', []);
        await indexedDBCache.liberarItem('movie', 'Café');
        expect([...(await indexedDBCache.getAllCachedMovies({ ignorarLiberados: true })).keys()]).toEqual(['caf']);

        // Mesmo caso com a liberacao vinda da v4.52, na chave antiga.
        await indexedDBCache.unhideItem('movie', 'Café');
        await gravarAntigo('hidden_items', { id: 'movie_caf', type: 'movie', name: 'caf', titulo: 'Café', hiddenAt: 1, liberadoEm: 5 });
        await indexedDBCache.setCacheMovie('Café', '18', []);
        expect([...(await indexedDBCache.getAllCachedMovies({ ignorarLiberados: true })).keys()]).toEqual(['caf']);
    });

    it('hideItem segue escondendo quem ninguem liberou', async () => {
        await indexedDBCache.hideItem('movie', 'Café');
        expect(await indexedDBCache.isItemHidden('movie', 'Café')).toBe(true);
    });
});
