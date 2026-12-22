import { describe, it, expect } from 'vitest';
import { tempoPorTeclaNaBarra, barraTemDuracao } from './barraDeProgresso';

describe('barra de progresso do player (N144)', () => {
    it('setas buscam 5 s e respeitam os limites', () => {
        expect(tempoPorTeclaNaBarra('ArrowRight', 100, 600)).toBe(105);
        expect(tempoPorTeclaNaBarra('ArrowLeft', 100, 600)).toBe(95);
        expect(tempoPorTeclaNaBarra('ArrowLeft', 2, 600)).toBe(0);
        expect(tempoPorTeclaNaBarra('ArrowRight', 598, 600)).toBe(600);
    });

    it('Home e End vao ao comeco e ao fim', () => {
        expect(tempoPorTeclaNaBarra('Home', 100, 600)).toBe(0);
        expect(tempoPorTeclaNaBarra('End', 100, 600)).toBe(600);
    });

    it('outras teclas nao sao da barra', () => {
        expect(tempoPorTeclaNaBarra('ArrowUp', 100, 600)).toBeNull();
        expect(tempoPorTeclaNaBarra(' ', 100, 600)).toBeNull();
    });

    it('sem duracao finita nao e slider nem trata tecla', () => {
        expect(barraTemDuracao(0)).toBe(false);
        expect(barraTemDuracao(Infinity)).toBe(false);
        expect(barraTemDuracao(NaN)).toBe(false);
        expect(barraTemDuracao(600)).toBe(true);
        expect(tempoPorTeclaNaBarra('ArrowRight', 10, Infinity)).toBeNull();
        expect(tempoPorTeclaNaBarra('ArrowRight', 10, 0)).toBeNull();
    });
});
