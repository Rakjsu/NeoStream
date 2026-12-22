/**
 * Abre um link no navegador do sistema. Só https; devolve o resultado real
 * (antes respondia sucesso mesmo quando o sistema recusava abrir).
 */
export async function abrirLinkExterno(
    url: unknown,
    abrir: (alvo: string) => Promise<void>,
): Promise<{ success: boolean; error?: string }> {
    let alvo: URL
    try {
        alvo = new URL(String(url ?? ''))
    } catch {
        return { success: false, error: 'URL inválida' }
    }
    if (alvo.protocol !== 'https:') return { success: false, error: 'URL inválida' }
    try {
        await abrir(alvo.href)
        return { success: true }
    } catch (error: unknown) {
        return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
}
