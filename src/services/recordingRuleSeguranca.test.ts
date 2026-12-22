import { describe, it, expect, beforeEach, vi } from 'vitest';
import { recordingRuleService, regraIgnorada, ruleMatches, prepararRegras, padraoPerigoso } from './recordingRuleService';

describe('regras de gravacao: padrao perigoso e compilacao unica', () => {
    beforeEach(() => localStorage.clear());

    it('add recusa padrao longo ou com repeticao aninhada', () => {
        expect(recordingRuleService.add('a'.repeat(101))).toBe(false);
        expect(recordingRuleService.add('(a+)+$')).toBe(false);
        expect(recordingRuleService.add('(.*)*x')).toBe(false);
        expect(recordingRuleService.add('^(Jornal|Novela)')).toBe(true);
        expect(padraoPerigoso('(ab)+')).toBe(false);
    });

    it('regra longa ja salva por versao antiga continua gravando', () => {
        const longa = 'Jornal Nacional|Fantastico|Big Brother|Domingo Espetacular|Programa do Jo|Globo Reporter|Profissao Reporter|Conexao Reporter';
        expect(longa.length).toBeGreaterThan(100);
        localStorage.setItem('recording_rules_v1', JSON.stringify([
            { id: 'a', pattern: longa, createdAt: '2026-01-01' },
        ]));
        const regras = recordingRuleService.list();
        expect(regraIgnorada(regras[0])).toBe(false);
        expect(ruleMatches(regras, 'Globo Reporter especial', 'X')).toBe(true);
        expect(ruleMatches(regras, 'Novela das nove', 'X')).toBe(false);
    });

    it('regra que nao pode valer e apontada como ignorada, sem sumir nem derrubar as outras', () => {
        localStorage.setItem('recording_rules_v1', JSON.stringify([
            { id: 'a', pattern: '(a+)+$', createdAt: '2026-01-01' },
            { id: 'b', pattern: '[quebrada', createdAt: '2026-01-01' },
            { id: 'c', pattern: 'filme', createdAt: '2026-01-01' },
        ]));
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const regras = recordingRuleService.list();
        expect(regras.map(regraIgnorada)).toEqual([true, true, false]);
        expect(ruleMatches(regras, 'aaaa', 'X')).toBe(false);
        expect(ruleMatches(regras, 'Filme', 'X')).toBe(true);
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
