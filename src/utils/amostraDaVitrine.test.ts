import { describe, it, expect, vi } from 'vitest';
import { amostrarVitrine } from './amostraDaVitrine';

interface Filme { name: string; icon?: string; bloqueado?: boolean }

const catalogo = (n: number): Filme[] =>
    Array.from({ length: n }, (_, i) => ({ name: `Filme ${i}`, icon: `c${i}.jpg`, bloqueado: i % 5 === 0 }));

describe('amostrarVitrine (N153)', () => {
    it('roda o portao so nos candidatos, nao no catalogo inteiro', () => {
        const portao = vi.fn((f: Filme) => !f.bloqueado);
        const amostra = amostrarVitrine(catalogo(20_000), 30, f => !!f.icon, portao, () => 0.5);

        expect(amostra).toHaveLength(30);
        expect(portao.mock.calls.length).toBeLessThanOrEqual(90);
    });

    it('nunca mostra item que o portao bloqueia', () => {
        const amostra = amostrarVitrine(catalogo(5_000), 30, f => !!f.icon, f => !f.bloqueado);
        expect(amostra.every(f => !f.bloqueado)).toBe(true);
    });

    it('ignora item sem capa e nem o consulta no portao', () => {
        const lista: Filme[] = [{ name: 'Sem capa' }, { name: 'Com capa', icon: 'x.jpg' }];
        const portao = vi.fn(() => true);
        const amostra = amostrarVitrine(lista, 30, f => !!f.icon, portao);
        expect(amostra.map(f => f.name)).toEqual(['Com capa']);
        expect(portao).toHaveBeenCalledTimes(1);
    });

    it('catalogo pequeno entra todo; lista vazia da amostra vazia', () => {
        expect(amostrarVitrine(catalogo(4), 30, () => true, () => true)).toHaveLength(4);
        expect(amostrarVitrine([], 30, () => true, () => true)).toEqual([]);
    });

    it('se o portao bloqueia tudo, a vitrine fica vazia', () => {
        expect(amostrarVitrine(catalogo(1_000), 30, () => true, () => false)).toEqual([]);
    });

    it('perfil com quase tudo bloqueado: acha os poucos liberados, sem repetir consulta', () => {
        const lista = catalogo(20_000);
        const liberados = new Set(['Filme 7', 'Filme 9001', 'Filme 19998']);
        const portao = vi.fn((f: Filme) => liberados.has(f.name));
        const amostra = amostrarVitrine(lista, 30, f => !!f.icon, portao, () => 0.5);

        expect(amostra.map(f => f.name).sort()).toEqual([...liberados].sort());
        expect(portao.mock.calls.length).toBe(lista.length);
    });
});
