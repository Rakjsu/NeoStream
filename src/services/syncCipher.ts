/**
 * Cifra opcional do arquivo da sincronização entre computadores (pasta
 * Dropbox/Drive). Usa a mesma cifra do backup manual (backupService), com a
 * senha de sincronização guardada só no main desta máquina.
 */
import { decryptBackup, encryptBackup, isEncryptedBackup, type BackupPayload } from './backupService';

/** Mínimo da senha de sincronização (o backup manual não exige mínimo; aqui o arquivo fica numa nuvem). */
export const SYNC_PASSWORD_MIN_LENGTH = 6;

/**
 * Texto em claro do arquivo de outro computador, ou null quando ele está
 * cifrado e não abrimos (sem senha aqui, ou senha diferente da de lá).
 */
export async function abrirArquivoRemoto(text: string, password: string | null | undefined): Promise<string | null> {
    if (!isEncryptedBackup(text)) return text;
    if (!password) return null;
    return decryptBackup(text, password);
}

/**
 * Impressão do CONTEÚDO em claro, sem a data de exportação (que muda a cada
 * coleta) e com as chaves em ordem fixa. Dois ciclos sem mudança real dão a
 * mesma impressão; a cifra, com sal e IV novos, nunca daria o mesmo arquivo.
 */
export async function chaveDoConteudo(payload: BackupPayload, cifrado: boolean): Promise<string> {
    const { exportedAt: _ignorada, data, ...resto } = payload;
    void _ignorada;
    const ordenado: Record<string, string> = {};
    for (const k of Object.keys(data).sort()) ordenado[k] = data[k];
    const texto = JSON.stringify({ ...resto, data: ordenado });
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
    const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    return `${cifrado ? 'c' : 'p'}:${hex}`;
}

export async function prepararArquivoDaSync(
    payload: BackupPayload,
    password: string | null | undefined,
): Promise<{ json: string; contentKey: string }> {
    const claro = JSON.stringify(payload, null, 2);
    const contentKey = await chaveDoConteudo(payload, !!password);
    return { json: password ? await encryptBackup(claro, password) : claro, contentKey };
}

/** Computadores cujo arquivo cifrado não abrimos no último ciclo (a tela mostra quais). */
let maquinasComOutraSenha: string[] = [];
export function getMaquinasComOutraSenha(): string[] {
    return maquinasComOutraSenha;
}
export function setMaquinasComOutraSenha(ids: string[]): void {
    maquinasComOutraSenha = ids;
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('neostream:sync-locked', { detail: { machines: ids } }));
    }
}
