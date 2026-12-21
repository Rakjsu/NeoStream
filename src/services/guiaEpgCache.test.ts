import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const fetchChannelEPG = vi.fn();
vi.mock('./epgService', () => ({ epgService: { fetchChannelEPG: (...a: unknown[]) => fetchChannelEPG(...a) } }));

import {
    _resetGuiaEpgCacheParaTeste, epgEmCache, loadChannelEpg, snapshotEpgCache,
    EPG_FALHA_TTL_MS, MAX_EPG_CACHE,
} from './guiaEpgCache';

const prog = (t: string) => [{ id: t, start: 's', end: 'e', title: t, channel_id: 'c' }];
const canal = (id: number, name = `Canal ${id}`) => ({ name, epg_channel_id: '', stream_id: id });

describe('guiaEpgCache', () => {
    beforeEach(() => { _resetGuiaEpgCacheParaTeste(); fetchChannelEPG.mockReset(); vi.useFakeTimers(); });
    afterEach(() => vi.useRealTimers());

    it('canais com o mesmo nome e stream_id diferente não dividem entrada', async () => {
        fetchChannelEPG.mockImplementation(async (_e: string, _n: string, id: number) => prog(`p${id}`));
        const a = await loadChannelEpg(canal(1, 'Globo'));
        const b = await loadChannelEpg(canal(2, 'Globo'));
        expect(a[0].title).toBe('p1');
        expect(b[0].title).toBe('p2');
        expect(epgEmCache(canal(1))?.[0].title).toBe('p1');
    });

    it('falha não vira "sem programação" para sempre: tenta de novo depois do TTL', async () => {
        fetchChannelEPG.mockRejectedValueOnce(new Error('rede'));
        expect(await loadChannelEpg(canal(1))).toEqual([]);
        // dentro do TTL a falha é lembrada (não martela o provedor)
        await loadChannelEpg(canal(1));
        expect(fetchChannelEPG).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(EPG_FALHA_TTL_MS + 1000);
        expect(epgEmCache(canal(1))).toBeUndefined();
        fetchChannelEPG.mockResolvedValueOnce(prog('ok'));
        expect((await loadChannelEpg(canal(1)))[0].title).toBe('ok');
        expect(fetchChannelEPG).toHaveBeenCalledTimes(2);
    });

    it('falha não aparece na busca do guia', async () => {
        fetchChannelEPG.mockRejectedValueOnce(new Error('x'));
        await loadChannelEpg(canal(1));
        expect(snapshotEpgCache().size).toBe(0);
    });

    it('EPG bom também vence (idade padrão)', async () => {
        fetchChannelEPG.mockResolvedValue(prog('a'));
        await loadChannelEpg(canal(1));
        vi.advanceTimersByTime(31 * 60 * 1000);
        expect(epgEmCache(canal(1))).toBeUndefined();
    });

    it('tem teto: passou de MAX_EPG_CACHE sai o menos usado', async () => {
        fetchChannelEPG.mockResolvedValue(prog('a'));
        for (let i = 1; i <= MAX_EPG_CACHE + 1; i++) await loadChannelEpg(canal(i));
        expect(epgEmCache(canal(1))).toBeUndefined();
        expect(epgEmCache(canal(MAX_EPG_CACHE + 1))).toBeDefined();
        expect(snapshotEpgCache().size).toBe(MAX_EPG_CACHE);
    });

    it('canal relido conta como usado: o que sai é o parado há mais tempo', async () => {
        fetchChannelEPG.mockResolvedValue(prog('a'));
        for (let i = 1; i <= MAX_EPG_CACHE; i++) await loadChannelEpg(canal(i));
        await loadChannelEpg(canal(1)); // acerto no cache renova a posição
        await loadChannelEpg(canal(MAX_EPG_CACHE + 1));
        expect(epgEmCache(canal(1))).toBeDefined();
        expect(epgEmCache(canal(2))).toBeUndefined();
    });
});
