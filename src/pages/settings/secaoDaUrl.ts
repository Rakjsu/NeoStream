/** Secoes das Configuracoes (a ordem aqui nao e a do menu; o menu mora no Settings). */
export const SECTION_IDS = [
    'updates', 'playlists', 'apis', 'playback', 'appearance', 'network', 'epg',
    'search', 'stats', 'parental', 'backup', 'diagnostics', 'about',
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

/**
 * Secao pedida por `?section=`. Valor ausente ou desconhecido cai em
 * 'updates': antes, um nome invalido deixava o painel em branco.
 */
export function secaoDaUrl(valor: string | null | undefined): SectionId {
    return (SECTION_IDS as readonly string[]).includes(valor ?? '') ? (valor as SectionId) : 'updates';
}
