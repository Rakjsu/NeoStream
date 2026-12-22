/**
 * Mapa "preferencias por conteudo" guardado em UMA chave do localStorage
 * (aspecto, sincronia de legenda, faixas do mpv). Comum aos tres (#N151):
 * leitura tolerante a lixo, gravacao que nunca falha para o chamador e teto de
 * entradas, descartando as mais ANTIGAS.
 *
 * "Mais antiga" = a que esta mais perto do inicio do objeto: toda gravacao
 * remove e reinsere a chave, entao quem foi mexido por ultimo fica no fim.
 */

/** Teto de conteudos lembrados por mapa. */
export const LIMITE_DE_PREFS = 500;

/** Chave de conteudo `tipo:id` (tipo padrao "movie"); null sem id. */
export function chaveDeConteudo(tipo: string | undefined, id: string | undefined | null): string | null {
    if (!id) return null;
    return `${tipo || 'movie'}:${id}`;
}

/** Le o mapa; entradas que `valida` recusa e storage corrompido somem. */
export function lerMapaDePrefs<T>(storageKey: string, valida: (valor: unknown) => valor is T): Record<string, T> {
    try {
        const bruto = JSON.parse(localStorage.getItem(storageKey) || '{}') as unknown;
        const limpo: Record<string, T> = {};
        if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return limpo;
        for (const [chave, valor] of Object.entries(bruto as Record<string, unknown>)) {
            if (valida(valor)) limpo[chave] = valor;
        }
        return limpo;
    } catch {
        return {};
    }
}

/** Devolve o mapa so com as `limite` entradas mais novas (as do fim). */
export function limitarMapaDePrefs<T>(mapa: Record<string, T>, limite = LIMITE_DE_PREFS): Record<string, T> {
    const chaves = Object.keys(mapa);
    if (chaves.length <= limite) return mapa;
    const resultado: Record<string, T> = {};
    for (const chave of chaves.slice(chaves.length - limite)) resultado[chave] = mapa[chave];
    return resultado;
}

/**
 * Grava `valor` para `chave` (ou remove quando `valor` e undefined), com a
 * chave como a mais nova do mapa e o teto aplicado. Best-effort: quota cheia
 * ou storage bloqueado nao propagam.
 */
export function gravarNoMapaDePrefs<T>(
    storageKey: string,
    valida: (valor: unknown) => valor is T,
    chave: string,
    valor: T | undefined,
    limite = LIMITE_DE_PREFS
): void {
    try {
        const todos = lerMapaDePrefs(storageKey, valida);
        delete todos[chave];
        if (valor !== undefined) todos[chave] = valor;
        localStorage.setItem(storageKey, JSON.stringify(limitarMapaDePrefs(todos, limite)));
    } catch { /* best-effort */ }
}
