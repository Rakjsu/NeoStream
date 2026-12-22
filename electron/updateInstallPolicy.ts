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
     * depender de `media:state`: janela de PiP ou multi-view destacada,
     * processo do mpv vivo e qualquer janela com som. Opcional para quem só
     * tem os três sinais antigos.
     */
    externalPlayback?: boolean
}

interface JanelaComSom {
    isDestroyed(): boolean
    webContents: { isCurrentlyAudible(): boolean }
}

/**
 * Alguma janela do app está tocando som agora? O mini player e o painel de
 * Canais ao vivo tocam direto no renderer, sem `media:state`, e o Chromium é
 * quem sabe. Janela sendo destruída não pode derrubar a decisão.
 */
export function algumaJanelaComSom(janelas: readonly JanelaComSom[]): boolean {
    return janelas.some(janela => {
        try {
            return !janela.isDestroyed() && janela.webContents.isCurrentlyAudible()
        } catch {
            return false
        }
    })
}

export function updateInstallDecision(ctx: UpdateBusyContext): 'install' | 'defer' {
    if (ctx.hasMedia || ctx.activeRecordings > 0 || ctx.castActive || ctx.externalPlayback === true) return 'defer'
    return 'install'
}
