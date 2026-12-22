import { useEffect, useRef } from 'react';
import { diagnosticsService } from '../services/diagnosticsService';

/**
 * Descoberta periodica de aparelhos de cast (#N106).
 *
 * - Roda uma vez ao montar e depois a cada `intervaloMs`, mas NAO varre a rede
 *   enquanto a janela esta oculta/minimizada.
 * - Ao voltar a ficar visivel, descobre na hora (a lista nao fica velha).
 * - So mexe na lista de aparelhos: uma transmissao em andamento vive no
 *   processo principal e nao depende deste laco.
 */
export function useDescobertaPeriodica(descobrir: () => Promise<unknown>, intervaloMs: number): void {
    const descobrirRef = useRef(descobrir);
    useEffect(() => { descobrirRef.current = descobrir; });

    useEffect(() => {
        const rodar = () => {
            if (document.hidden) return;
            void descobrirRef.current();
        };
        const primeira = setTimeout(rodar, 0);
        const intervalo = setInterval(rodar, intervaloMs);
        const aoMudarVisibilidade = () => { if (!document.hidden) rodar(); };
        document.addEventListener('visibilitychange', aoMudarVisibilidade);
        return () => {
            clearTimeout(primeira);
            clearInterval(intervalo);
            document.removeEventListener('visibilitychange', aoMudarVisibilidade);
        };
    }, [intervaloMs]);
}

/**
 * Registra so a PRIMEIRA falha seguida da descoberta (console + diagnostico);
 * as repeticoes a cada ciclo ficam em silencio ate uma descoberta dar certo.
 * Devolve o novo valor de `jaFalhou`.
 */
export function registrarFalhaDaDescoberta(rotulo: string, error: unknown, jaFalhou: boolean): boolean {
    if (jaFalhou) return true;
    console.error(`❌ ${rotulo} discovery error:`, error);
    diagnosticsService.record({
        time: new Date().toISOString(),
        level: 'warn',
        message: `${rotulo} discovery failed: ${error instanceof Error ? error.message : String(error)}`,
    });
    return true;
}
