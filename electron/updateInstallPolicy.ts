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
}

export function updateInstallDecision(ctx: UpdateBusyContext): 'install' | 'defer' {
    if (ctx.hasMedia || ctx.activeRecordings > 0 || ctx.castActive) return 'defer'
    return 'install'
}
