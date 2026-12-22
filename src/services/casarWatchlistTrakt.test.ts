import { describe, it, expect } from 'vitest';
import { casarWatchlistComCatalogo, type ItemDoCatalogo } from './casarWatchlistTrakt';
import { matchCatalogByTitles } from './personSearchHelpers';

const item = (id: string, name: string, extra: Partial<ItemDoCatalogo> = {}): ItemDoCatalogo => ({ id, name, cover: '', ...extra });
const filme = (title: string, extra: { year?: number; tmdb?: number } = {}) => ({ kind: 'movie' as const, title, ...extra });

describe('casarWatchlistComCatalogo (importar da Trakt)', () => {
    it('"Toy Story" não importa "Toy Story 2" (sequência não é ruído)', () => {
        const catalogo = [item('2', 'Toy Story 2'), item('1', 'Toy Story 1995 Dublado')];
        expect(casarWatchlistComCatalogo([filme('Toy Story')], catalogo).map(i => i.id)).toEqual(['1']);
        expect(casarWatchlistComCatalogo([filme('Toy Story')], [item('2', 'Toy Story 2')])).toEqual([]);
    });

    it('aceita ruído de provedor depois do título', () => {
        const catalogo = [item('7', 'Oppenheimer 4K'), item('8', 'Matrix [L]')];
        expect(casarWatchlistComCatalogo([filme('Oppenheimer'), filme('Matrix')], catalogo).map(i => i.id)).toEqual(['7', '8']);
    });

    it('mesmo nome, anos diferentes: o ano da Trakt escolhe (Duna 1984/2021)', () => {
        const catalogo = [item('84', 'Duna (1984)'), item('21', 'Duna (2021)')];
        expect(casarWatchlistComCatalogo([filme('Duna', { year: 2021 })], catalogo).map(i => i.id)).toEqual(['21']);
        expect(casarWatchlistComCatalogo([filme('Duna', { year: 1984 })], catalogo).map(i => i.id)).toEqual(['84']);
    });

    it('só existe o remake no catálogo e a lista pede o original: não importa', () => {
        expect(casarWatchlistComCatalogo([filme('Duna', { year: 1984 })], [item('21', 'Duna', { release_date: '2021-10-21' })])).toEqual([]);
        expect(casarWatchlistComCatalogo([filme('Duna', { year: 1984 })], [item('21', 'Duna 2021 Dublado')])).toEqual([]);
    });

    it('ano que faz parte do TÍTULO não é ano de lançamento', () => {
        const casos: [string, string, number][] = [
            ['2001: A Space Odyssey', '2001: A Space Odyssey', 1968],
            ['Blade Runner 2049', 'Blade Runner 2049', 2017],
            ['2012 (2009)', '2012', 2009],
            ['1917 [L]', '1917', 2019],
        ];
        for (const [noCatalogo, titulo, year] of casos) {
            expect(casarWatchlistComCatalogo([filme(titulo, { year })], [item('1', noCatalogo)]).map(i => i.id), noCatalogo).toEqual(['1']);
        }
    });

    it('item de nome igual e ano errado não esconde a variante com o ano certo', () => {
        const catalogo = [item('84', 'Dune (1984)'), item('21', 'Dune 2021 4K')];
        expect(casarWatchlistComCatalogo([filme('Dune', { year: 2021 })], catalogo).map(i => i.id)).toEqual(['21']);
        expect(casarWatchlistComCatalogo([filme('Dune', { year: 2000 })], catalogo)).toEqual([]);
    });

    it('variante com ruído também confere o ano do provedor', () => {
        expect(casarWatchlistComCatalogo([filme('Duna', { year: 2021 })], [item('84', 'Duna Dublado', { release_date: '1984-12-14' })])).toEqual([]);
    });

    it('id TMDB igual vence o nome (título traduzido pelo provedor)', () => {
        const catalogo = [item('9', 'Cidade de Deus Nacional', { tmdb_id: '598' }), item('10', 'Outro', { tmdb_id: '0' })];
        expect(casarWatchlistComCatalogo([filme('City of God', { tmdb: 598 })], catalogo).map(i => i.id)).toEqual(['9']);
    });

    it('não repete o mesmo item do catálogo duas vezes', () => {
        const catalogo = [item('1', 'Duna 2021')];
        expect(casarWatchlistComCatalogo([filme('Duna'), filme('Duna', { year: 2021 })], catalogo)).toHaveLength(1);
    });

    it('catálogo grande com lista de centenas roda sem normalizar o catálogo por item da lista', () => {
        const catalogo = Array.from({ length: 40000 }, (_, i) => item(String(i), `Filme Numero ${i} Qualquer`));
        catalogo.push(item('alvo', 'Alvo Certeiro 4K'));
        const desejos = Array.from({ length: 300 }, (_, i) => filme(`Inexistente ${i}`));
        desejos.push(filme('Alvo Certeiro'));
        const inicio = Date.now();
        expect(casarWatchlistComCatalogo(desejos, catalogo).map(i => i.id)).toEqual(['alvo']);
        expect(Date.now() - inicio).toBeLessThan(5000);
    });
});

describe('matchCatalogByTitles (busca @nome)', () => {
    it('não devolve a sequência de um título da filmografia', () => {
        const itens = [{ name: 'Toy Story 2' }, { name: 'Toy Story 1995 Dublado' }, { name: 'Toy Story' }];
        expect(matchCatalogByTitles(itens, ['Toy Story']).map(i => i.name)).toEqual(['Toy Story 1995 Dublado', 'Toy Story']);
    });
});
