import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ModalBaseProps {
    /** Falso = não registra trava de foco nem Esc (ex.: ficha atrás do player). Padrão: verdadeiro. */
    aberto?: boolean;
    /** Esc fecha. */
    aoFechar?: () => void;
    /** Clique no fundo escuro. Sem isto, clicar fora não faz nada. */
    aoClicarFora?: () => void;
    /** Rótulo para o leitor de tela (role="dialog"). */
    rotulo?: string;
    className?: string;
    style?: CSSProperties;
    children: ReactNode;
}

/**
 * Fundo + papel de diálogo + trava de foco + Esc, num lugar só.
 *
 * Cada modal montava o próprio overlay `div` e o Tab andava pela página de
 * trás. Aqui o overlay já vem com `useDialogA11y`; o modal passa só a classe
 * (ou estilo) que ele já tinha, então o visual não muda.
 */
export function ModalBase({
    aberto = true, aoFechar, aoClicarFora, rotulo, className, style, children,
}: ModalBaseProps) {
    const { containerRef, dialogProps } = useDialogA11y({ aberto, aoFechar, rotulo });

    const aoClicar = (evento: MouseEvent<HTMLDivElement>) => {
        // Só o clique NO fundo conta; o que sobe de dentro do painel não.
        if (aoClicarFora && evento.target === evento.currentTarget) aoClicarFora();
    };

    return (
        <div
            ref={containerRef}
            {...dialogProps}
            className={className}
            style={{ outline: 'none', ...style }}
            onClick={aoClicar}
        >
            {children}
        </div>
    );
}
