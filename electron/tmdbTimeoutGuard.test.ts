import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

describe('guarda: fetch externo com timeout (N037)', () => {
    const le = (p: string) => readFileSync(p, 'utf8');
    it('tmdb.ts so chama fetch dentro do tmdbRequest, com AbortSignal', () => {
        const src = le('src/services/tmdb.ts');
        const cruas = src.match(/(?<![\w.])fetch\(/g) ?? [];
        expect(cruas.length).toBe(2); // as duas tentativas do tmdbRequest
        expect(src.match(/signal: AbortSignal\.timeout/g)?.length).toBe(2);
        expect(src).not.toMatch(/\?api_key=\$\{/);
    });
    it('subtitleService e traktService usam AbortSignal.timeout', () => {
        expect(le('src/services/subtitleService.ts')).toMatch(/fetch\(url, \{ signal: AbortSignal\.timeout/);
        expect(le('src/services/traktService.ts').match(/AbortSignal\.timeout/g)?.length).toBe(4);
    });
    it('validateTmdbApiKey tambem tem timeout', () => {
        expect(le('src/services/tmdbKey.ts')).toMatch(/configuration\?api_key=[^\n]*signal: AbortSignal\.timeout/);
    });
});
