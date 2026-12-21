/**
 * Normaliza a URL de capa/ícone que vem do provedor.
 * vazio/inválido -> '' (nunca devolve só "https://"); http(s) -> igual;
 * '//x' -> 'https://x'; resto -> 'https://' + url.
 */
export function fixImageUrl(url: unknown): string {
    if (url === null || url === undefined) return '';
    const s = String(url).trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('//')) return `https:${s}`;
    return `https://${s}`;
}
