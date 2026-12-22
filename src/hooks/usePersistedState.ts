import { useCallback, useState } from 'react';

function ler<T>(chave: string, inicial: T, validar: (valor: unknown) => T | undefined): T {
    try {
        const bruto = localStorage.getItem(chave);
        if (bruto === null) return inicial;
        const valido = validar(JSON.parse(bruto));
        return valido === undefined ? inicial : valido;
    } catch {
        return inicial;
    }
}

/**
 * useState que lembra o valor no localStorage.
 *
 * O valor lido NUNCA e confiado: `validar` devolve o valor limpo ou
 * `undefined` (lixo, tipo errado, opcao que nao existe mais), e nesse caso
 * vale o `inicial`. So grava quando quem chama troca o valor (nao na
 * montagem). Se a `chave` muda (outro perfil), o valor e relido.
 */
export function usePersistedState<T>(
    chave: string,
    inicial: T,
    validar: (valor: unknown) => T | undefined,
): [T, (valor: T) => void] {
    const [estado, setEstado] = useState(() => ({ chave, valor: ler(chave, inicial, validar) }));
    let atual = estado;
    if (estado.chave !== chave) {
        atual = { chave, valor: ler(chave, inicial, validar) };
        setEstado(atual);
    }

    const definir = useCallback((valor: T) => {
        setEstado({ chave, valor });
        try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* disco cheio / modo privado: segue so na memoria */ }
    }, [chave]);

    return [atual.valor, definir];
}
