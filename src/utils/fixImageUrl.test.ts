import { describe, it, expect } from 'vitest';
import { fixImageUrl } from './fixImageUrl';

describe('fixImageUrl', () => {
    it('vazio, undefined, null e espaços viram string vazia (nunca "https://")', () => {
        expect(fixImageUrl('')).toBe('');
        expect(fixImageUrl(undefined)).toBe('');
        expect(fixImageUrl(null)).toBe('');
        expect(fixImageUrl('   ')).toBe('');
    });
    it('http e https ficam iguais', () => {
        expect(fixImageUrl('http://a.com/x.jpg')).toBe('http://a.com/x.jpg');
        expect(fixImageUrl('https://a.com/x.jpg')).toBe('https://a.com/x.jpg');
    });
    it('protocolo em maiúsculas também fica igual', () => {
        expect(fixImageUrl('HTTP://a.com/x.jpg')).toBe('HTTP://a.com/x.jpg');
        expect(fixImageUrl('HTTPS://a.com/x.jpg')).toBe('HTTPS://a.com/x.jpg');
    });
    it('//host ganha https:', () => {
        expect(fixImageUrl('//a.com/x.jpg')).toBe('https://a.com/x.jpg');
    });
    it('host sem protocolo ganha https://', () => {
        expect(fixImageUrl('a.com/x.jpg')).toBe('https://a.com/x.jpg');
    });
    it('número não quebra', () => {
        expect(fixImageUrl(123)).toBe('https://123');
        expect(fixImageUrl(0)).toBe('https://0');
    });
});
