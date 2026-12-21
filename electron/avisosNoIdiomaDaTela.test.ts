/**
 * Avisos de gravacao agendada e da Retrospectiva anual no idioma da tela (N032).
 *
 * Os 5 textos estavam fixos em portugues dentro dos servicos. Guarda estrutural
 * (le a fonte; src/ nao tem tipos do Node): os servicos pegam o texto do
 * dicionario (secao notifications) e as 3 linguas tem as 5 chaves.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ler = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf-8');
const CHAVES = ['scheduledRecStartedTitle', 'scheduledRecFailedTitle', 'scheduledRecDoneTitle', 'wrappedAnnualTitle', 'wrappedAnnualBody'];

describe('N032 — avisos no idioma da tela', () => {
    it('gravacao agendada nao tem titulo de aviso fixo em portugues', () => {
        const src = ler('src/services/scheduledRecordingService.ts');
        expect(src).not.toMatch(/title:\s*'[^']*Gravação/);
        expect(src).not.toMatch(/title:\s*'[^']*Falha/);
        for (const k of CHAVES.slice(0, 3)) expect(src).toContain(`'${k}'`);
    });

    it('retrospectiva anual nao tem texto fixo em portugues', () => {
        const src = ler('src/services/wrappedAnnual.ts');
        expect(src).not.toContain('Sua Retrospectiva');
        expect(src).not.toContain('Você assistiu');
        expect(src).toContain("'wrappedAnnualTitle'");
        expect(src).toContain("'wrappedAnnualBody'");
    });

    it.each(['pt', 'en', 'es'])('%s tem as 5 chaves em notifications (com {horas} no corpo)', (l) => {
        const n = JSON.parse(ler(`src/locales/ui/${l}.json`)).notifications;
        for (const k of CHAVES) expect(typeof n[k]).toBe('string');
        expect(n.wrappedAnnualBody).toContain('{horas}');
    });
});
