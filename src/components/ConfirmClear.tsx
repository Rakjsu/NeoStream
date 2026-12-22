import { useDialogA11y } from '../hooks/useDialogA11y';
import { useLanguage } from '../services/languageService';
import './ConfirmClear.css';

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

