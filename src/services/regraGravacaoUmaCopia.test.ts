/**
 * Regra de gravação automática: UMA cópia por programa, "pular reprises" e
 * "guardar só as últimas N".
 *
 * Fato medido antes da correção: 1 regra sem canal + 1 programa + 4 variantes
 * do canal (SD, HD, FHD, 4K) + 1 reprise = 8 agendamentos.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aplicarRegrasDeGravacao } from './epgVarreduraRegras';
import { recordingRuleService } from './recordingRuleService';
import { scheduledRecordingService } from './scheduledRecordingService';
import {
    ARQUIVOS_KEY,
    HISTORICO_KEY,
    TETO_HISTORICO,
    arquivosDaRegra,
    escolherParaApagar,
    esquecerDoHistorico,
    limparGravacoesDaRegra,
    lerHistorico,
    normalizarManterUltimas,
    registrarArquivoDaRegra,
    registrarNoHistorico
} from './regraGravacaoMemoria';
import { isBackupKey, isSyncKey } from './backupService';
import { resetStorageJsonCache } from './storageJsonCache';
import type { GuiaEpgProgram } from './guiaEpgCache';

const AGORA = Date.parse('2026-12-23T12:00:00Z');
const hora = (h: number) => new Date(AGORA + h * 3_600_000).toISOString();

const prog = (title: string, start: string, description?: string): GuiaEpgProgram => ({
    id: `${title}${start}`, title, start, end: new Date(Date.parse(start) + 3_600_000).toISOString(), channel_id: 'x',
    ...(description ? { description } : {})
});

const canal = (name: string, stream_id: number, epg_channel_id = '') => ({ name, stream_id, epg_channel_id });

function aplicar(canais: ReturnType<typeof canal>[], porCanal: Record<string, GuiaEpgProgram[]>) {
    return aplicarRegrasDeGravacao(canais, nome => porCanal[nome], AGORA);
}

beforeEach(() => {
    localStorage.clear();
    resetStorageJsonCache();
    vi.restoreAllMocks();
    // sem preload: o agendamento só grava no storage, sem armar ffmpeg real
    vi.spyOn(window, 'setTimeout').mockImplementation((() => 0) as unknown as typeof window.setTimeout);
});

const agendados = () => scheduledRecordingService.list();

describe('A) uma cópia por programa', () => {
    it('4 variantes + reprise em outro horário: agenda a melhor variante e a reprise, não 8', () => {
        recordingRuleService.add('Jornal');
        const variantes = ['ESPN SD', 'ESPN HD', 'ESPN FHD', 'ESPN 4K'].map((n, i) => canal(n, i + 1));
        const porCanal: Record<string, GuiaEpgProgram[]> = {};
        for (const c of variantes) porCanal[c.name] = [prog('Jornal Hoje', hora(2)), prog('Jornal Hoje', hora(10))];
        expect(aplicar(variantes, porCanal)).toBe(2);
        const lista = agendados();
        expect(lista.map(s => s.channelName)).toEqual(['ESPN 4K', 'ESPN 4K']);
        expect(lista.map(s => s.startIso).sort()).toEqual([hora(2), hora(10)]);
    });

    it('o resultado não depende da ordem dos canais', () => {
        recordingRuleService.add('Jornal');
        const a = ['ESPN SD', 'ESPN HD', 'ESPN FHD', 'ESPN 4K'].map((n, i) => canal(n, i + 1));
        const porCanal: Record<string, GuiaEpgProgram[]> = {};
        for (const c of a) porCanal[c.name] = [prog('Jornal Hoje', hora(2))];
        aplicar([...a].reverse(), porCanal);
        expect(agendados().map(s => s.channelName)).toEqual(['ESPN 4K']);
    });

    it('grade que chega aos poucos: a HD já agendada impede a 4K de gravar também', () => {
        recordingRuleService.add('Jornal');
        const hd = canal('ESPN HD', 1);
        const uhd = canal('ESPN 4K', 2);
        const porCanal = { 'ESPN HD': [prog('Jornal Hoje', hora(2))], 'ESPN 4K': [prog('Jornal Hoje', hora(2))] };
        expect(aplicar([hd], porCanal)).toBe(1);
        expect(aplicar([hd, uhd], porCanal)).toBe(0);
        expect(agendados().map(s => s.channelName)).toEqual(['ESPN HD']);
    });

    it('agendamento feito à mão numa variante também bloqueia as outras', () => {
        recordingRuleService.add('Jornal');
        scheduledRecordingService.add({ channelName: 'ESPN SD', streamId: 9, title: 'Jornal Hoje', startIso: hora(2), endIso: hora(3) });
        const porCanal = { 'ESPN 4K': [prog('Jornal Hoje', hora(2))] };
        expect(aplicar([canal('ESPN 4K', 2)], porCanal)).toBe(0);
    });

    it('título com acento/caixa diferentes e início a 4 minutos: ainda é o mesmo programa', () => {
        recordingRuleService.add('Nacional');
        const porCanal = {
            'Globo HD': [prog('JORNAL  Nacional', hora(2))],
            'Globo FHD': [prog('Jórnal Nacional', new Date(Date.parse(hora(2)) + 4 * 60_000).toISOString())]
        };
        expect(aplicar([canal('Globo HD', 1), canal('Globo FHD', 2)], porCanal)).toBe(1);
        expect(agendados()[0].channelName).toBe('Globo FHD');
    });

    it('canais irmãos com o mesmo epg_channel_id ou a mesma descrição são o mesmo programa', () => {
        recordingRuleService.add('Futebol');
        const porEpg = {
            'Esporte A': [prog('Futebol ao vivo', hora(2))],
            'Esporte B': [prog('Futebol ao vivo', hora(2))]
        };
        expect(aplicar([canal('Esporte A', 1, 'esp.br'), canal('Esporte B', 2, 'esp.br')], porEpg)).toBe(1);
        localStorage.clear();
        resetStorageJsonCache();
        recordingRuleService.add('Futebol');
        const porDesc = {
            'Esporte A': [prog('Futebol ao vivo', hora(2), 'Clássico de domingo')],
            'Esporte B': [prog('Futebol ao vivo', hora(2), 'clássico  de domingo')]
        };
        expect(aplicar([canal('Esporte A', 1), canal('Esporte B', 2)], porDesc)).toBe(1);
    });

    it('canais diferentes, título genérico igual e sem prova: grava os dois', () => {
        recordingRuleService.add('Futebol');
        const porCanal = {
            'Esporte A': [prog('Futebol ao vivo', hora(2))],
            'Esporte B': [prog('Futebol ao vivo', hora(2))]
        };
        expect(aplicar([canal('Esporte A', 1, 'a'), canal('Esporte B', 2, 'b')], porCanal)).toBe(2);
    });

    it('início a mais de 5 minutos não é o mesmo programa', () => {
        recordingRuleService.add('Jornal');
        const porCanal = {
            'ESPN HD': [prog('Jornal Hoje', hora(2))],
            'ESPN 4K': [prog('Jornal Hoje', new Date(Date.parse(hora(2)) + 6 * 60_000).toISOString())]
        };
        expect(aplicar([canal('ESPN HD', 1), canal('ESPN 4K', 2)], porCanal)).toBe(2);
    });
});

describe('B) pular reprises', () => {
    const jornal = (h: number, desc?: string) => ({ 'Canal Um': [prog('Novela das Nove', hora(h), desc)] });

    it('desligada (padrão e regra antiga): a reprise com a mesma descrição é agendada', () => {
        recordingRuleService.add('Novela');
        aplicar([canal('Canal Um', 1)], { 'Canal Um': [prog('Novela das Nove', hora(2), 'Cap. 10'), prog('Novela das Nove', hora(30), 'Cap. 10')] });
        expect(agendados()).toHaveLength(2);
    });

    it('ligada: a reprise (mesmo título e descrição, em outro horário) fica de fora', () => {
        recordingRuleService.add('Novela', undefined, { pularReprises: true });
        aplicar([canal('Canal Um', 1)], { 'Canal Um': [prog('Novela das Nove', hora(2), 'Cap. 10'), prog('Novela das Nove', hora(30), 'cap. 10')] });
        expect(agendados().map(s => s.startIso)).toEqual([hora(2)]);
    });

    it('ligada: a reprise que aparece numa varredura POSTERIOR e em outro canal também', () => {
        recordingRuleService.add('Novela', undefined, { pularReprises: true });
        aplicar([canal('Canal Um', 1)], jornal(2, 'Cap. 10'));
        aplicar([canal('Canal Dois', 2)], { 'Canal Dois': [prog('Novela das Nove', hora(40), 'Cap. 10')] });
        expect(agendados()).toHaveLength(1);
    });

    it('ligada: emissoras diferentes com o mesmo título e horário gravam as duas, em qualquer ordem', () => {
        const grade = {
            'Globo SP': [prog('Jornal', hora(2), 'Com Fulano')],
            'Record RJ': [prog('Jornal', hora(2), 'Com Sicrano')]
        };
        for (const nomes of [['Globo SP', 'Record RJ'], ['Record RJ', 'Globo SP']]) {
            localStorage.clear();
            resetStorageJsonCache();
            recordingRuleService.add('Jornal', undefined, { pularReprises: true });
            aplicar(nomes.map((n, i) => canal(n, i + 1)), grade);
            expect(agendados().map(s => s.channelName).sort()).toEqual(['Globo SP', 'Record RJ']);
        }
    });

    it('ligada: jornal diário com a descrição sempre igual grava todos os dias', () => {
        recordingRuleService.add('Jornal', undefined, { pularReprises: true });
        const dias = [2, 26, 50, 74].map(h => prog('Jornal Hoje', hora(h), 'Notícias do dia'));
        dias.push(prog('Jornal Hoje', hora(98), 'Notícias do dia'));
        aplicar([canal('Canal Um', 1)], { 'Canal Um': dias.slice(0, 2) });
        aplicar([canal('Canal Um', 1)], { 'Canal Um': dias }); // a varredura de amanhã
        expect(agendados().map(s => s.startIso).sort()).toEqual(dias.map(d => d.start).sort());
    });

    it('ligada: provado que a descrição é fixa, a edição de outro horário também grava', () => {
        recordingRuleService.add('Jornal', undefined, { pularReprises: true });
        const texto = 'Notícias do dia';
        aplicar([canal('Canal Um', 1)], { 'Canal Um': [2, 9, 26, 33, 50, 57].map(h => prog('Jornal Hoje', hora(h), texto)) });
        // Nos 2 primeiros dias a da tarde parece reprise; o texto que volta pela 2ª vez no mesmo horário desfaz a dúvida.
        expect(agendados().map(s => s.startIso).sort()).toEqual([hora(2), hora(26), hora(50), hora(57)]);
    });

    it('ligada: a repetição de 24 h não libera as outras reprises do mesmo episódio', () => {
        recordingRuleService.add('Série', undefined, { pularReprises: true });
        const texto = 'Sinopse só deste episódio';
        aplicar([canal('Canal Um', 1)], { 'Canal Um': [2, 26, 33, 57].map(h => prog('Série X', hora(h), texto)) });
        expect(agendados().map(s => s.startIso).sort()).toEqual([hora(2), hora(26)]);
    });

    it('ligada: sem descrição não há prova de reprise, grava', () => {
        recordingRuleService.add('Novela', undefined, { pularReprises: true });
        aplicar([canal('Canal Um', 1)], { 'Canal Um': [prog('Novela das Nove', hora(2)), prog('Novela das Nove', hora(30))] });
        expect(agendados()).toHaveLength(2);
    });

    it('ligada: capítulo novo (descrição diferente) grava', () => {
        recordingRuleService.add('Novela', undefined, { pularReprises: true });
        aplicar([canal('Canal Um', 1)], { 'Canal Um': [prog('Novela das Nove', hora(2), 'Cap. 10'), prog('Novela das Nove', hora(26), 'Cap. 11')] });
        expect(agendados()).toHaveLength(2);
    });

    it('ligada: agendamento cancelado à mão não volta sozinho na varredura seguinte', () => {
        recordingRuleService.add('Novela', undefined, { pularReprises: true });
        const grade = jornal(2);
        aplicar([canal('Canal Um', 1)], grade);
        scheduledRecordingService.remove(agendados()[0].id);
        expect(aplicar([canal('Canal Um', 1)], grade)).toBe(0);
        expect(agendados()).toHaveLength(0);
    });

    it('o histórico é por regra: outra regra, sem a opção, grava a reprise', () => {
        recordingRuleService.add('Novela das Nove', undefined, { pularReprises: true });
        recordingRuleService.add('Novela$');
        const id2 = recordingRuleService.list()[1].id;
        expect(lerHistorico(id2, AGORA).size).toBe(0);
    });

    it('histórico tem teto de tamanho e de idade', () => {
        const dia = 86_400_000;
        registrarNoHistorico('r', Array.from({ length: TETO_HISTORICO + 50 }, (_, i) => `k${i}`), AGORA);
        expect(JSON.parse(localStorage.getItem(HISTORICO_KEY) ?? '{}').r).toHaveLength(TETO_HISTORICO);
        registrarNoHistorico('velho', ['antigo'], AGORA - 100 * dia);
        expect(lerHistorico('velho', AGORA).has('antigo')).toBe(false);
    });
});

describe('C) guardar só as últimas N', () => {
    const arq = (nome: string, mtimeMs: number, extra: object = {}) => ({ path: `C:\\Videos\\Gravacoes\\${nome}.ts`, mtimeMs, sizeBytes: 100, ...extra });

    it('normaliza N: vazio, zero, negativo, decimal e texto = todas', () => {
        expect(normalizarManterUltimas('')).toBeUndefined();
        expect(normalizarManterUltimas(0)).toBeUndefined();
        expect(normalizarManterUltimas(-3)).toBeUndefined();
        expect(normalizarManterUltimas('abc')).toBeUndefined();
        expect(normalizarManterUltimas('3')).toBe(3);
        expect(normalizarManterUltimas(2.9)).toBe(2);
        expect(normalizarManterUltimas(5000)).toBeUndefined();
    });

    it('apaga só o excesso das mais antigas da regra', () => {
        const registro = ['a', 'b', 'c', 'd'].map((n, i) => ({ regraId: 'r1', path: arq(n, 0).path, at: 1000 + i, bytes: 100 }));
        const listados = [arq('a', 1000), arq('b', 1001), arq('c', 1002), arq('d', 1003)];
        expect(escolherParaApagar(registro, listados, 2, new Set())).toEqual([arq('b', 0).path, arq('a', 0).path]);
    });

    it('nunca apaga protegida (e ela não conta no N), em andamento, manual nem arquivo mexido depois', () => {
        const registro = ['a', 'b', 'c', 'd', 'e'].map((n, i) => ({ regraId: 'r1', path: arq(n, 0).path, at: 1000 + i, bytes: 100 }));
        const listados = [
            arq('a', 1000),
            arq('b', 1001),                       // protegida
            arq('c', 1002, { recording: true }),  // em andamento
            arq('d', 1003 + 10 * 60_000),         // mexido bem depois do registro
            arq('e', 1004),
            arq('manual', 1005)                   // não está no registro
        ];
        const apagar = escolherParaApagar(registro, listados, 1, new Set([arq('b', 0).path]));
        // candidatas: a e e (b protegida, c gravando, d fora do mtime); N=1 mantém a mais nova (e)
        expect(apagar).toEqual([arq('a', 0).path]);
    });

    it('arquivo renomeado (sumiu da listagem) nunca é apagado e sai do registro', async () => {
        const antigo = arq('velho', 1000).path;
        registrarArquivoDaRegra('r1', antigo, 1000, 100);
        registrarArquivoDaRegra('r1', arq('b', 1001).path, 1001, 100);
        registrarArquivoDaRegra('r1', arq('c', 1002).path, 1002, 100);
        const apagados: string[] = [];
        const invoke = vi.fn(async (canal: string, dados?: { path?: string }) => {
            if (canal === 'dvr:list-files') return { success: true, files: [arq('velho-renomeado', 999), arq('b', 1001), arq('c', 1002)] };
            if (canal === 'dvr:delete-file') { apagados.push(dados?.path ?? ''); return { success: true }; }
            return { success: false };
        });
        (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke };
        expect(await limparGravacoesDaRegra('r1', 1)).toBe(1);
        expect(apagados).toEqual([arq('b', 0).path]);
        expect(arquivosDaRegra('r1').map(e => e.path)).toEqual([arq('c', 0).path]);
    });

    it('só a regra dona: arquivo de outra regra não entra', () => {
        const registro = [
            { regraId: 'r1', path: arq('a', 0).path, at: 1000, bytes: 100 },
            { regraId: 'r1', path: arq('b', 0).path, at: 1001, bytes: 100 }
        ];
        const listados = [arq('a', 1000), arq('b', 1001), arq('outra-regra', 900)];
        expect(escolherParaApagar(registro, listados, 1, new Set())).toEqual([arq('a', 0).path]);
    });

    it('remover a regra esquece histórico e registro, e não pede para apagar arquivo nenhum', () => {
        recordingRuleService.add('Novela', undefined, { manterUltimas: 2 });
        const id = recordingRuleService.list()[0].id;
        registrarArquivoDaRegra(id, arq('a', 0).path, 1000, 100);
        registrarNoHistorico(id, ['k'], AGORA);
        const invoke = vi.fn();
        (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke };
        recordingRuleService.remove(id);
        expect(invoke).not.toHaveBeenCalled();
        expect(arquivosDaRegra(id)).toEqual([]);
        expect(lerHistorico(id, AGORA).size).toBe(0);
    });

    it('o agendamento carrega o id da regra, e a regra antiga segue sem os campos', () => {
        recordingRuleService.add('Novela', undefined, { manterUltimas: 3, pularReprises: true });
        recordingRuleService.add('Jornal');
        const [nova, simples] = recordingRuleService.list();
        expect(nova).toMatchObject({ manterUltimas: 3, pularReprises: true });
        expect('manterUltimas' in simples).toBe(false);
        expect('pularReprises' in simples).toBe(false);
        aplicar([canal('Canal Um', 1)], { 'Canal Um': [prog('Novela das Nove', hora(2))] });
        expect(agendados()[0].regraId).toBe(nova.id);
        expect(recordingRuleService.atualizar(nova.id, { manterUltimas: '', pularReprises: false })).toBe(true);
        expect('manterUltimas' in recordingRuleService.list()[0]).toBe(false);
    });
});

describe('C) fim da gravação da regra', () => {
    type Interno = {
        gravacoesDeRegra: Map<string, { regraId: string; chaves: string[]; file?: string; duracaoMs?: number; antesMs?: number }>;
        aoPararGravacao(p: { id?: string; file?: string; seconds?: number; error?: string }): Promise<void>;
    };
    const servico = () => scheduledRecordingService as unknown as Interno;
    const dir = 'C:\\Videos\\Gravacoes\\';

    it('gravação que terminou bem registra o arquivo e apaga o excesso; gravação manual não mexe em nada', async () => {
        recordingRuleService.add('Novela', undefined, { manterUltimas: 1 });
        const id = recordingRuleService.list()[0].id;
        registrarArquivoDaRegra(id, `${dir}antiga.ts`, 1000, 100);
        const apagados: string[] = [];
        const invoke = vi.fn(async (canal: string, dados?: { path?: string }) => {
            if (canal === 'dvr:list-files') {
                return { success: true, files: [{ path: `${dir}antiga.ts`, mtimeMs: 1000, sizeBytes: 100 }, { path: `${dir}nova.ts`, mtimeMs: Date.now(), sizeBytes: 100 }, { path: `${dir}manual.ts`, mtimeMs: 5 }] };
            }
            if (canal === 'dvr:delete-file') { apagados.push(dados?.path ?? ''); return { success: true }; }
            return { success: false };
        });
        (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke };

        await servico().aoPararGravacao({ id: 'rec_manual', file: `${dir}manual.ts`, seconds: 60 });
        expect(invoke).not.toHaveBeenCalled();

        // Cortada aos 40 s pelo provedor (o ffmpeg sai sem erro): não conta e não apaga nada.
        registrarNoHistorico(id, ['cCortada'], AGORA);
        servico().gravacoesDeRegra.set('rec_8', { regraId: id, chaves: ['cCortada'], file: `${dir}nova.ts`, duracaoMs: 3_600_000 });
        await servico().aoPararGravacao({ id: 'rec_8', file: `${dir}nova.ts`, seconds: 40 });
        expect(apagados).toEqual([]);
        expect(arquivosDaRegra(id).map(a => a.path)).toEqual([`${dir}antiga.ts`]);
        expect(lerHistorico(id, AGORA).has('cCortada')).toBe(false);

        // 30 min gravados de um programa de 30, mas 10 foram a margem antes dele: faltou um terço.
        servico().gravacoesDeRegra.set('rec_7', { regraId: id, chaves: [], file: `${dir}nova.ts`, duracaoMs: 1_800_000, antesMs: 600_000 });
        await servico().aoPararGravacao({ id: 'rec_7', file: `${dir}nova.ts`, seconds: 1800 });
        expect(apagados).toEqual([]);

        servico().gravacoesDeRegra.set('rec_9', { regraId: id, chaves: [], file: `${dir}nova.ts`, duracaoMs: 3_600_000 });
        await servico().aoPararGravacao({ id: 'rec_9', file: `${dir}nova.ts`, seconds: 3700 });
        expect(apagados).toEqual([`${dir}antiga.ts`]);
    });

    it('gravação que terminou com erro não registra arquivo e libera a reprise', async () => {
        recordingRuleService.add('Novela', undefined, { pularReprises: true });
        const id = recordingRuleService.list()[0].id;
        registrarNoHistorico(id, ['cX', 'pX'], AGORA);
        servico().gravacoesDeRegra.set('rec_1', { regraId: id, chaves: ['cX', 'pX'] });
        await servico().aoPararGravacao({ id: 'rec_1', file: `${dir}x.ts`, seconds: 3, error: 'stream parou' });
        expect(arquivosDaRegra(id)).toEqual([]);
        expect(lerHistorico(id, AGORA).has('cX')).toBe(false);
    });
});

describe('backup e sync', () => {
    it('as regras (com os campos novos) viajam; o registro de arquivos e o histórico, não', () => {
        expect(isBackupKey('recording_rules_v1')).toBe(true);
        expect(isSyncKey('recording_rules_v1')).toBe(true);
        for (const k of [ARQUIVOS_KEY, HISTORICO_KEY]) {
            expect(isBackupKey(k)).toBe(false);
            expect(isSyncKey(k)).toBe(false);
        }
    });
});

describe('E) correções da revisão', () => {
    const dir = 'C:\\Videos\\Gravacoes\\';
    type Interno = {
        gravacoesDeRegra: Map<string, { regraId: string }>;
        lembrarGravacaoDeRegra(rec: object, recId: string, file?: string): void;
        fire(rec: object): Promise<void>;
    };
    const servico = () => scheduledRecordingService as unknown as Interno;
    const base = { channelName: 'Canal Um', streamId: 1, title: 'Novela', startIso: hora(2), endIso: hora(3) };

    it('boletins curtos seguidos no MESMO canal são programas diferentes: grava os três', () => {
        recordingRuleService.add('Boletim');
        const grade = { 'Canal Um': [prog('Boletim', hora(1)), prog('Boletim', new Date(Date.parse(hora(1)) + 3 * 60_000).toISOString()), prog('Boletim', new Date(Date.parse(hora(1)) + 6 * 60_000).toISOString())] };
        expect(aplicar([canal('Canal Um', 1, 'x')], grade)).toBe(3);
    });

    it('nem por cadeia através de outro canal: dois do mesmo canal não caem no mesmo grupo', () => {
        recordingRuleService.add('Boletim');
        const t = (min: number) => new Date(Date.parse(hora(1)) + min * 60_000).toISOString();
        const grade = {
            'Canal Um': [prog('Boletim', t(0)), prog('Boletim', t(4))],
            'Canal Dois': [prog('Boletim', t(2))]
        };
        expect(aplicar([canal('Canal Um', 1, 'x'), canal('Canal Dois', 2, 'x')], grade)).toBe(2);
        expect(agendados().some(s => s.startIso === t(4) && s.channelName === 'Canal Um')).toBe(true);
    });

    it('faxina: registro sem tamanho, tamanho diferente ou data distante não apaga', () => {
        const f = (extra: object) => ({ path: `${dir}a.ts`, mtimeMs: 1000, sizeBytes: 100, ...extra });
        const reg = (extra: object) => [{ regraId: 'r', path: `${dir}a.ts`, at: 1000, ...extra }, { regraId: 'r', path: `${dir}b.ts`, at: 2000, bytes: 5 }];
        const outro = { path: `${dir}b.ts`, mtimeMs: 2000, sizeBytes: 5 };
        expect(escolherParaApagar(reg({ bytes: 100 }), [f({}), outro], 1, new Set())).toEqual([`${dir}a.ts`]);
        expect(escolherParaApagar(reg({}), [f({}), outro], 1, new Set())).toEqual([]);
        expect(escolherParaApagar(reg({ bytes: 100 }), [f({ sizeBytes: 101 }), outro], 1, new Set())).toEqual([]);
        expect(escolherParaApagar(reg({ bytes: 100 }), [f({ mtimeMs: 1000 - 10 * 60_000 }), outro], 1, new Set())).toEqual([]);
    });

    it('arquivo registrado guarda o tamanho', () => {
        registrarArquivoDaRegra('r', `${dir}a.ts`, 1000, 123);
        expect(arquivosDaRegra('r')[0].bytes).toBe(123);
    });

    it('perfil que agendou à mão o mesmo programa: a gravação não vira "da regra"', () => {
        const manual = scheduledRecordingService.add(base);
        servico().lembrarGravacaoDeRegra({ ...manual, regraId: 'r1' }, 'rec_1', `${dir}a.ts`);
        expect(servico().gravacoesDeRegra.has('rec_1')).toBe(false);
    });

    it('só a regra querendo o programa: registra; agendar à mão depois tira o registro', () => {
        const daRegra = scheduledRecordingService.add({ ...base, regraId: 'r1' });
        servico().lembrarGravacaoDeRegra(daRegra, 'rec_2', `${dir}a.ts`);
        expect(servico().gravacoesDeRegra.has('rec_2')).toBe(true);
        (scheduledRecordingService as unknown as { activeRecIds: Map<string, string> }).activeRecIds.set(daRegra.id, 'rec_2');
        scheduledRecordingService.add(base);
        expect(servico().gravacoesDeRegra.has('rec_2')).toBe(false);
    });

    it('agendamento da regra que venceu sem gravar sai do histórico (a reprise volta a valer)', async () => {
        (window as unknown as { ipcRenderer: unknown }).ipcRenderer = {
            invoke: vi.fn(async () => ({ success: true, recordings: [] })), send: vi.fn()
        };
        const velho = { ...base, startIso: hora(-3), endIso: hora(-2) };
        const rec = scheduledRecordingService.add({ ...velho, regraId: 'r1', chaves: ['cK', 'pK'] });
        registrarNoHistorico('r1', ['cK', 'pK'], AGORA);
        await servico().fire(rec);
        expect(lerHistorico('r1', AGORA).has('cK')).toBe(false);
    });

    it('boletins em duas variantes, uma com a grade incompleta: cada horário grava uma vez, em qualquer ordem de canais', () => {
        const t = (min: number) => new Date(Date.parse(hora(1)) + min * 60_000).toISOString();
        const grade = { 'Globo HD': [0, 3, 6].map(m => prog('Boletim', t(m))), 'Globo FHD': [prog('Boletim', t(3))] };
        for (const canais of [[canal('Globo HD', 1), canal('Globo FHD', 2)], [canal('Globo FHD', 2), canal('Globo HD', 1)]]) {
            localStorage.clear();
            resetStorageJsonCache();
            recordingRuleService.add('Boletim');
            aplicar(canais, grade);
            expect(agendados().map(s => `${s.channelName} ${s.startIso}`).sort())
                .toEqual([`Globo FHD ${t(3)}`, `Globo HD ${t(0)}`, `Globo HD ${t(6)}`]);
        }
    });

    it('boletim já agendado num canal não segura o de 3 minutos antes na outra variante', () => {
        const t = (min: number) => new Date(Date.parse(hora(1)) + min * 60_000).toISOString();
        recordingRuleService.add('Boletim');
        scheduledRecordingService.add({ channelName: 'Globo HD', streamId: 1, title: 'Boletim', startIso: t(3), endIso: t(6) });
        aplicar([canal('Globo HD', 1), canal('Globo FHD', 2)], {
            'Globo HD': [prog('Boletim', t(0)), prog('Boletim', t(3))],
            'Globo FHD': [prog('Boletim', t(0))]
        });
        expect(agendados().map(s => `${s.channelName} ${s.startIso}`).sort())
            .toEqual([`Globo FHD ${t(0)}`, `Globo HD ${t(3)}`]);
    });

    it('a reprise que venceu sem gravar não apaga a memória do original que gravou', () => {
        registrarNoHistorico('r1', ['cK', 'p1'], AGORA);
        registrarNoHistorico('r1', ['cK', 'p2'], AGORA);
        registrarNoHistorico('r1', ['cK', 'p2'], AGORA); // o mesmo agendamento de novo não conta
        esquecerDoHistorico('r1', ['cK', 'p2']);
        expect([...lerHistorico('r1', AGORA).keys()].sort()).toEqual(['cK', 'p1']);
        esquecerDoHistorico('r1', ['cK', 'p1']);
        expect(lerHistorico('r1', AGORA).size).toBe(0);
    });
});
