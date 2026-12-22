/**
 * Slug de canal que o renderer manda para as fontes de EPG externas.
 * Compartilhado por epg:fetch-meuguia e epg:fetch-mitv: aceita qualquer texto
 * não vazio e curto (alguns slugs têm espaço ou acento), mas sempre codificado
 * — "/", "?" e "#" não escapam do caminho da URL.
 */
export function slugDeEpgCodificado(slug: unknown): string | null {
    if (typeof slug !== 'string') return null
    const limpo = slug.trim()
    if (limpo.length === 0 || limpo.length > 200) return null
    return encodeURIComponent(limpo)
}
