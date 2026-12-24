// Aviso discreto quando o app troca para o endereço reserva do provedor (o
// principal não respondeu) e quando volta ao principal. O main manda
// 'provider:endereco-mudou'; o texto some sozinho.
import { useEffect } from 'react';
import { useLanguage } from '../services/languageService';
import { anunciar } from '../services/anunciador';
import { useFlashMessage } from '../hooks/useFlashMessage';
import { consumirAvisoDaReserva, EVENTO_AVISO_DA_RESERVA } from '../services/avisoDaReserva';

const DURACAO_MS = 6000;

export function EnderecoReservaToast() {
    const { t } = useLanguage();
    const { message, show } = useFlashMessage(DURACAO_MS);

    // "Salvo, mas a reserva não respondeu": vem da tela de listas, antes ou
    // depois do recarregamento que ela faz ao salvar.
    useEffect(() => {
        const mostrar = () => {
            if (!consumirAvisoDaReserva()) return;
            const texto = t('notifications', 'reserveOffline');
            show(texto, 9000);
            anunciar(texto, 'polite');
        };
        mostrar();
        window.addEventListener(EVENTO_AVISO_DA_RESERVA, mostrar);
        return () => window.removeEventListener(EVENTO_AVISO_DA_RESERVA, mostrar);
    }, [t, show]);

    useEffect(() => {
        if (!window.ipcRenderer) return;
        const aoMudar = (_event: unknown, payload: unknown) => {
            const usandoReserva = (payload as { usandoReserva?: boolean } | undefined)?.usandoReserva;
            if (typeof usandoReserva !== 'boolean') return;
            const texto = t('notifications', usandoReserva ? 'reserveInUse' : 'reserveBackToMain');
            show(texto);
            anunciar(texto, 'polite');
        };
        window.ipcRenderer.on('provider:endereco-mudou', aoMudar);
        return () => { window.ipcRenderer?.off('provider:endereco-mudou', aoMudar); };
    }, [t, show]);

    if (!message) return null;

    return (
        <div
            role="status"
            style={{
                position: 'fixed', left: 20, bottom: 20, zIndex: 9000,
                background: 'rgba(15, 15, 30, 0.96)', border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: 12, padding: '10px 16px', maxWidth: 340,
                boxShadow: '0 8px 30px rgba(0,0,0,0.5)', color: 'white', fontSize: 13,
            }}
        >
            {message}
        </div>
    );
}
