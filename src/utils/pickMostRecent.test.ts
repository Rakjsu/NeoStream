import { describe, it, expect } from 'vitest';
import { pickMostRecent } from './catalogSort';

type It = { id: number; added?: string | number; last_modified?: string | number };
const idOf = (x: It) => x.id;

describe('pickMostRecent', () => {
    it('ordena por data de entrada desc, sem NaN com string/ms/data por extenso', () => {
        const list: It[] = [
            { id: 1, added: '1700000000' },
            { id: 2, added: 1800000000000 }, // ms
            { id: 3, added: '2024-05-29 14:00:00' },
            { id: 4, last_modified: '1750000000' }, // série
            { id: 5, added: 'lixo' },
        ];
        expect(pickMostRecent(list, 10, idOf).map(x => x.id)).toEqual([2, 4, 3, 1, 5]);
    });
    it('sem data cai para o id maior primeiro; respeita o limite', () => {
        const list: It[] = [{ id: 7 }, { id: 9 }, { id: 8 }, { id: 3, added: '1000' }];
        expect(pickMostRecent(list, 2, idOf).map(x => x.id)).toEqual([3, 9]);
    });
    it('não muda a lista de entrada e dá o mesmo resultado de ordenar tudo', () => {
        const list: It[] = Array.from({ length: 500 }, (_, i) => ({ id: i, added: String(1_600_000_000 + ((i * 7919) % 1000)) }));
        const copy = [...list];
        const full = [...list].sort((a, b) => Number(b.added) - Number(a.added) || b.id - a.id).slice(0, 30);
        expect(pickMostRecent(list, 30, idOf)).toEqual(full);
        expect(list).toEqual(copy);
    });
    it('limite zero devolve vazio e empate total mantem a ordem de entrada', () => {
        expect(pickMostRecent([{ id: 1, added: '5' }], 0, idOf)).toEqual([]);
        const a = { id: 4, added: '1700000000', tag: 'a' };
        const b = { id: 4, added: '1700000000', tag: 'b' };
        const c = { id: 4, added: '1700000000', tag: 'c' };
        expect(pickMostRecent([a, b, c], 3, x => x.id)).toEqual([a, b, c]);
        expect(pickMostRecent([a, b, c], 2, x => x.id)).toEqual([a, b]);
    });
});
