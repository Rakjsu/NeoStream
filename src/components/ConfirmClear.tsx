import { useDialogA11y } from '../hooks/useDialogA11y';
import { useLanguage } from '../services/languageService';

interface ConfirmClearProps {
    aberto: boolean;
    /** Titulo do dialogo (tambem e o rotulo acessivel) e do botao destrutivo. */
    titulo: string;
    /** Texto do botao destrutivo; sem ele, usa o proprio titulo. */
    rotuloConfirmar?: string;
    aoConfirmar: () => void;
    aoFechar: () => void;
}

/**
 * Confirmacao de "Limpar tudo", extraida do Historico para Favoritos e
 * Assistir Depois nao apagarem a lista inteira num clique so.
 *
 * Dialogo de verdade, pelo hook que o app ja usa nos outros modais: papel,
 * trava de foco, Esc, devolucao do foco e o `data-overlay="modal"`.
 * Cancelar vem PRIMEIRO no DOM de proposito: e nele que o foco pousa ao abrir,
 * nunca no botao destrutivo.
 */
export function ConfirmClear({ aberto, titulo, rotuloConfirmar, aoConfirmar, aoFechar }: ConfirmClearProps) {
    const { t } = useLanguage();
    const { containerRef, dialogProps } = useDialogA11y({ aberto, aoFechar, rotulo: titulo });

    if (!aberto) return null;

    return (
        <>
            <style>{confirmClearStyles}</style>
            <div className="history-confirm-overlay" onClick={aoFechar}>
                <div
                    className="history-confirm"
                    ref={containerRef}
                    {...dialogProps}
                    onClick={(event) => event.stopPropagation()}
                >
                    <span className="history-confirm-icon" aria-hidden="true">🗑️</span>
                    <h2>{titulo}</h2>
                    <p>{t('profile', 'actionCannotBeUndone')}</p>
                    <div className="history-confirm-buttons">
                        <button type="button" className="history-confirm-cancel" onClick={aoFechar}>
                            {t('common', 'cancel')}
                        </button>
                        <button type="button" className="history-confirm-danger" onClick={aoConfirmar}>
                            {rotuloConfirmar ?? titulo}
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
}

const confirmClearStyles = `
.history-confirm-cancel:focus-visible,
.history-confirm-danger:focus-visible {
    outline: 2px solid var(--ns-accent-light);
    outline-offset: 2px;
}

/* Confirmacao de limpar tudo */
.history-confirm-overlay {
    position: fixed;
    inset: 0;
    z-index: 10001;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.85);
    backdrop-filter: blur(8px);
}

.history-confirm {
    width: 90%;
    max-width: 440px;
    padding: 32px;
    text-align: center;
    border-radius: 24px;
    background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
    border: 1px solid rgba(239, 68, 68, 0.25);
    box-shadow: 0 25px 80px rgba(0, 0, 0, 0.5);
}

.history-confirm:focus-visible {
    outline: none;
}

.history-confirm-icon {
    display: block;
    font-size: 44px;
    margin-bottom: 12px;
}

.history-confirm h2 {
    margin: 0 0 12px 0;
    font-size: 22px;
    font-weight: 700;
    color: white;
}

.history-confirm p {
    margin: 0 0 26px 0;
    color: #9ca3af;
    line-height: 1.6;
}

.history-confirm-buttons {
    display: flex;
    gap: 12px;
}

.history-confirm-cancel,
.history-confirm-danger {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 14px 20px;
    border-radius: 12px;
    font-size: 15px;
    font-weight: 600;
    cursor: pointer;
}

.history-confirm-cancel {
    border: 2px solid rgba(255, 255, 255, 0.2);
    background: rgba(255, 255, 255, 0.1);
    color: rgba(255, 255, 255, 0.8);
}

.history-confirm-danger {
    border: none;
    background: linear-gradient(135deg, #ef4444, #dc2626);
    color: white;
    box-shadow: 0 8px 24px rgba(239, 68, 68, 0.3);
}

`;
