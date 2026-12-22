// 🎬 Item 29 (modo cinema): luz ambiente — amostra o frame do <video> num
// canvas minúsculo e devolve a cor média escurecida pro glow das bordas.
// Canvas "tainted" (stream sem CORS) degrada pra null sem quebrar nada.
import { useEffect, useState, type RefObject } from 'react';

const SAMPLE_SIZE = 4;
const INTERVAL_MS = 700;

/** Média RGB dos pixels (RGBA plano), escurecida pro glow não ofuscar. PURO. */
export function averageColor(data: Uint8ClampedArray | number[], darken = 0.6): string {
    const count = Math.floor(data.length / 4);
    if (!count) return 'rgb(0, 0, 0)';
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < count; i++) {
        r += data[i * 4];
        g += data[i * 4 + 1];
        b += data[i * 4 + 2];
    }
    const factor = darken / count;
    return `rgb(${Math.round(r * factor)}, ${Math.round(g * factor)}, ${Math.round(b * factor)})`;
}

export function useAmbientLight(videoRef: RefObject<HTMLVideoElement | null>, enabled: boolean): string | null {
    const [color, setColor] = useState<string | null>(null);

    useEffect(() => {
        if (!enabled) {
            queueMicrotask(() => setColor(null));
            return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE_SIZE;
        canvas.height = SAMPLE_SIZE;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return;

        // Canvas "tainted" (stream sem CORS) nao melhora com o tempo: no primeiro
        // erro o laco para e esse src fica marcado como indisponivel (#N111).
        // Se o video trocar de src (novo `loadstart`), tenta de novo.
        let timer: number | null = null;
        let srcBloqueado: string | null = null;

        const parar = () => {
            if (timer !== null) window.clearInterval(timer);
            timer = null;
        };
        const amostrar = () => {
            const video = videoRef.current;
            if (!video || video.readyState < 2 || video.videoWidth === 0) return;
            try {
                context.drawImage(video, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
                const { data } = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
                setColor(averageColor(data));
            } catch {
                // Fica na vinheta neutra e deixa de desenhar neste src.
                srcBloqueado = video.currentSrc || video.src || '';
                parar();
                setColor(null);
            }
        };
        const iniciar = () => {
            if (timer === null) timer = window.setInterval(amostrar, INTERVAL_MS);
        };
        const aoTrocarDeSrc = () => {
            const video = videoRef.current;
            const atual = video ? (video.currentSrc || video.src || '') : '';
            if (srcBloqueado !== null && atual !== srcBloqueado) {
                srcBloqueado = null;
                iniciar();
            }
        };

        iniciar();
        const videoAtual = videoRef.current;
        videoAtual?.addEventListener('loadstart', aoTrocarDeSrc);
        return () => {
            parar();
            videoAtual?.removeEventListener('loadstart', aoTrocarDeSrc);
        };
    }, [videoRef, enabled]);

    return color;
}
