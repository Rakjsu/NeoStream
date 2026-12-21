import { useEffect, type RefObject } from 'react';
import Hls from 'hls.js';
import { HLS_QUADRO_PEQUENO } from '../../utils/hlsQuadroPequeno';
import type { LiveStream } from './types';

interface PreviewPlayerArgs {
    selectedChannel: LiveStream | null;
    playingChannel: LiveStream | null;
    previewVideoRef: RefObject<HTMLVideoElement | null>;
    buildLiveStreamUrl: (channel: LiveStream) => Promise<string>;
}

export function usePreviewPlayer({ selectedChannel, playingChannel, previewVideoRef, buildLiveStreamUrl }: PreviewPlayerArgs) {
    /**
     * Prévia do canal selecionado no painel lateral.
     *
     * Era um ref-callback que baixava `hls.js@latest` do jsdelivr em runtime —
     * código remoto, sem versão fixa e sem SRI, num renderer cujo preload
     * expõe `auth:get-credentials`. Agora o hls.js vem do próprio bundle
     * (chunk `vendor-hls`), o que também é o que permite `script-src 'self'`.
     *
     * Duas coisas que o callback antigo não fazia e que passam a importar
     * porque ele deixou de depender de um CDN alcançável (antes, sem rede, a
     * promessa rejeitava e a prévia simplesmente não existia):
     *
     * 1. NÃO roda enquanto o player real está aberto. Zapear pelo controle
     *    remoto, pelo botão aleatório ou pela tecla de mídia seta os DOIS
     *    canais (`setSelectedChannel` + `setPlayingChannel`), e dois <video>
     *    na mesma fonte ao vivo é exatamente a armadilha do PR #344 — o
     *    provedor entrega uma conexão só e o player de verdade fica sem stream.
     * 2. Destrói a instância na saída. Sem isso cada troca de canal vazava um
     *    Hls, um worker e uma conexão com o provedor.
     */
    useEffect(() => {
        const videoEl = previewVideoRef.current;
        if (!videoEl || !selectedChannel || playingChannel) return;
        let cancelado = false;
        let hls: Hls | null = null;
        void (async () => {
            try {
                const url = await buildLiveStreamUrl(selectedChannel);
                if (cancelado) return;
                if (url.includes('.m3u8') && Hls.isSupported()) {
                    hls = new Hls({ ...HLS_QUADRO_PEQUENO });
                    hls.on(Hls.Events.ERROR, (_evt, data) => {
                        // Prévia é enfeite: erro fatal encerra em vez de ficar
                        // reconectando em segundo plano atrás do painel.
                        if (data.fatal) { hls?.destroy(); hls = null; }
                    });
                    hls.loadSource(url);
                    hls.attachMedia(videoEl);
                    hls.on(Hls.Events.MANIFEST_PARSED, () => { void videoEl.play().catch(() => { }); });
                    return;
                }
                if (url.includes('.m3u8') && !videoEl.canPlayType('application/vnd.apple.mpegurl')) return;
                videoEl.src = url;
                await videoEl.play();
            } catch (error) {
                console.error('Preview load error:', error);
            }
        })();
        return () => {
            cancelado = true;
            hls?.destroy();
            videoEl.removeAttribute('src');
            videoEl.load();
        };
    }, [selectedChannel, playingChannel, buildLiveStreamUrl, previewVideoRef]);
}
