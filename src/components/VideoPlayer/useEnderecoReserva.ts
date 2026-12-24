import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Endereço reserva do provedor com o vídeo já aberto: se o principal caiu, o
 * main devolve a MESMA URL no outro endereço. Uma tentativa automática por fonte; sem
 * reserva cadastrada nada é perguntado na hora do erro.
 *
 * A resposta pode levar segundos (o main confere os dois endereços). Quem
 * fechou o vídeo ou trocou de canal nesse meio-tempo não pode receber o
 * `seguir` do antigo: ele abriria a outra qualidade do canal que já saiu.
 */
export function useEnderecoReserva(src: string, aoTrocar: () => void) {
    const temReservaRef = useRef(false);
    const tentadaRef = useRef<string | null>(null);
    const [troca, setTroca] = useState<{ de: string; para: string } | null>(null);
    const srcEmUso = troca && troca.de === src ? troca.para : src;

    /** Fonte na tela agora; null depois de fechar. */
    const naTelaRef = useRef<string | null>(null);
    useEffect(() => {
        naTelaRef.current = src;
        return () => { naTelaRef.current = null; };
    }, [src]);

    useEffect(() => {
        void window.ipcRenderer?.invoke('provider:reserva-cadastrada')
            .then((r: unknown) => { temReservaRef.current = r === true; })
            .catch(() => { /* sem reserva */ });
    }, []);

    /**
     * true = a pergunta foi feita (o `seguir` roda depois dela, se a URL não
     * trocar). `deNovo` = a pessoa clicou em "Tentar novamente": a reserva pode
     * ter voltado, então pergunta outra vez.
     */
    const tentarEnderecoReserva = useCallback((seguir: () => void, deNovo = false): boolean => {
        if (!temReservaRef.current || (tentadaRef.current === src && !deNovo)) return false;
        tentadaRef.current = src;
        void window.ipcRenderer.invoke('provider:url-falhou', { url: srcEmUso })
            .catch(() => null)
            .then((r: { success?: boolean; url?: string } | null) => {
                if (naTelaRef.current !== src) return;
                if (r?.success && r.url) {
                    aoTrocar();
                    setTroca({ de: src, para: r.url });
                } else {
                    seguir();
                }
            });
        return true;
    }, [src, srcEmUso, aoTrocar]);

    return { srcEmUso, tentarEnderecoReserva };
}
