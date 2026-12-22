/**
 * Grava um arquivo sem deixar ninguém ler ele pela metade: escreve em
 * `<arquivo>.tmp` na MESMA pasta e troca pelo nome final com `rename`.
 *
 * Em pasta de OneDrive/Dropbox/rede o rename pode falhar na hora com EPERM,
 * EBUSY ou EACCES (o cliente de sincronização está segurando o arquivo):
 * tenta de novo algumas vezes. Se não der, apaga o `.tmp` — não deixa lixo —
 * e repassa o erro.
 */
import fsp from 'node:fs/promises'

const ERROS_DE_ARQUIVO_PRESO = new Set(['EPERM', 'EBUSY', 'EACCES'])

export interface AtomicWriteOptions {
    /** Tentativas do rename além da primeira. */
    retries?: number
    /** Espera entre as tentativas (ms). */
    delayMs?: number
    /** Só para teste. */
    rename?: (from: string, to: string) => Promise<void>
}

export async function writeFileAtomic(filePath: string, data: string, options: AtomicWriteOptions = {}): Promise<void> {
    const { retries = 4, delayMs = 250, rename = fsp.rename } = options
    const tmp = `${filePath}.tmp`
    try {
        await fsp.writeFile(tmp, data, 'utf-8')
        for (let tentativa = 0; ; tentativa++) {
            try {
                await rename(tmp, filePath)
                return
            } catch (error) {
                const code = (error as NodeJS.ErrnoException)?.code
                if (tentativa >= retries || !code || !ERROS_DE_ARQUIVO_PRESO.has(code)) throw error
                await new Promise(resolve => setTimeout(resolve, delayMs))
            }
        }
    } catch (error) {
        await fsp.rm(tmp, { force: true }).catch(() => { /* melhor esforço */ })
        throw error
    }
}
