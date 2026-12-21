/**
 * Catalog sorting shared by VOD/Series/LiveTV (pure, unit-tested).
 */

export type CatalogSort = 'recent' | 'name' | 'rating' | 'mywatch';

/**
 * Um único Collator para o app inteiro. `localeCompare(name, undefined, {...})`
 * refaz a negociação de locale e monta um Collator novo a CADA comparação — um
 * sort de 45 mil filmes são ~700 mil comparações e medimos 2.200 ms de renderer
 * travado nesse caminho, contra 82 ms com o Collator reusado (27×).
 * As opções têm que continuar idênticas às de antes (ordenação não muda).
 */
const nameCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * Data de entrada do item no provedor, em segundos. Filme traz `added`, série
 * traz `last_modified`; a maioria manda epoch ("1717000000"), mas há painel que
 * manda data por extenso ("2024-05-29 14:00:00") — os dois viram epoch. Sem
 * data legível = 0 (vai pro fim, na ordem do provedor).
 */
const epochCache = new WeakMap<object, number>();
export function addedEpochOf(item: { added?: unknown; last_modified?: unknown }): number {
    const cached = epochCache.get(item);
    if (cached !== undefined) return cached;
    let epoch = 0;
    for (const raw of [item.added, item.last_modified]) {
        if (raw == null || raw === '') continue;
        const asNumber = Number(raw);
        if (Number.isFinite(asNumber) && asNumber > 0) {
            // epoch em milissegundos (13 dígitos) também aparece
            epoch = asNumber > 1e12 ? Math.floor(asNumber / 1000) : asNumber;
            break;
        }
        const parsed = Date.parse(String(raw).replace(' ', 'T'));
        if (Number.isFinite(parsed) && parsed > 0) {
            epoch = Math.floor(parsed / 1000);
            break;
        }
    }
    epochCache.set(item, epoch);
    return epoch;
}

/** Comparator used by the catalog pages (exported for tests). */
export function compareCatalogItems<T extends { name: string; added?: string | number; last_modified?: string | number; rating?: string | number; num?: number }>(
    sort: CatalogSort,
    a: T,
    b: T
): number {
    if (sort === 'name') {
        return nameCollator.compare(a.name, b.name);
    }
    if (sort === 'rating') {
        return (Number(b.rating) || 0) - (Number(a.rating) || 0);
    }
    // 'mywatch' precisa dos dados de uso — a página resolve por fora e o
    // comparador puro trata como empate (mantém a ordem de entrada).
    if (sort === 'mywatch') return 0;
    // recent: data de entrada desc (added do filme / last_modified da série);
    // sem data dos dois lados, ordem do provedor (num) — sort estável.
    const aAdded = addedEpochOf(a);
    const bAdded = addedEpochOf(b);
    if (aAdded !== bAdded) return bAdded - aAdded;
    return (a.num ?? 0) - (b.num ?? 0);
}

/**
 * Os `limit` itens mais recentes, em UMA passada (sem ordenar o catálogo todo:
 * são ~45 mil filmes e só 30 aparecem). Data = addedEpochOf; sem data legível
 * (0) ou empatado, vale o id maior (id maior = entrou depois). Nunca dá NaN.
 */
export function pickMostRecent<T extends { added?: unknown; last_modified?: unknown }>(
    items: readonly T[],
    limit: number,
    idOf: (item: T) => number
): T[] {
    if (limit <= 0) return [];
    const top: { item: T; epoch: number; id: number }[] = [];
    const better = (a: { epoch: number; id: number }, b: { epoch: number; id: number }) =>
        a.epoch !== b.epoch ? a.epoch > b.epoch : a.id > b.id;
    for (const item of items) {
        const entry = { item, epoch: addedEpochOf(item), id: Number(idOf(item)) || 0 };
        if (top.length === limit && !better(entry, top[top.length - 1])) continue;
        let i = top.length;
        while (i > 0 && better(entry, top[i - 1])) i--;
        top.splice(i, 0, entry);
        if (top.length > limit) top.pop();
    }
    return top.map(t => t.item);
}
