import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { appNotificationService } from './episodeNotificationService';
import { scheduledRecordingService, scheduleId, type ScheduledRecording } from './scheduledRecordingService';
import { watchProgressService, type SeriesProgress } from './watchProgressService';
import { parentalService } from './parentalService';

/**
 * 🔒 Avisos (sino, toast e notificação nativa) respeitam o filtro do perfil ATIVO.
 *
 * Os dois serviços moram fora das telas e só guardam id e nome: o sino e o toast
 * de episódio novo avisavam de série que o perfil não pode ver, e a gravação
 * agendada (que grava para todos os perfis, e deve continuar) avisava título e
 * canal no sino do perfil que não pode ver o canal.
 *
 * Os serviços são os REAIS, com o portão real (categorias adultas, filtro do
 * catálogo, portão de canais). Só o IPC do main é dublê.
 */

const invoke = vi.fn();
const ESPERA = { timeout: 5000 };

const SERIE_LIVRE = { series_id: 1, name: 'Serie Livre', category_id: '10' };
const SERIE_ADULTA = { series_id: 2, name: 'Serie Adulta', category_id: '20' };
const CATEGORIAS_DE_SERIE = [
    { category_id: '10', category_name: 'Comedia' },
    { category_id: '20', category_name: 'Adultos +18' },
];
const CANAIS = [
    { stream_id: 100, category_id: '1', name: 'Canal Livre' },
    { stream_id: 200, category_id: '2', name: 'Canal Adulto' },
];
const CATEGORIAS_DE_CANAL = [
    { category_id: '1', category_name: 'Infantil' },
    { category_id: '2', category_name: 'Adultos XXX' },
];

function perfilAtivo(kids: boolean) {
    localStorage.setItem('neostream_profiles', JSON.stringify({
        profiles: [{ id: 'p', name: 'P', avatar: '🙂', isKids: kids, createdAt: 0 }],
        activeProfileId: 'p',
    }));
}

let totais = { seasons: 1, episodes: 2 };
let catalogoDeSeriesOk = true;

function ipc() {
    invoke.mockImplementation(async (canal: string, args?: { seriesId?: string }) => {
        switch (canal) {
            case 'series:get-info': {
                void args;
                return {
                    success: true,
                    info: { episodes: { '1': Array.from({ length: totais.episodes }, (_, i) => ({ id: i })) }, info: { cover: '' } },
                };
            }
            case 'streams:get-series':
                return catalogoDeSeriesOk ? { success: true, data: [SERIE_LIVRE, SERIE_ADULTA] } : { success: false };
            case 'categories:get-series': return { success: true, data: CATEGORIAS_DE_SERIE };
            case 'categories:get-vod': return { success: true, data: [] };
            case 'streams:get-live': return { success: true, data: CANAIS };
            case 'categories:get-live': return { success: true, data: CATEGORIAS_DE_CANAL };
            case 'dvr:active': return { success: true, recordings: [] };
            case 'dvr:disk-free': return { success: false };
            case 'streams:get-live-url': return { success: true, url: 'http://x/live.ts' };
            case 'dvr:start': return { success: true, id: 'rec_1' };
            default: return { success: true };
        }
    });
}

const chamadas = (canal: string) => invoke.mock.calls.filter(c => c[0] === canal);
const doTipo = (tipo: string) => appNotificationService.getNotifications().filter(n => n.type === tipo);

beforeEach(() => {
    localStorage.clear();
    invoke.mockReset();
    totais = { seasons: 1, episodes: 2 };
    catalogoDeSeriesOk = true;
    (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn() };
    parentalService.setConfig({ enabled: false, blockAdultCategories: true });
    ipc();
    const progresso = (s: { series_id: number; name: string }): SeriesProgress => ({
        seriesId: String(s.series_id), seriesName: s.name, lastWatchedSeason: 1, lastWatchedEpisode: 1,
        lastWatchedAt: 1, episodeCount: 2, completedCount: 1,
    });
    vi.spyOn(watchProgressService, 'getContinueWatching').mockReturnValue(new Map([
        ['1', progresso(SERIE_LIVRE)], ['2', progresso(SERIE_ADULTA)],
    ]));
});

afterEach(() => {
    parentalService.setConfig({ enabled: false, blockAdultCategories: true });
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
});

/** Roda a checagem duas vezes: a 1ª aprende o total, a 2ª vê o episódio novo. */
async function checarComEpisodioNovo() {
    await appNotificationService.checkForNewEpisodes();
    totais = { seasons: 1, episodes: 3 };
    return appNotificationService.checkForNewEpisodes();
}

describe('sino e toast de episódio novo', () => {
    it('com parental valendo, a série adulta não avisa (nem no toast) e a livre avisa', async () => {
        perfilAtivo(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true });

        const novas = await checarComEpisodioNovo();

        expect(novas.map(n => n.meta?.seriesName)).toEqual(['Serie Livre']);
        expect(doTipo('new_episodes').map(n => n.meta?.seriesName)).toEqual(['Serie Livre']);
    });

    it('a série barrada aprende o total: não vira aviso atrasado na rodada seguinte', async () => {
        perfilAtivo(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true });
        await checarComEpisodioNovo();

        const outra = await appNotificationService.checkForNewEpisodes();
        expect(outra).toEqual([]);
    });

    it('catálogo fora do ar com filtro valendo: não avisa e NÃO aprende, para avisar quando voltar', async () => {
        perfilAtivo(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true });
        await appNotificationService.checkForNewEpisodes();
        totais = { seasons: 1, episodes: 3 };

        catalogoDeSeriesOk = false;
        expect(await appNotificationService.checkForNewEpisodes()).toEqual([]);

        catalogoDeSeriesOk = true;
        const depois = await appNotificationService.checkForNewEpisodes();
        expect(depois.map(n => n.meta?.seriesName)).toEqual(['Serie Livre']);
    });

    it('SEM filtro nada muda: as duas avisam e o catálogo nem é consultado', async () => {
        perfilAtivo(false);

        const novas = await checarComEpisodioNovo();

        expect(novas.map(n => n.meta?.seriesName).sort()).toEqual(['Serie Adulta', 'Serie Livre']);
        expect(chamadas('streams:get-series')).toHaveLength(0);
        expect(chamadas('categories:get-series')).toHaveLength(0);
    });
});

describe('gravação agendada: aviso no sino', () => {
    function agendar(streamId: number, canal: string): ScheduledRecording {
        const startIso = new Date(Date.now() - 60_000).toISOString();
        const rec: ScheduledRecording = {
            channelName: canal, streamId, title: 'Jogo', startIso,
            endIso: new Date(Date.now() + 3600_000).toISOString(),
            id: scheduleId(canal, startIso),
        };
        localStorage.setItem('scheduled_recordings_p', JSON.stringify([rec]));
        return rec;
    }
    afterEach(() => {
        localStorage.clear();
    });

    it('canal que o perfil ativo não pode ver: grava, mas não avisa com título e canal', async () => {
        perfilAtivo(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true });
        const rec = agendar(200, 'Canal Adulto');

        scheduledRecordingService.init();
        await vi.waitFor(() => expect(chamadas('dvr:start')).toHaveLength(1), ESPERA);
        // O aviso é assíncrono com filtro valendo: espera a checagem do canal terminar.
        await vi.waitFor(() => expect(chamadas('categories:get-live')).toHaveLength(1), ESPERA);
        await new Promise(r => setTimeout(r, 50));

        expect(doTipo('dvr_recording')).toEqual([]);
        scheduledRecordingService.remove(rec.id);
    });

    it('canal que o perfil pode ver: avisa', async () => {
        perfilAtivo(false);
        parentalService.setConfig({ enabled: true, blockAdultCategories: true });
        const rec = agendar(100, 'Canal Livre');

        scheduledRecordingService.init();
        await vi.waitFor(() => expect(doTipo('dvr_recording')).toHaveLength(1), ESPERA);
        expect(doTipo('dvr_recording')[0].message).toContain('Canal Livre');
        scheduledRecordingService.remove(rec.id);
    });

    it('SEM filtro avisa na hora e não consulta canal nenhum', async () => {
        perfilAtivo(false);
        const rec = agendar(200, 'Canal Adulto');

        scheduledRecordingService.init();
        await vi.waitFor(() => expect(doTipo('dvr_recording')).toHaveLength(1), ESPERA);
        expect(chamadas('categories:get-live')).toHaveLength(0);
        expect(chamadas('streams:get-live')).toHaveLength(0);
        scheduledRecordingService.remove(rec.id);
    });
});
