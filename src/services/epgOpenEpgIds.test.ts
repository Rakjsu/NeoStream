import { describe, it, expect } from 'vitest';
import { epgService } from './epgService';

/**
 * Congela o resultado das quatro buscas de ID do Open-EPG (PT/AR/US/BR) antes
 * da unificacao (#N137): o que casa, o que e barrado por conflito e o que cai
 * nas variacoes (sem espaco / hifen).
 */
describe('epgService: ID do Open-EPG por pais', () => {
    const pt = (n: string) => epgService.getOpenEpgPortugalId(n);
    const ar = (n: string) => epgService.getOpenEpgArgentinaId(n);
    const us = (n: string) => epgService.getOpenEpgUSAId(n);
    const br = (n: string) => epgService.getOpenEpgBrazilId(n);

    it('Portugal: sem prefixo, prefixos, qualidade, variacoes e conflitos', () => {
        expect(pt('RTP 1')).toBe(pt('rtp 1'));
        expect(pt('RTP 1')).not.toBeNull();
        expect(pt('PT: RTP 1 HD')).toBe(pt('rtp 1 hd'));
        expect(pt('PT | RTP 1 [FHD]')).toBe(pt('rtp 1'));
        expect(pt('BR: RTP 1')).toBe(pt('rtp 1'));
        expect(pt('Portugal: RTP 1 (H265)')).toBe(pt('rtp 1'));
        expect(pt('RTP1')).toBe(pt('rtp1'));
        expect(pt('rtp-1')).toBe(pt('rtp 1'));
        expect(pt('Canal Que Nao Existe')).toBeNull();
        // conflito (existe no mapa, mas so vale com prefixo PT)
        expect(pt('AMC')).toBeNull();
        expect(pt('PT: AMC')).not.toBeNull();
        expect(pt('PT - AMC')).toBeNull();
        expect(pt('MTV')).toBeNull();
        expect(pt('pt|mtv')).not.toBeNull();
        // prefixo AR nao e removido pelo PT
        expect(pt('AR: RTP 1')).toBeNull();
    });

    it('Argentina: prefixos arg/ar/argentina e conflitos', () => {
        expect(ar('A24')).not.toBeNull();
        expect(ar('ARG | A24')).toBe(ar('a24'));
        expect(ar('AR: Cronica TV [HD]')).toBe(ar('cronica tv'));
        expect(ar('Argentina: C5N')).toBe(ar('c5n'));
        expect(ar('cronica-tv')).toBe(ar('cronica tv'));
        expect(ar('cronicatv')).toBeNull();
        expect(ar('canal-26')).toBe(ar('canal 26'));
        expect(ar('ESPN')).toBeNull();
        expect(ar('ARG: ESPN')).not.toBeNull();
        expect(ar('US: ESPN')).toBeNull();
        expect(ar('Fox Sports Premium')).not.toBeNull();
        expect(ar('nada')).toBeNull();
    });

    it('USA: prefixos usa/us e conflitos', () => {
        expect(us('ABC')).not.toBeNull();
        expect(us('USA: ABC HD')).toBe(us('abc'));
        expect(us('US | ABC')).toBe(us('abc'));
        expect(us('A&E')).toBeNull();
        expect(us('US: A&E')).not.toBeNull();
        expect(us('a & e')).toBeNull();
        expect(us('usa:a & e')).not.toBeNull();
        expect(us('CNN')).toBeNull();
        expect(us('USA: CNN')).not.toBeNull();
        expect(us('ACC Network')).not.toBeNull();
        expect(us('acc-network')).toBe(us('acc network'));
        expect(us('a &e')).toBe(us('usa: a&e'));
        expect(us('accnetwork')).toBeNull();
        expect(us('PT: ABC')).toBeNull();
    });

    it('Brasil: sem prefixo nem conflito, so qualidade e variacoes', () => {
        expect(br('Star Channel')).not.toBeNull();
        expect(br('Star Channel [FHD]')).toBe(br('star channel'));
        expect(br('STAR CHANNEL HD')).toBe(br('star channel'));
        expect(br('star-channel')).toBe(br('star channel'));
        expect(br('starchannel')).toBeNull();
        expect(br('Globo TV Alagoas')).toBe(br('globo tv alagoas'));
        expect(br('globo-tv-alagoas')).toBe(br('globo tv alagoas'));
        // sem remocao de prefixo de pais
        expect(br('BR: Star Channel')).toBeNull();
        expect(br('Canal Inexistente')).toBeNull();
    });
});
