// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { appNotificationService } from './episodeNotificationService';
import { languageService } from './languageService';

/**
 * N031 — avisos de série nova saíam sempre em português.
 * Aqui a série ganha 1 temporada e 2 episódios e conferimos o texto por idioma.
 */
type Interno = {
    getSeriesToMonitor: () => Promise<unknown>;
    fetchSeriesInfo: () => Promise<unknown>;
    getSeriesData: () => Map<string, unknown>;
    saveSeriesData: () => void;
};

async function rodar(lang: 'pt' | 'en' | 'es', seasons: number, episodes: number, nome = 'Dark') {
    languageService.setLanguage(lang);
    // O dicionário en/es carrega sob demanda: espera chegar.
    await vi.waitFor(() => { if (lang !== 'pt') expect(languageService.t('notifications', 'newSeason')).not.toBe('Nova Temporada'); });
    const s = appNotificationService as unknown as Interno;
    vi.spyOn(s, 'getSeriesToMonitor').mockResolvedValue([{ id: '1', name: nome, poster: '' }]);
    vi.spyOn(s, 'fetchSeriesInfo').mockResolvedValue({ seasons, episodes, poster: '' });
    vi.spyOn(s, 'getSeriesData').mockReturnValue(
        new Map([['1', { lastKnownSeasons: 1, lastKnownEpisodes: 1 }]])
    );
    vi.spyOn(s, 'saveSeriesData').mockImplementation(() => {});
    return appNotificationService.checkForNewEpisodes();
}

describe('notificação de série nova respeita o idioma', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => {
        vi.restoreAllMocks();
        languageService.setLanguage('pt');
    });

    it('inglês: episódios novos', async () => {
        const [n] = await rodar('en', 1, 3);
        expect(n.title).toContain('New Episodes');
        expect(n.message).toBe('Dark: 2 new episodes!');
    });

    it('espanhol: uma temporada nova (singular)', async () => {
        const [n] = await rodar('es', 2, 1);
        expect(n.title).toContain('Nueva Temporada');
        expect(n.message).toBe('Dark: 1 nueva temporada!');
    });

    it('nome de série com {count} não é trocado pelo número', async () => {
        const [n] = await rodar('en', 1, 3, 'A {count} B');
        expect(n.message).toBe('A {count} B: 2 new episodes!');
    });

    it('português continua igual', async () => {
        const [n] = await rodar('pt', 1, 3);
        expect(n.message).toBe('Dark: 2 novos episódios!');
    });
});
