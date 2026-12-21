/**
 * Cabeçalhos HTTP compartilhados do processo principal. Módulo leve: não
 * importa 'electron', para os testes que carregam os consumidores não
 * puxarem o app inteiro.
 */

/** User-Agent do OpenSubtitles: identifica o app e a versão que está rodando. */
export function userAgentDoOpenSubtitles(versao: string): string {
    return `NeoStream v${versao}`
}
