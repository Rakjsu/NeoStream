import { describe, it, expect } from 'vitest';
import { formatClock, formatTime } from './videoHelpers';

describe('formatClock (#N103)', () => {
    it('formata m:ss e h:mm:ss', () => {
        expect(formatClock(0)).toBe('0:00');
        expect(formatClock(65)).toBe('1:05');
        expect(formatClock(59.9)).toBe('0:59');
        expect(formatClock(3600)).toBe('1:00:00');
        expect(formatClock(3725.4)).toBe('1:02:05');
    });

    it('NaN, Infinity, negativo e ausente caem no texto vazio', () => {
        for (const v of [NaN, Infinity, -Infinity, -5, null, undefined]) {
            expect(formatClock(v)).toBe('0:00');
            expect(formatClock(v, { vazio: '--:--' })).toBe('--:--');
        }
    });

    it('formatTime segue o padrao 0:00', () => {
        expect(formatTime(NaN)).toBe('0:00');
        expect(formatTime(125)).toBe('2:05');
    });
});
