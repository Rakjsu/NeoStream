import { describe, it, expect } from 'vitest';
import { decadeOf, fuzzyIncludes, listDecades, listGenres, matchesFilters, normalizeSearchText, yearOf,
    matchesDuration,
} from './catalogFilter';

describe('catalogFilter (década + gênero)', () => {
    it('yearOf prefere o release_date e cai pro (YYYY) do nome', () => {
        expect(yearOf({ name: 'Filme X', release_date: '2019-05-01' })).toBe(2019);
        expect(yearOf({ name: 'Filme Y (1994)' })).toBe(1994);
        expect(yearOf({ name: 'Sem ano' })).toBeNull();
        expect(yearOf({ name: 'Sala 302' })).toBeNull(); // número solto não é ano
    });

    it('décadas ficam da mais nova pra mais velha, sem repetir', () => {
        const items = [
            { name: 'A', release_date: '2021-01-01' },
            { name: 'B (2023)' },
            { name: 'C', release_date: '1999-12-31' },
            { name: 'D' },
        ];
        expect(listDecades(items)).toEqual([2020, 1990]);
        expect(decadeOf(2016)).toBe(2010);
    });

    it('gêneros contam por frequência com split por vírgula/barra', () => {
        const items = [
            { name: 'A', genre: 'Ação, Comédia' },
            { name: 'B', genre: 'Ação / Drama' },
            { name: 'C', genre: 'Comédia' },
            { name: 'D', genre: 'Ação' },
        ];
        expect(listGenres(items)).toEqual(['Ação', 'Comédia', 'Drama']);
        expect(listGenres(items, 1)).toEqual(['Ação']);
    });

    it('matchesFilters combina década e gênero (case-insensitive)', () => {
        const item = { name: 'X (2015)', genre: 'Terror, Suspense' };
        expect(matchesFilters(item, 2010, 'terror')).toBe(true);
        expect(matchesFilters(item, 2000, 'terror')).toBe(false);
        expect(matchesFilters(item, 2010, 'Comédia')).toBe(false);
        expect(matchesFilters(item, null, null)).toBe(true);
        expect(matchesFilters({ name: 'Sem ano', genre: 'Terror' }, 2010, null)).toBe(false);
    });
});

describe('matchesDuration (item 37)', () => {
    it('sem filtro passa tudo, inclusive sem duração', () => {
        expect(matchesDuration(undefined, null)).toBe(true);
        expect(matchesDuration('95', null)).toBe(true);
    });

    it('faixas: até 90 / 90-120 / 2h+', () => {
        expect(matchesDuration('88', 'short')).toBe(true);
        expect(matchesDuration('95', 'short')).toBe(false);
        expect(matchesDuration('95', 'medium')).toBe(true);
        expect(matchesDuration('121', 'medium')).toBe(false);
        expect(matchesDuration('150', 'long')).toBe(true);
        expect(matchesDuration(60, 'long')).toBe(false);
    });

    it('sem duração fica de fora quando há filtro ativo', () => {
        expect(matchesDuration(undefined, 'short')).toBe(false);
        expect(matchesDuration('', 'medium')).toBe(false);
        expect(matchesDuration('0', 'long')).toBe(false);
    });
});

describe('campos do provedor fora do tipo (release_date numérico)', () => {
    // Provedor real mandou release_date como NÚMERO: "e.release_date?.match is
    // not a function" derrubava a tela de Filmes ao abrir.
    it('release_date número, null ou objeto não lançam e o ano ainda sai', () => {
        const numero = { name: 'Filme', release_date: 2019 as unknown as string };
        expect(yearOf(numero)).toBe(2019);
        expect(yearOf({ name: 'Filme (1999)', release_date: null as unknown as string })).toBe(1999);
        expect(() => yearOf({ name: 'X', release_date: {} as unknown as string })).not.toThrow();
        expect(listDecades([numero])).toEqual([2010]);
        expect(matchesFilters(numero, 2010, null)).toBe(true);
    });

    it('gênero número e nome número não lançam', () => {
        const item = { name: 1917 as unknown as string, genre: 18 as unknown as string };
        expect(() => listGenres([item])).not.toThrow();
        expect(listGenres([item])).toEqual(['18']);
        expect(() => matchesFilters(item, 1910, 'Drama')).not.toThrow();
    });
});

describe('N013 - nome/busca numéricos', () => {
    it('normalizeSearchText e fuzzyIncludes aceitam número e null', () => {
        expect(normalizeSearchText(2019)).toBe('2019');
        expect(normalizeSearchText(null)).toBe('');
        expect(fuzzyIncludes(300 as unknown as string, '300')).toBe(true);
        expect(fuzzyIncludes(null, 'abc')).toBe(false);
        expect(fuzzyIncludes('Sala 302', 302 as unknown as string)).toBe(true);
    });

    it('fuzzyIncludes no ramo literal (query só de símbolos) aceita nome numérico/null', () => {
        expect(fuzzyIncludes(null, '+++')).toBe(false);
        expect(fuzzyIncludes(18 as unknown as string, '+++')).toBe(false);
        expect(fuzzyIncludes('A+++B', '+++')).toBe(true);
    });

    it('yearOf e listGenres seguem de pé com número/null', () => {
        expect(yearOf({ name: 'X', release_date: 2019 })).toBe(2019);
        expect(listGenres([{ name: 'a', genre: 5 }, { name: 'b', genre: null }])).toEqual(['5']);
    });
});
