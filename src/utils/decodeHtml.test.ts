import { describe, it, expect } from 'vitest';
import { decodeHtml } from './decodeHtml';

describe('decodeHtml', () => {
    it('decodifica numericas, hex e nomeadas', () => {
        expect(decodeHtml('Don&#39;t')).toBe("Don't");
        expect(decodeHtml('Caf&#xE9; &amp; Cia')).toBe('Café & Cia');
        expect(decodeHtml('Jo&atilde;o &quot;Z&quot;')).toBe('João "Z"');
        expect(decodeHtml('&#128512;')).toBe('😀');
    });
    it('deixa entidade desconhecida ou invalida como veio', () => {
        expect(decodeHtml('&foo; &#99999999; x')).toBe('&foo; &#99999999; x');
    });
});
