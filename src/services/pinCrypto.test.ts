import { describe, it, expect } from 'vitest';
import { hashPinSalgado } from './pinCrypto';

describe('pinCrypto: compatibilidade do hash salgado', () => {
    // Hash fixo de "abcd:1234": e o formato que o PIN parental ja grava. Se mudar,
    // PINs salvos deixam de abrir.
    it('hashPinSalgado bate com o hash fixo conhecido', async () => {
        expect(await hashPinSalgado('1234', 'abcd')).toBe('ef53952abc7954443575c3ee91322dce7d70e261ddc310a7cc9e5475309e30df');
    });
});
