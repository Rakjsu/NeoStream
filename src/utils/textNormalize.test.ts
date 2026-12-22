import { describe, it, expect } from 'vitest';
import { normalizarBase, normalizarChaveDeTitulo, normalizarParaBusca, removerAcentos } from './textNormalize';

describe('textNormalize (N148)', () => {
    it('removerAcentos tira so as marcas e mantem o resto', () => {
        expect(removerAcentos('Ação, Coração!')).toBe('Acao, Coracao!');
        expect(removerAcentos('日本語')).toBe('日本語');
    });

    it('normalizarBase: minuscula, sem acento, aceita numero e null', () => {
        expect(normalizarBase('SÃO Paulo')).toBe('sao paulo');
        expect(normalizarBase(2012)).toBe('2012');
        expect(normalizarBase(null)).toBe('');
        expect(normalizarBase(undefined)).toBe('');
    });

    it('normalizarParaBusca: so a-z e 0-9, o resto vira espaco', () => {
        expect(normalizarParaBusca('  Ação & Reação!  ')).toBe('acao reacao');
    });

    it('normalizarChaveDeTitulo: acentuado vira letra latina, nao some', () => {
        expect(normalizarChaveDeTitulo('Café Amélie')).toBe('cafe amelie');
        expect(normalizarChaveDeTitulo('Ação')).not.toBe(normalizarChaveDeTitulo('Aço'));
    });

    it('normalizarChaveDeTitulo: titulos sem letra latina nao viram chave vazia nem se misturam', () => {
        const a = normalizarChaveDeTitulo('千と千尋の神隠し');
        const b = normalizarChaveDeTitulo('君の名は。');
        expect(a).not.toBe('');
        expect(b).not.toBe('');
        expect(a).not.toBe(b);
        expect(normalizarChaveDeTitulo('Москва: слезам не верит')).toBe('москва слезам не верит');
    });

    it('normalizarChaveDeTitulo: so pontuacao vira chave vazia (nao se grava)', () => {
        expect(normalizarChaveDeTitulo('!!! ...')).toBe('');
    });
});
