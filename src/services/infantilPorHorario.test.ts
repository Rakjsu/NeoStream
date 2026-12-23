import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { entrarNoInfantilPorHorario } from './infantilPorHorario';
import { profileService } from './profileService';
import { setAutoKidsHours } from './watchLimitsService';

/** 18h10 cai na janela 18-20; 17h50, não. */
const NO_HORARIO = new Date(2026, 11, 22, 18, 10);
const ANTES = new Date(2026, 11, 22, 17, 50);

let invoke: ReturnType<typeof vi.fn>;
let send: ReturnType<typeof vi.fn>;

function semear(ativo: string | null): void {
    const base = { avatar: '👤', watchLater: [], continueWatching: [], createdAt: '2026-01-01', lastUsed: '2026-01-01' };
    localStorage.setItem('neostream_profiles', JSON.stringify({
        profiles: [
            { ...base, id: 'adulto', name: 'Adulto', isKids: false },
            { ...base, id: 'crianca', name: 'Criança', isKids: true },
        ],
        activeProfileId: ativo,
    }));
}

beforeEach(() => {
    localStorage.clear();
    invoke = vi.fn(async () => true);
    send = vi.fn();
    (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke, send, on: vi.fn(), off: vi.fn() };
    semear('adulto');
    setAutoKidsHours({ start: 18, end: 20 });
});

afterEach(() => { window.location.hash = ''; });

describe('infantil por horário', () => {
    it('na janela principal, dentro do horário, entra no perfil infantil', () => {
        entrarNoInfantilPorHorario(NO_HORARIO);
        expect(profileService.getActiveProfile()?.id).toBe('crianca');
    });

    it('fora do horário ou desligado, não troca', () => {
        entrarNoInfantilPorHorario(ANTES);
        expect(profileService.getActiveProfile()?.id).toBe('adulto');
        setAutoKidsHours(null);
        entrarNoInfantilPorHorario(NO_HORARIO);
        expect(profileService.getActiveProfile()?.id).toBe('adulto');
    });

    it.each(['#/pip?data=abc', '#/multiview?initial=3'])('na janela %s: não troca o perfil nem se fecha sozinha', (hash) => {
        window.location.hash = hash;
        entrarNoInfantilPorHorario(NO_HORARIO);
        expect(profileService.getActiveProfile()?.id).toBe('adulto');
        expect(invoke).not.toHaveBeenCalled();
        // Nem conta ao celular que o perfil mudou.
        expect(send).not.toHaveBeenCalled();
    });
});
