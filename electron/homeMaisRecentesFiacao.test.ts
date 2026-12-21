import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const home = readFileSync('src/pages/Home.tsx', 'utf8');

describe('Home: faixa de recentes', () => {
    it('usa pickMostRecent e não ordena o catálogo inteiro por conta própria', () => {
        expect(home).toContain("from '../utils/catalogSort'");
        expect(home.match(/pickMostRecent\(/g)?.length).toBe(4);
        expect(home).not.toMatch(/a\.added \|\| a\./);
        expect(home).not.toMatch(/\.sort\(\(a: (SeriesData|MovieData)/);
    });
});
