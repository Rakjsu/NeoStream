/**
 * Preferência de codec de vídeo no HLS (N040).
 *
 * Antes, o hook fixava `hls.currentLevel` no último nível do codec preferido.
 * `currentLevel` troca de nível E desliga o ABR (a qualidade ficava presa num
 * nível só, mesmo com a rede caindo), e "o último da lista" não é o melhor
 * nível quando o hls.js ordena por outra coisa que não a resolução.
 *
 * Agora os níveis de OUTROS codecs são retirados da lista (`removeLevel`) e o
 * ABR continua escolhendo, só que entre os níveis do codec preferido.
 */

const CODECS: Record<string, string[]> = {
    h264: ['avc1', 'avc', 'h264'],
    h265: ['hev1', 'hvc1', 'hevc', 'h265'],
    vp9: ['vp09', 'vp9'],
};

export interface NivelDeCodec {
    codecSet?: string;
    videoCodec?: string;
}

/**
 * Índices dos níveis que NÃO são do codec preferido, em ordem decrescente
 * (remover do fim para o começo não desloca os índices que faltam remover).
 * Devolve [] — não mexe em nada — se a preferência for 'auto', desconhecida,
 * se houver só um nível ou se NENHUM nível casar (melhor tocar algo do que nada).
 */
export function indicesParaRemover(levels: readonly NivelDeCodec[], preferido: string): number[] {
    if (preferido === 'auto' || levels.length < 2) return [];
    const alvo = CODECS[preferido];
    if (!alvo) return [];

    const casa = levels.map((nivel) => {
        const codecs = (nivel.codecSet || nivel.videoCodec || '').toLowerCase();
        return alvo.some((c) => codecs.includes(c));
    });
    if (!casa.some(Boolean)) return [];

    const remover: number[] = [];
    for (let i = levels.length - 1; i >= 0; i--) {
        if (!casa[i]) remover.push(i);
    }
    return remover;
}
