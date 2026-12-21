/**
 * Config do hls.js para players em quadro pequeno (mosaico e prévia do canal).
 * Sem isso o hls.js começava na melhor qualidade (1080p/4K) mesmo num quadro
 * de poucas centenas de pixels: decodificava e baixava muito mais do que dava
 * pra enxergar, e 4 quadros assim pesavam na banda e no provedor.
 */
export const HLS_QUADRO_PEQUENO = {
    enableWorker: true,
    lowLatencyMode: false,
    // Nunca escolhe uma qualidade maior que o tamanho real do <video>.
    capLevelToPlayerSize: true,
    // Começa na menor qualidade; o ABR sobe se o quadro comportar.
    startLevel: 0,
    maxBufferLength: 8,
    backBufferLength: 4,
} as const;
