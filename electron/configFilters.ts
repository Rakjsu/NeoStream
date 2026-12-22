/**
 * Filtros das configurações que o renderer manda por IPC. O processo principal
 * grava só o que reconhece, com o tipo certo; o resto é ignorado.
 */

const FREQUENCIAS = ['on-open', '1-day', '1-week', '1-month'] as const
export type CheckFrequency = (typeof FREQUENCIAS)[number]

const VERSAO_MAX = 64

export interface UpdateConfigPatch {
    checkFrequency?: CheckFrequency
    autoInstall?: boolean
    skippedVersion?: string
}

export function filtrarConfigDeAtualizacao(entrada: unknown): UpdateConfigPatch {
    const saida: UpdateConfigPatch = {}
    if (!entrada || typeof entrada !== 'object') return saida
    const cfg = entrada as Record<string, unknown>
    if (typeof cfg.checkFrequency === 'string' && (FREQUENCIAS as readonly string[]).includes(cfg.checkFrequency)) {
        saida.checkFrequency = cfg.checkFrequency as CheckFrequency
    }
    if (typeof cfg.autoInstall === 'boolean') saida.autoInstall = cfg.autoInstall
    if (typeof cfg.skippedVersion === 'string' && cfg.skippedVersion.length <= VERSAO_MAX) {
        saida.skippedVersion = cfg.skippedVersion
    }
    return saida
}

export interface SystemConfigPatch {
    closeToTray?: boolean
    openAtLogin?: boolean
    hardwareAcceleration?: unknown
}

export function filtrarConfigDoSistema(entrada: unknown): SystemConfigPatch {
    const saida: SystemConfigPatch = {}
    if (!entrada || typeof entrada !== 'object') return saida
    const cfg = entrada as Record<string, unknown>
    if (typeof cfg.closeToTray === 'boolean') saida.closeToTray = cfg.closeToTray
    if (typeof cfg.openAtLogin === 'boolean') saida.openAtLogin = cfg.openAtLogin
    if ('hardwareAcceleration' in cfg) saida.hardwareAcceleration = cfg.hardwareAcceleration
    return saida
}
