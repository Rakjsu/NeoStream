import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { appNotificationService, textoDaNotificacao } from './episodeNotificationService';
import { languageService } from './languageService';

/**
 * N156 — a notificacao guardava o texto ja traduzido: trocar o idioma nao
 * mudava o painel. Agora guarda a chave + parametros e o texto sai na hora de
 * exibir. As ja salvas no formato antigo (texto pronto) continuam aparecendo.
 */

async function esperarAte(cond: () => boolean) {
    for (let i = 0; i < 200 && !cond(); i++) await new Promise(r => setTimeout(r, 5));
    if (!cond()) throw new Error('esperei demais');
}

beforeEach(() => {
    localStorage.clear();
    languageService.setLanguage('pt');
});
afterEach(() => languageService.setLanguage('pt'));

describe('notificacao no idioma de quando e exibida', () => {
    it('download salvo em portugues aparece em ingles depois de trocar o idioma', async () => {
        const n = appNotificationService.addDownloadNotification('complete', 'Filme Teste', 'movie');
        expect(n.message).toBe('"Filme Teste" est\u00e1 dispon\u00edvel offline!');

        languageService.setLanguage('en');
        await esperarAte(() => languageService.t('notifications', 'downloadCompleteBody').startsWith('"{name}" is'));

        const salva = appNotificationService.getNotifications()[0];
        const texto = textoDaNotificacao(salva);
        expect(texto.message).toBe('"Filme Teste" is available offline!');
        expect(texto.title.startsWith('\u2705 ')).toBe(true);
        expect(texto.title).not.toContain('Conclu');
    });

    it('notificacao no formato antigo (texto pronto) continua aparecendo como esta', () => {
        const antiga = { title: 'T\u00edtulo antigo', message: 'Corpo antigo' };
        expect(textoDaNotificacao(antiga)).toEqual(antiga);
    });

    it('parametros com $ no nome nao quebram o texto', () => {
        const t = () => '{name}: {count} novos';
        expect(textoDaNotificacao(
            { title: '', message: '', i18n: { titleKey: 'x', messageKey: 'y', params: { name: "A$&B", count: 2 } } },
            t
        ).message).toBe('A$&B: 2 novos');
    });
});
