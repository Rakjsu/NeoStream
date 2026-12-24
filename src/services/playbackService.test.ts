import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { apenasCamposConhecidos } from './playbackService';

type Servico = typeof import('./playbackService')['playbackService'];

/**
 * O "buffer inteligente" media LATÊNCIA ATÉ A GOOGLE e apresentava como banda:
 * baixava o logo do google.com a cada 5 min, com um tamanho chutado (10 KB, não
 * o tamanho real) e o cronômetro disparado antes do laço.
 *
 * Agora a banda vem do hls.js, que já a estima de graça enquanto reproduz. O
 * que estes testes protegem é a fronteira: o que entra como medida, o que é
 * recusado, e por quanto tempo uma medida vale.
 */
describe('playbackService: banda medida → buffer', () => {
    let playbackService: Servico;

    beforeEach(async () => {
        localStorage.clear();
        vi.useRealTimers();
        // Um serviço NOVO por caso, como no app recém-aberto. O singleton não
        // tem como esquecer uma medida (reportMeasuredBandwidth(NaN) é recusado
        // de propósito), então os casos "sem medida" só passavam pela ORDEM do
        // arquivo — embaralhados, falhavam.
        vi.resetModules();
        ({ playbackService } = await import('./playbackService'));
        playbackService.setConfig({ bufferSize: 'intelligent' });
    });
    afterEach(() => vi.useRealTimers());

    it('sem medida ainda, não há buffer em cache', () => {
        expect(playbackService.getCachedBufferSeconds()).toBeNull();
    });

    it.each([
        [60, 5],   // conexão excelente: buffer mínimo
        [30, 10],
        [12, 15],
        [6, 20],
        [2, 30],   // conexão ruim: buffer máximo
    ])('%d Mbps → %ds de buffer', (mbps, esperado) => {
        playbackService.reportMeasuredBandwidth(mbps);
        expect(playbackService.getCachedBufferSeconds()).toBe(esperado);
    });

    // Valor inválido não pode virar medida: seria pior que não ter medida —
    // um NaN vindo do player derrubaria a conta do buffer inteiro.
    it.each([Number.NaN, 0, -5, Number.POSITIVE_INFINITY])('%s não vira medida', (valor) => {
        playbackService.reportMeasuredBandwidth(30);
        const antes = playbackService.getCachedBufferSeconds();
        playbackService.reportMeasuredBandwidth(valor as number);
        // Infinity é finito? Não — e 0/negativo também são recusados, então a
        // medida boa continua valendo.
        expect(playbackService.getCachedBufferSeconds()).toBe(antes);
    });

    /**
     * O TTL existia, era testável e ficava num caminho que a produção NÃO
     * percorria: o `useHls` lê pelo `getCachedBufferSeconds`, que devolvia
     * qualquer medida, de qualquer idade. Medida velha é de outra rede.
     */
    it('medida com mais de 5 minutos deixa de valer', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-09-05T12:00:00Z'));
        playbackService.reportMeasuredBandwidth(60);
        expect(playbackService.getCachedBufferSeconds()).toBe(5);

        vi.setSystemTime(new Date('2026-09-05T12:04:59Z'));
        expect(playbackService.getCachedBufferSeconds()).toBe(5);

        vi.setSystemTime(new Date('2026-09-05T12:05:01Z'));
        expect(playbackService.getCachedBufferSeconds()).toBeNull();
    });

    it('sem medida, o buffer cai no padrão de 15s', () => {
        expect(playbackService.getBufferSeconds()).toBe(15);
    });

    it('com medida recente, o buffer segue a medida', () => {
        playbackService.reportMeasuredBandwidth(60);
        expect(playbackService.getBufferSeconds()).toBe(5);
    });

    it('buffer fixo ignora a medida', () => {
        playbackService.setConfig({ bufferSize: '10' });
        playbackService.reportMeasuredBandwidth(60);
        expect(playbackService.getBufferSeconds()).toBe(10);
    });

    // D010: não há mais nada a esperar (o teste de velocidade saiu no #409).
    // Uma Promise aqui só convidava o useHls a "pré-aquecer" algo inexistente.
    it('é síncrono: devolve o número, não uma Promise', () => {
        const valor: unknown = playbackService.getBufferSeconds();
        expect(valor instanceof Promise).toBe(false);
        expect(typeof valor).toBe('number');
    });

    // "Analisando conexão…" era mentira: ninguém analisava nada até a
    // reprodução começar.
    it('a descrição não promete análise que não acontece', () => {
        playbackService.setConfig({ bufferSize: 'intelligent' });
        expect(playbackService.getBufferDescription()).not.toMatch(/analisando/i);
        playbackService.reportMeasuredBandwidth(30);
        expect(playbackService.getBufferDescription()).toContain('30.0 Mbps');
    });
});

describe('apenasCamposConhecidos', () => {
    const padrao = { bufferSize: 'intelligent', videoCodec: 'auto', mpvEnabled: false };

    it('deixa entrar só o que o padrão declara', () => {
        // O caso real: `audioCodec` e `quality` foram apagados do tipo, mas
        // continuam gravados no perfil de quem já usou o app. Sem este filtro,
        // o loadConfig os traria de volta e o próximo setConfig os regravaria —
        // para sempre.
        expect(apenasCamposConhecidos(
            { bufferSize: '10', audioCodec: 'ac3', quality: '720p', videoCodec: 'h265' },
            padrao,
        )).toEqual({ bufferSize: '10', videoCodec: 'h265' });
    });

    it('campo ausente não vira undefined — o padrão tem que vencer', () => {
        // Se `undefined` passasse, o spread `{...padrao, ...limpo}` apagaria o
        // valor padrão em vez de mantê-lo.
        const limpo = apenasCamposConhecidos({ bufferSize: undefined, videoCodec: 'h264' }, padrao);
        expect('bufferSize' in limpo).toBe(false);
        expect({ ...padrao, ...limpo }.bufferSize).toBe('intelligent');
    });

    it('lixo no lugar do objeto não derruba nada', () => {
        for (const lixo of [null, undefined, 'texto', 42, true]) {
            expect(apenasCamposConhecidos(lixo, padrao)).toEqual({});
        }
    });

    it('array é objeto, mas não tem as chaves — sai vazio', () => {
        expect(apenasCamposConhecidos([1, 2, 3], padrao)).toEqual({});
    });
});

describe('playbackService: versão preferida do filme', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.resetModules();
    });

    it('o padrão é "sem preferência"', async () => {
        const { playbackService } = await import('./playbackService');
        expect(playbackService.getConfig().preferredVersionAudio).toBe('none');
    });

    it('é guardada por perfil e sobrevive a reabrir o app', async () => {
        localStorage.setItem('neostream_profiles', JSON.stringify({
            activeProfileId: 'p1',
            profiles: [{ id: 'p1', name: 'A', avatar: 'x', isKids: false, createdAt: 1 }],
        }));
        const { playbackService } = await import('./playbackService');
        playbackService.setConfig({ preferredVersionAudio: 'subtitled' });
        expect(JSON.parse(localStorage.getItem('playbackConfig_p1')!).preferredVersionAudio).toBe('subtitled');

        vi.resetModules();
        const reaberto = (await import('./playbackService')).playbackService;
        expect(reaberto.getConfig().preferredVersionAudio).toBe('subtitled');
    });

    it('valor inválido salvo (ou restaurado de backup) cai no padrão', async () => {
        localStorage.setItem('playbackConfig', JSON.stringify({ preferredVersionAudio: 'legendado', bufferSize: '10' }));
        const { playbackService } = await import('./playbackService');
        expect(playbackService.getConfig().preferredVersionAudio).toBe('none');
        expect(playbackService.getConfig().bufferSize).toBe('10');
        playbackService.setConfig({ preferredVersionAudio: 'qualquer' as never });
        expect(playbackService.getConfig().preferredVersionAudio).toBe('none');
    });
});

describe('playbackService: MPV na placa de vídeo', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.resetModules();
    });

    it('vem ligado, inclusive para quem já tinha configuração salva sem o campo', async () => {
        localStorage.setItem('playbackConfig', JSON.stringify({ bufferSize: '10', mpvEnabled: true }));
        const { playbackService } = await import('./playbackService');
        expect(playbackService.getConfig().mpvHwdec).toBe(true);
    });

    it('desligar fica guardado', async () => {
        const { playbackService } = await import('./playbackService');
        playbackService.setConfig({ mpvHwdec: false });
        vi.resetModules();
        expect((await import('./playbackService')).playbackService.getConfig().mpvHwdec).toBe(false);
    });
});
