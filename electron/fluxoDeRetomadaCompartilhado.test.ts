import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * N044: a regra "retomar ou tocar" (limiar de 95 %, minimo de 10 s) vivia
 * copiada em Favoritos, Ver depois e Home. Agora mora so em usePlayFlow; as
 * tres telas so chamam o hook. Se alguem colar a regra de volta numa tela,
 * a correcao futura (ex.: mudar o limiar) deixa de valer nas outras.
 */
const ler = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

describe('fluxo de retomada compartilhado (N044)', () => {
    for (const tela of ['src/pages/Favorites.tsx', 'src/pages/WatchLater.tsx', 'src/pages/Home.tsx']) {
        it(`${tela} usa usePlayFlow e nao repete a regra`, () => {
            const src = ler(tela);
            expect(src).toContain('usePlayFlow');
            expect(src).toContain('PerguntaDeRetomada');
            expect(src).not.toMatch(/currentTime\s*>\s*10\b/);
            expect(src).not.toContain('getEpisodeProgress');
            expect(src).not.toContain('setShowResumeModal');
        });
    }

    it('Series.tsx usa as constantes da regra, sem numero solto', () => {
        const src = ler('src/pages/Series.tsx');
        expect(src).toContain('LIMIAR_EPISODIO_VISTO');
        expect(src).toContain('MINIMO_PARA_RETOMAR');
        expect(src).not.toMatch(/currentTime\s*>\s*10\b/);
        expect(src).not.toMatch(/progressPercent\s*<\s*95\b/);
    });

    it('a regra do limiar existe num lugar so', () => {
        expect(ler('src/hooks/usePlayFlow.ts')).toContain('LIMIAR_EPISODIO_VISTO = 95');
    });
});
