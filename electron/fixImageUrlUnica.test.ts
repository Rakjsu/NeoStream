import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// N028: Series e VOD tinham cada uma a sua fixImageUrl (a de Series gerava "https://" com capa vazia).
describe('fixImageUrl única', () => {
    for (const f of ['src/pages/Series.tsx', 'src/pages/VOD.tsx']) {
        it(`${f} usa o util e não define versão própria`, () => {
            const src = readFileSync(f, 'utf8');
            expect(src).toMatch(/import \{ fixImageUrl \} from '\.\.\/utils\/fixImageUrl'/);
            expect(src).not.toMatch(/const fixImageUrl\s*=/);
        });
    }
});
