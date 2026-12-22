import { describe, it, expect, beforeEach, vi } from 'vitest';
import { recordingRuleService, ruleMatches, prepararRegras, padraoPerigoso } from './recordingRuleService';

describe('regras de gravacao: padrao perigoso e compilacao unica', () => {
    beforeEach(() => localStorage.clear());

    it('add recusa padrao longo ou com repeticao aninhada', () => {
        expect(recordingRuleService.add('a'.repeat(101))).toBe(false);
        expect(recordingRuleService.add('(a+)+$')).toBe(false);
        expect(recordingRuleService.add('(.*)*x')).toBe(false);
        expect(recordingRuleService.add('^(Jornal|Novela)')).toBe(true);
        expect(padraoPerigoso('(ab)+')).toBe(false);
    });

    it('regra longa ja salva nao some: so e ignorada na varredura', () => {
        const longa = 'x'.repeat(150);
        localStorage.setItem('recording_rules_v1', JSON.stringify([
            { id: 'a', pattern: longa, createdAt: '2026-01-01' },
            { id: 'b', pattern: 'filme', createdAt: '2026-01-01' },
        ]));
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(recordingRuleService.list()).toHaveLength(2);
        expect(ruleMatches(recordingRuleService.list(), longa, 'X')).toBe(false);
        expect(ruleMatches(recordingRuleService.list(), 'Filme', 'X')).toBe(true);
    });

    it('prepararRegras compila uma vez e ruleMatches aceita o resultado', () => {
        recordingRuleService.add('jornal', 'Globo');
        const spy = vi.spyOn(globalThis, 'RegExp');
        const prontas = prepararRegras(recordingRuleService.list());
        const antes = spy.mock.calls.length;
        for (let i = 0; i < 50; i++) ruleMatches(prontas, 'Jornal Nacional', 'TV Globo');
        expect(spy.mock.calls.length).toBe(antes);
        expect(ruleMatches(prontas, 'Jornal Nacional', 'TV Globo')).toBe(true);
        expect(ruleMatches(prontas, 'Jornal Nacional', 'Record')).toBe(false);
        spy.mockRestore();
    });
});
