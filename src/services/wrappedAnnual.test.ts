// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { shouldNotifyWrapped } from './wrappedAnnual';

describe('shouldNotifyWrapped', () => {
    const dec = new Date(2026, 11, 15); // December 2026
    const jun = new Date(2026, 5, 15);

    it('dispara em dezembro se ainda não notificou este ano', () => {
        expect(shouldNotifyWrapped(dec, null, true)).toBe(true);
        expect(shouldNotifyWrapped(dec, 2025, true)).toBe(true);
    });

    it('não repete no mesmo ano', () => {
        expect(shouldNotifyWrapped(dec, 2026, true)).toBe(false);
    });

    it('só em dezembro', () => {
        expect(shouldNotifyWrapped(jun, null, true)).toBe(false);
    });

    it('exige dados suficientes', () => {
        expect(shouldNotifyWrapped(dec, null, false)).toBe(false);
    });
});

describe('wrappedAnnualService.maybeNotify — idioma', () => {
    it('monta titulo e corpo pelo dicionario, trocando {horas}', async () => {
        vi.resetModules();
        const t = vi.fn((_s: string, k: string) => (k === 'wrappedAnnualBody' ? 'watched {horas}h' : `T:${k}`));
        vi.doMock('./languageService', () => ({ languageService: { t } }));
        vi.doMock('./usageStatsService', () => ({ usageStatsService: { getStats: () => ({}) } }));
        vi.doMock('./wrappedHelpers', () => ({ buildWrapped: () => ({ empty: false, totalHours: 12.5 }) }));
        localStorage.clear();
        const { wrappedAnnualService } = await import('./wrappedAnnual');
        const r = wrappedAnnualService.maybeNotify(new Date(2026, 11, 20));
        expect(r?.title).toBe('T:wrappedAnnualTitle');
        expect(r?.message).toBe('watched 12.5h');
        expect(t).toHaveBeenCalledWith('notifications', 'wrappedAnnualBody');
        vi.doUnmock('./languageService');
    });
});
