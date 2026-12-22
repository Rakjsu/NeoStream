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
