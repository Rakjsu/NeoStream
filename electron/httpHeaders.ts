/**
 * Cabeçalhos HTTP compartilhados do processo principal. Módulo leve: não
 * importa 'electron', para os testes que carregam os consumidores não
 * puxarem o app inteiro.
 */

/** User-Agent de navegador que o app usa nos pedidos ao provedor, EPG, DLNA e mpv. */
export const PROVIDER_USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'

/** User-Agent do OpenSubtitles: identifica o app e a versão que está rodando. */
export function userAgentDoOpenSubtitles(versao: string): string {
    return `NeoStream v${versao}`
}
