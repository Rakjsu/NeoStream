import { useCallback, useEffect, useMemo, useState } from 'react';
import { isContentGateOff, toCategoryIds, type ContentGateState } from '../services/contentGate';
import { estadoDoPortao, type TipoDeTitulo } from '../services/checagemDoClique';
import { carregarPortaoDoCatalogo, type FiltroDoCatalogo, type ItemDoPortao } from '../services/portaoDoCatalogo';

/**
 * 🔒 O portão parental/infantil da Home.
 *
 * As grades de Filmes e Séries filtram por `useContentFiltering`; a TV ao vivo
 * por `isLiveChannelVisible`. A Home — que é a PRIMEIRA tela do app — era a
 * única sem portão nenhum: as fileiras saíam do catálogo cru, então um filme
 * de categoria adulta aparecia na Home do perfil infantil com pôster e tudo.
 *
 * Este hook monta o que o `contentGate` (puro e já testado) pede e devolve UM
 * predicado, para as cinco fileiras e a roleta usarem o MESMO julgamento.
 */
export type TipoDoItem = TipoDeTitulo;

/** O que o portão precisa saber sobre um item para julgá-lo. */
export type ItemDaHome = ItemDoPortao;

/** Fileiras da Home, como `renderContentSection` as recebe. */
export type FileiraDaHome = 'continue' | 'series' | 'movie' | 'recommendations';

/** Item de catálogo como a Home o tem em mãos, nas três formas que existem. */
export interface ItemBrutoDaHome {
    name?: unknown;
    /** Só o "continuar assistindo" carrega o tipo DENTRO do item. */
    type?: unknown;
    category_id?: unknown;
    series_id?: unknown;
}

/**
 * Traduz o item de UMA fileira para o que o portão sabe julgar.
 *
 * Mora aqui, e não dentro do `renderContentSection`, porque é este pedaço que
 * decide se o portão recebe a categoria e o tipo CERTOS — e um guarda que só
 * confere se a Home "chama o portão" continua verde com `categoryIds: []`,
 * que é o portão sem portão. Fora da Home ele tem teste de unidade de verdade.
 */
export function descreverItemDaHome(item: ItemBrutoDaHome, fileira: FileiraDaHome): ItemDaHome {
    const kind: TipoDoItem = fileira === 'continue'
        ? (item.type === 'series' ? 'series' : 'movie')
        : (fileira === 'series' || (fileira === 'recommendations' && 'series_id' in item) ? 'series' : 'movie');
    return {
        name: typeof item.name === 'string' ? item.name : String(item.name ?? ''),
        // `undefined` = o item não carrega categoria. Lista vazia faz o portão
        // julgar só por nome (ocultos/classificação) — nunca liberar por engano.
        categoryIds: item.category_id === undefined ? [] : toCategoryIds(item.category_id),
        kind,
    };
}

export function useHomeContentGate(isKidsProfile: boolean): (item: ItemDaHome) => boolean {
    const state = useMemo<ContentGateState>(() => estadoDoPortao(isKidsProfile), [isKidsProfile]);

    const desligado = isContentGateOff(state);
    const [portao, setPortao] = useState<{ filtro: FiltroDoCatalogo } | null>(null);

    useEffect(() => {
        // Portão desligado (sem perfil infantil e sem parental valendo) é o
        // caso da maioria dos aparelhos: nenhum IPC, nenhuma varredura de
        // IndexedDB, a Home não paga nada.
        if (desligado) return;

        let cancelado = false;
        carregarPortaoDoCatalogo(state)
            .then(filtro => { if (!cancelado) setPortao({ filtro }); })
            // Falha FECHADA: sem as categorias não dá pra dizer o que é
            // adulto, e a Home é a primeira tela que a criança vê.
            .catch(() => { if (!cancelado) setPortao(null); });

        return () => { cancelado = true; };
    }, [desligado, state]);

    // Um `useCallback` só, com as saídas por dentro: devolver closures
    // diferentes por ramo derruba a compilação do React Compiler
    // (react-hooks/preserve-manual-memoization).
    return useCallback((item: ItemDaHome) => {
        if (desligado) return true;
        return portao ? portao.filtro(item) : false;
    }, [desligado, portao]);
}
