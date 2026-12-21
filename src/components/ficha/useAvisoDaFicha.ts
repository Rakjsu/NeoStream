import { useState, useRef, useEffect } from 'react';

/** Aviso curto embaixo dos botões da ficha (celular, download). */
export function useAvisoDaFicha() {
    // 📱 Feedback do "tocar no celular" (app pareado no controle web).
    const [mobileMsg, setMobileMsg] = useState('');
    // 📣 Aviso curto embaixo dos botões (tocar no celular, download). Um timer
    // só: o timer de um aviso velho não apaga o aviso novo.
    const avisoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const avisar = (msg: string) => {
        setMobileMsg(msg);
        if (avisoTimerRef.current) clearTimeout(avisoTimerRef.current);
        avisoTimerRef.current = setTimeout(() => setMobileMsg(''), 4000);
    };
    useEffect(() => () => {
        if (avisoTimerRef.current) clearTimeout(avisoTimerRef.current);
    }, []);
    return { mobileMsg, avisar };
}
