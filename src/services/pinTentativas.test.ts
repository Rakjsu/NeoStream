import { describe, it, expect, beforeEach } from 'vitest';
import {
    bloqueioRestanteMs, registrarFalhaPin, registrarAcertoPin, textoErroPin,
    PIN_FALHAS_ATE_BLOQUEAR, PIN_ESPERAS_MS,
} from './pinTentativas';
import { parentalService } from './parentalService';
import { profileService } from './profileService';

const T0 = 1_000_000;

function falhar(escopo: string, vezes: number, agora = T0) {
    for (let i = 0; i < vezes; i++) registrarFalhaPin(escopo, agora);
}

describe('limite de tentativas de PIN', () => {
    beforeEach(() => localStorage.clear());

    it('4 erros ainda deixam tentar; o 5o bloqueia por 30 s', () => {
        falhar('parental', PIN_FALHAS_ATE_BLOQUEAR - 1);
        expect(bloqueioRestanteMs('parental', T0)).toBe(0);
        registrarFalhaPin('parental', T0);
        expect(bloqueioRestanteMs('parental', T0)).toBe(30_000);
        expect(bloqueioRestanteMs('parental', T0 + 30_000)).toBe(0);
    });

    it('o tempo cresce: 30 s, 1 min, 5 min (e fica em 5 min)', () => {
        falhar('parental', 5);
        expect(bloqueioRestanteMs('parental', T0)).toBe(PIN_ESPERAS_MS[0]);
        registrarFalhaPin('parental', T0 + 40_000);
        expect(bloqueioRestanteMs('parental', T0 + 40_000)).toBe(PIN_ESPERAS_MS[1]);
        registrarFalhaPin('parental', T0 + 200_000);
        expect(bloqueioRestanteMs('parental', T0 + 200_000)).toBe(PIN_ESPERAS_MS[2]);
        registrarFalhaPin('parental', T0 + 600_000);
        expect(bloqueioRestanteMs('parental', T0 + 600_000)).toBe(PIN_ESPERAS_MS[2]);
    });

    it('sobrevive a reabrir o app (esta no localStorage) e acertar zera', () => {
        falhar('perfil:a', 5);
        expect(localStorage.getItem('pinLockState')).toContain('perfil:a');
        expect(bloqueioRestanteMs('perfil:a', T0 + 1000)).toBe(29_000);
        registrarAcertoPin('perfil:a');
        expect(bloqueioRestanteMs('perfil:a', T0)).toBe(0);
        expect(localStorage.getItem('pinLockState')).toBeNull();
    });

    it('cada perfil tem o proprio contador', () => {
        falhar('perfil:a', 5);
        expect(bloqueioRestanteMs('perfil:b', T0)).toBe(0);
    });

    it('relogio voltou para tras: nunca trava por mais que a espera', () => {
        falhar('parental', 5);
        // PC voltou 1 dia: ate - agora seria enorme.
        expect(bloqueioRestanteMs('parental', T0 - 86_400_000)).toBe(30_000);
    });

    it('estado salvo corrompido nao trava nem quebra', () => {
        localStorage.setItem('pinLockState', '{lixo');
        expect(bloqueioRestanteMs('parental', T0)).toBe(0);
        localStorage.setItem('pinLockState', JSON.stringify({ parental: { falhas: 'x', ate: 'y', espera: null } }));
        expect(bloqueioRestanteMs('parental', T0)).toBe(0);
    });

    it('texto da tela: aviso com o tempo quando bloqueado, o texto padrao quando nao', () => {
        const modelo = 'Tente em {tempo}.';
        expect(textoErroPin('parental', modelo, 'PIN incorreto', T0)).toBe('PIN incorreto');
        falhar('parental', 5);
        expect(textoErroPin('parental', modelo, 'PIN incorreto', T0)).toBe('Tente em 30 s.');
        registrarFalhaPin('parental', T0 + 40_000);
        expect(textoErroPin('parental', modelo, 'PIN incorreto', T0 + 40_000)).toBe('Tente em 1 min.');
    });
});

describe('verifyPin respeita o bloqueio', () => {
    beforeEach(() => {
        localStorage.clear();
        parentalService.setConfig({ enabled: false, pinHash: null, pinSalt: null, maxRating: '18', blockAdultCategories: true });
    });

    it('parental: apos 5 erros nem o PIN certo abre; acertar antes zera o contador', async () => {
        await parentalService.setPin('1234');
        for (let i = 0; i < 4; i++) expect(await parentalService.verifyPin('0000')).toBe(false);
        expect(await parentalService.verifyPin('1234')).toBe(true); // zera
        for (let i = 0; i < 5; i++) expect(await parentalService.verifyPin('0000')).toBe(false);
        expect(await parentalService.verifyPin('1234')).toBe(false); // bloqueado
        expect(bloqueioRestanteMs('parental')).toBeGreaterThan(0);
    });

    it('perfil: apos 5 erros o PIN certo e recusado enquanto durar o bloqueio', async () => {
        const perfil = await profileService.createProfile({ name: 'Ana', avatar: '🦊', pin: '1234' });
        expect(perfil).not.toBeNull();
        const id = perfil!.id;
        for (let i = 0; i < 5; i++) expect(await profileService.verifyPin(id, '0000')).toBe(false);
        expect(await profileService.verifyPin(id, '1234')).toBe(false);
        // Passada a espera (simulada no estado salvo), volta a abrir.
        localStorage.setItem('pinLockState', JSON.stringify({ [`perfil:${id}`]: { falhas: 5, ate: Date.now() - 1, espera: 30_000 } }));
        expect(await profileService.verifyPin(id, '1234')).toBe(true);
        expect(bloqueioRestanteMs(`perfil:${id}`)).toBe(0);
    });
});
