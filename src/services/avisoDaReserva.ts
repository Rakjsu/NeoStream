// Aviso de que o endereço reserva recém-salvo não respondeu. A tela de listas
// recarrega o app logo depois de salvar, então o aviso passa por sessionStorage
// e quem o mostra (EnderecoReservaToast) o lê ao montar.
const CHAVE = 'neostream_reserve_offline_notice';
const EVENTO = 'reserve:offline-notice';

export function avisarReservaForaDoAr(): void {
    try { sessionStorage.setItem(CHAVE, '1'); } catch { /* modo privado: sem aviso */ }
    window.dispatchEvent(new Event(EVENTO));
}

/** Lê e apaga o aviso pendente. */
export function consumirAvisoDaReserva(): boolean {
    try {
        if (sessionStorage.getItem(CHAVE) !== '1') return false;
        sessionStorage.removeItem(CHAVE);
        return true;
    } catch {
        return false;
    }
}

export const EVENTO_AVISO_DA_RESERVA = EVENTO;
