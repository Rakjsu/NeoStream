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
    const [troca, setTroca] = useState<{ de: string; para: string } | null>(null);
    const srcEmUso = troca && troca.de === src ? troca.para : src;

    /**
     * Desta visita à fonte. Sair dela (outro canal, fechar) cancela a pergunta
     * em voo e devolve a tentativa automática, mesmo que a pessoa volte depois.
     */
    const visitaRef = useRef({ pergunta: 0, tentada: false });
    useEffect(() => {
        const visita = visitaRef.current;
        return () => {
            visita.pergunta += 1;
            visita.tentada = false;
        };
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
        const visita = visitaRef.current;
        if (!temReservaRef.current || (visita.tentada && !deNovo)) return false;
        visita.tentada = true;
        // Só a pergunta mais nova vale: o clique substitui a automática em voo.
        const pergunta = ++visita.pergunta;
        void window.ipcRenderer.invoke('provider:url-falhou', { url: srcEmUso })
            .catch(() => null)
            .then((r: { success?: boolean; url?: string } | null) => {
                if (visita.pergunta !== pergunta) return;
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
