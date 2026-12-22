/**
 * Decide se a atualização baixada pode se instalar SOZINHA agora.
 *
 * Instalar reinicia o app. Com vídeo aberto, gravação rodando ou cast ativo
 * isso corta a sessão da pessoa no meio. Nesses casos a instalação fica para
 * o próximo fechamento (`autoInstallOnAppQuit`) e a tela é avisada.
 */
export interface UpdateBusyContext {
    hasMedia: boolean
    activeRecordings: number
    castActive: boolean
    /**
     * Reprodução que o processo principal enxerga por conta própria, sem
     * depender de `media:state`: janela de PiP ou multi-view destacada e o
     * processo do mpv vivo. Opcional para quem só tem os três sinais antigos.
     */
    externalPlayback?: boolean
}

export function updateInstallDecision(ctx: UpdateBusyContext): 'install' | 'defer' {
    if (ctx.hasMedia || ctx.activeRecordings > 0 || ctx.castActive || ctx.externalPlayback === true) return 'defer'
    return 'install'
}
