import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Aviso curto que some sozinho (o "toast" das telas).
 *
 * Um timer so, guardado numa ref: avisar de novo cancela o timer do aviso
 * anterior (o timer velho nao apaga o aviso novo) e sair da tela limpa o
 * timer pendente (sem setState depois do unmount).
 *
 * - `show(msg)` mostra por `ms` milissegundos (a duracao padrao do hook);
 * - `show(msg, 0)` mostra sem apagar sozinho (ex.: "convertendo...") ate o
 *   proximo `show` ou `clear`;
 * - `message` e `null` quando nao ha aviso.
 */
export function useFlashMessage(ms: number) {
    const [message, setMessage] = useState<string | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const parar = () => {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };

    const show = useCallback((msg: string, duracao: number = ms) => {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        setMessage(msg);
        if (duracao > 0) {
            timerRef.current = setTimeout(() => { timerRef.current = null; setMessage(null); }, duracao);
        }
    }, [ms]);

    const clear = useCallback(() => {
        parar();
        setMessage(null);
    }, []);

    useEffect(() => parar, []);

    return { message, show, clear };
}
