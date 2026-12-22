/**
 * N127 — a grade de filmes e series tinha role="list" cheia de cards
 * role="button" (ARIA invalido: lista so aceita listitem). Guarda estrutural
 * (le a fonte; src/ nao tem tipos do Node): cada card fica num wrapper com
 * role="listitem" (o wrapper ja existia, entao o layout da grade nao muda) e
 * os espacadores da virtualizacao ficam escondidos do leitor de tela.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ler = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf-8');

describe('N127 — grade com papeis ARIA validos', () => {
    it.each([
        ['src/pages/VOD.tsx', 'key={stream.stream_id}'],
        ['src/pages/Series.tsx', 'key={s.series_id}'],
    ])('%s: cada card esta num listitem e o espacador e aria-hidden', (arquivo, chave) => {
        const src = ler(arquivo);
        expect(src).toContain('role="list"');
        const i = src.indexOf(chave);
        expect(i).toBeGreaterThan(0);
        expect(src.slice(i, i + 120)).toContain('role="listitem"');
        const espacadores = src.match(/<div data-spacer="true"[^>]*>/g) ?? [];
        expect(espacadores.length).toBe(2);
        for (const e of espacadores) expect(e).toContain('aria-hidden="true"');
    });
});
