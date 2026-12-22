import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// epgService is pulled in at module load; stub so importing the test target is
// side-effect free. pruneOldResults never calls it; startTest does.
vi.mock('./epgService', () => ({
    epgService: {
        getOpenEpgPortugalId: vi.fn(),
        getOpenEpgArgentinaId: vi.fn(),
        getOpenEpgUSAId: vi.fn(),
        getMiTVSlug: vi.fn(),
        fetchChannelEPG: vi.fn()
    }
}));

import { epgService } from './epgService';
import epgTestService, { type EpgTestResult } from './epgTestService';
import { languageService } from './languageService';

const KEY = 'epg_test_results';
const DAY = 24 * 60 * 60 * 1000;

function makeResult(timestamp: number): EpgTestResult {
    return {
        working: [{ channel: 'TV A', source: 'src', epgId: 'a', programCount: 5, country: 'BR' }],
        notWorking: [{ channel: 'TV B', source: 'src', epgId: 'b', reason: 'no data', country: 'BR' }],
        summary: { total: 2, working: 1, notWorking: 1 },
        timestamp,
        isPartial: false,
        scannedChannels: ['TV A', 'TV B'],
        lastScannedIndex: 2
    };
}

describe('epgTestService.pruneOldResults', () => {
    beforeEach(() => {
        localStorage.clear();
        // Reset singleton state to idle with no cached result.
        epgTestService.clearCache();
    });

    it('drops a result older than 7 days and resets in-memory state', () => {
        const now = 100 * DAY;
        localStorage.setItem(KEY, JSON.stringify(makeResult(now - 8 * DAY)));

        const removed = epgTestService.pruneOldResults(now);

        expect(removed).toBe(true);
        expect(localStorage.getItem(KEY)).toBeNull();
        // EpgSection reads `.results` / `.lastTestDate` — both cleared.
        expect(epgTestService.results).toBeNull();
        expect(epgTestService.lastTestDate).toBeNull();
    });

    it('keeps a recent result and leaves the read path intact', () => {
        const now = 100 * DAY;
        const fresh = makeResult(now - 1 * DAY);
        localStorage.setItem(KEY, JSON.stringify(fresh));

        const removed = epgTestService.pruneOldResults(now);

        expect(removed).toBe(false);
        // The EpgSection read path (epgTestService.results) still gets valid data.
        const persisted = JSON.parse(localStorage.getItem(KEY)!) as EpgTestResult;
        expect(persisted.working).toHaveLength(1);
        expect(persisted.notWorking).toHaveLength(1);
        expect(persisted.summary.total).toBe(2);
    });

    it('leaves a result without a timestamp alone (legacy)', () => {
        const now = 100 * DAY;
        const noTs = makeResult(now);
        delete (noTs as Partial<EpgTestResult>).timestamp;
        localStorage.setItem(KEY, JSON.stringify(noTs));

        const removed = epgTestService.pruneOldResults(now);

        expect(removed).toBe(false);
        expect(localStorage.getItem(KEY)).not.toBeNull();
    });

    it('is a no-op when there is no cached result', () => {
        expect(epgTestService.pruneOldResults(Date.now())).toBe(false);
    });
});

// O teste de EPG chamava fetchChannelEPG sem o tvg-id e sem o stream_id, e a
// fonte PRIMÁRIA (o EPG do próprio provedor) devolve [] sem nem consultar
// quando os dois faltam — ver a guarda em epgService.fetchFromProvider.
describe('epgTestService.startTest — EPG do provedor', () => {
    beforeEach(() => {
        localStorage.clear();
        epgTestService.clearCache();
        vi.mocked(epgService.getOpenEpgPortugalId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgArgentinaId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgUSAId).mockReturnValue(null);
        vi.mocked(epgService.getMiTVSlug).mockReturnValue('globo');
        // Canal cujo guia SÓ existe no EPG do provedor. O fake repete a
        // pré-condição real de epgService.fetchFromProvider: sem tvg-id E sem
        // stream_id a fonte primária nem chega a ser consultada.
        vi.mocked(epgService.fetchChannelEPG).mockImplementation(
            async (epgChannelId: string, _channelName?: string, streamId?: number) => {
                if (!epgChannelId && streamId === undefined) return [];
                return [{
                    id: 'p1',
                    start: new Date(Date.now() - 600_000).toISOString(),
                    end: new Date(Date.now() + 600_000).toISOString(),
                    title: 'Jornal Nacional',
                    channel_id: 'globo.br'
                }];
            }
        );
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).ipcRenderer = {
            invoke: vi.fn(async () => ({
                success: true,
                data: [{ name: 'BR: Globo', stream_id: 12, epg_channel_id: 'globo.br' }]
            }))
        };
    });

    it('lista como "com guia" o canal atendido pelo EPG do provedor', async () => {
        await epgTestService.startTest('full');

        expect(epgTestService.results?.notWorking.map(c => c.channel)).toEqual([]);
        expect(epgTestService.results?.working.map(c => c.channel)).toEqual(['BR: Globo']);
    });

    // D027: este e o diagnostico que substituiu o antigo epgService.testEPGMappings
    // (removido). A deteccao de fonte Open-EPG (Portugal / Argentina / USA) que ele
    // fazia vive aqui — cada ramo precisa continuar chegando ao resultado da tela.
    it('marca a fonte Open-EPG certa (PT / AR / USA) e o id de cada canal', async () => {
        vi.mocked(epgService.getOpenEpgPortugalId).mockImplementation(n => (n === 'Canal Um' ? 'um.pt' : null));
        vi.mocked(epgService.getOpenEpgArgentinaId).mockImplementation(n => (n === 'Canal Dois' ? 'dos.ar' : null));
        vi.mocked(epgService.getOpenEpgUSAId).mockImplementation(n => (n === 'Canal Tres' ? 'three.us' : null));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).ipcRenderer = {
            invoke: vi.fn(async () => ({
                success: true,
                data: ['Canal Um', 'Canal Dois', 'Canal Tres', 'Canal Quatro']
                    .map((name, i) => ({ name, stream_id: i + 1, epg_channel_id: '' }))
            }))
        };

        await epgTestService.startTest('full');

        const porCanal = Object.fromEntries(
            (epgTestService.results?.working ?? []).map(c => [c.channel, [c.source, c.epgId, c.country]])
        );
        expect(porCanal).toEqual({
            'Canal Um': ['Open-EPG Portugal', 'um.pt', 'PT'],
            'Canal Dois': ['Open-EPG Argentina', 'dos.ar', 'ARG'],
            'Canal Tres': ['Open-EPG USA', 'three.us', 'US'],
            'Canal Quatro': ['mi.tv / meuguia.tv', 'globo', 'BR']
        });
        expect(epgTestService.results?.notWorking).toEqual([]);
    });
});

// D131: o motivo "sem dados" vinha de um tradutor que as Configuracoes
// INJETAVAM no servico (setTranslateFunction). Sem a injecao, o servico caia
// num mapa proprio cravado em portugues. O servico e modulo do renderer: le o
// idioma direto do languageService, sem depender de tela nenhuma ter montado.
describe('epgTestService.startTest — idioma do motivo "sem dados"', () => {
    beforeEach(() => {
        localStorage.clear();
        epgTestService.clearCache();
        vi.mocked(epgService.getOpenEpgPortugalId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgArgentinaId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgUSAId).mockReturnValue(null);
        vi.mocked(epgService.getMiTVSlug).mockReturnValue('globo');
        // Nenhuma fonte tem guia para o canal: ele cai em "sem dados".
        vi.mocked(epgService.fetchChannelEPG).mockResolvedValue([]);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).ipcRenderer = {
            invoke: vi.fn(async () => ({
                success: true,
                data: [{ name: 'BR: Globo', stream_id: 12, epg_channel_id: 'globo.br' }]
            }))
        };
    });

    afterEach(() => {
        languageService.setLanguage('pt');
    });

    async function trocarIdioma(lang: 'en' | 'es', esperado: string) {
        languageService.setLanguage(lang);
        // O dicionario en/es chega por import() preguicoso: espera a CONDICAO.
        await vi.waitFor(
            () => expect(languageService.t('epg', 'noEpgData')).toBe(esperado),
            { timeout: 5000 }
        );
    }

    it('escreve o motivo em ingles sem nenhuma tela ter injetado tradutor', async () => {
        await trocarIdioma('en', 'No EPG data');

        await epgTestService.startTest('full');

        expect(epgTestService.results?.notWorking.map(c => [c.channel, c.reason])).toEqual([
            ['BR: Globo', 'No EPG data']
        ]);
    });

    it('segue o idioma escolhido tambem em espanhol', async () => {
        await trocarIdioma('es', 'Sin datos de EPG');

        await epgTestService.startTest('full');

        expect(epgTestService.results?.notWorking.map(c => c.reason)).toEqual(['Sin datos de EPG']);
    });

    it('em portugues continua "Sem dados no EPG"', async () => {
        languageService.setLanguage('pt');

        await epgTestService.startTest('full');

        expect(epgTestService.results?.notWorking.map(c => c.reason)).toEqual(['Sem dados no EPG']);
    });
});

// N139: o teste rodava um canal por vez e refazia filter/includes/findIndex por
// canal. Agora testa 3 por vez (teto, p/ nao estourar conexoes do provedor),
// mantendo a ordem da lista e o resultado de cada canal.
describe('epgTestService.startTest — paralelismo baixo e ordem estavel', () => {
    beforeEach(() => {
        localStorage.clear();
        epgTestService.clearCache();
        vi.mocked(epgService.getOpenEpgPortugalId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgArgentinaId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgUSAId).mockReturnValue(null);
        vi.mocked(epgService.getMiTVSlug).mockReturnValue('x');
    });

    it('nunca passa de 3 consultas ao mesmo tempo e guarda todos, na ordem', async () => {
        let emVoo = 0;
        let pico = 0;
        vi.mocked(epgService.fetchChannelEPG).mockImplementation(async (_id: string, nome?: string) => {
            emVoo += 1;
            pico = Math.max(pico, emVoo);
            await new Promise(r => setTimeout(r, 2));
            emVoo -= 1;
            // canais pares tem guia, impares nao
            return Number(nome?.replace('C', '')) % 2 === 0
                ? [{ id: 'p', start: '', end: '', title: 't', channel_id: 'c' }]
                : [];
        });
        const nomes = Array.from({ length: 10 }, (_, i) => `C${i}`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).ipcRenderer = {
            invoke: vi.fn(async () => ({
                success: true,
                data: nomes.map((name, i) => ({ name, stream_id: i + 1, epg_channel_id: '' }))
            }))
        };

        await epgTestService.startTest('full');

        expect(pico).toBeGreaterThan(1);
        expect(pico).toBeLessThanOrEqual(3);
        expect(epgTestService.results?.working.map(c => c.channel)).toEqual(['C0', 'C2', 'C4', 'C6', 'C8']);
        expect(epgTestService.results?.notWorking.map(c => c.channel)).toEqual(['C1', 'C3', 'C5', 'C7', 'C9']);
        expect(epgTestService.results?.scannedChannels).toEqual(nomes);
        expect(epgTestService.results?.lastScannedIndex).toBe(10);
        expect(epgTestService.results?.summary).toMatchObject({ total: 10, working: 5, notWorking: 5 });
    });
});

// Revisao N139: os modos retryFailed e continue/pausa tambem passam pelos Map/Set.
describe('epgTestService.startTest — retryFailed e pausa', () => {
    const nomes = Array.from({ length: 8 }, (_, i) => `C${i}`);
    function canais() {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).ipcRenderer = {
            invoke: vi.fn(async () => ({
                success: true,
                data: nomes.map((name, i) => ({ name, stream_id: i + 1, epg_channel_id: '' }))
            }))
        };
    }
    const comGuia = [{ id: 'p', start: '', end: '', title: 't', channel_id: 'c' }];

    beforeEach(() => {
        localStorage.clear();
        epgTestService.clearCache();
        vi.mocked(epgService.getOpenEpgPortugalId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgArgentinaId).mockReturnValue(null);
        vi.mocked(epgService.getOpenEpgUSAId).mockReturnValue(null);
        vi.mocked(epgService.getMiTVSlug).mockReturnValue('x');
        canais();
    });

    it('retryFailed move o canal que passou a ter guia de notWorking para working, sem duplicar', async () => {
        vi.mocked(epgService.fetchChannelEPG).mockImplementation(async (_id: string, nome?: string) =>
            nome === 'C1' || nome === 'C2' ? [] : comGuia);
        await epgTestService.startTest('full');
        expect(epgTestService.results?.notWorking.map(c => c.channel)).toEqual(['C1', 'C2']);

        vi.mocked(epgService.fetchChannelEPG).mockImplementation(async (_id: string, nome?: string) =>
            nome === 'C2' ? [] : comGuia);
        await epgTestService.startTest('retryFailed');

        const r = epgTestService.results!;
        expect(r.notWorking.map(c => c.channel)).toEqual(['C2']);
        expect(r.working.map(c => c.channel)).toEqual(['C0', 'C3', 'C4', 'C5', 'C6', 'C7', 'C1']);
        expect(r.summary).toMatchObject({ total: 8, working: 7, notWorking: 1 });
    });

    it('novo teste completo move para notWorking o canal que perdeu o guia, sem duplicar', async () => {
        vi.mocked(epgService.fetchChannelEPG).mockImplementation(async () => comGuia);
        await epgTestService.startTest('full');
        expect(epgTestService.results?.working).toHaveLength(8);

        vi.mocked(epgService.fetchChannelEPG).mockImplementation(async (_id: string, nome?: string) =>
            nome === 'C0' ? [] : comGuia);
        await epgTestService.startTest('full');

        const r = epgTestService.results!;
        expect(r.notWorking.map(c => c.channel)).toEqual(['C0']);
        expect(r.working.map(c => c.channel)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7']);
        expect(r.summary).toMatchObject({ working: 7, notWorking: 1 });
    });

    it('pausa entre lotes guarda resultado parcial e continue termina o que faltou', async () => {
        let chamadas = 0;
        vi.mocked(epgService.fetchChannelEPG).mockImplementation(async () => {
            chamadas += 1;
            if (chamadas === 3) epgTestService.pause();
            return comGuia;
        });
        await epgTestService.startTest('full');

        expect(epgTestService.status).toBe('paused');
        const parcial = epgTestService.results!;
        expect(parcial.isPartial).toBe(true);
        expect(parcial.scannedChannels).toEqual(['C0', 'C1', 'C2']);
        expect(parcial.lastScannedIndex).toBe(3);

        await epgTestService.startTest('continue');

        const r = epgTestService.results!;
        expect(r.isPartial).toBe(false);
        expect(r.working.map(c => c.channel)).toEqual(nomes);
        expect(r.scannedChannels).toEqual(nomes);
        expect(chamadas).toBe(8);
    });
});
