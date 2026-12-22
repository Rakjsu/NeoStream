import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const detalhes = vi.hoisted(() => ({ fetchEpisodeDetails: vi.fn() }));
vi.mock('../services/tmdb', () => detalhes);

import { useEpisodeTitle, isGenericTitle } from './useEpisodeTitle';

/**
 * N129 — o titulo do episodio no player vinha fixo em "Episodio N" (pt). O
 * rotulo agora chega por parametro (idioma da tela) e a deteccao de titulo
 * generico reconhece "Episodio/Episode N" em qualquer idioma.
 */

let container: HTMLDivElement;
let root: Root;
const saida = () => container.textContent;

function Sonda(props: { rotulo?: string; titulo?: string }) {
    return <span>{useEpisodeTitle(undefined, 1, 3, [{ episode_num: 3, title: props.titulo }], props.rotulo)}</span>;
}

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    detalhes.fetchEpisodeDetails.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('useEpisodeTitle — idioma', () => {
    it('usa o rotulo recebido (ingles) para titulo generico', () => {
        act(() => { root.render(<Sonda rotulo="Episode" titulo="S01E03" />); });
        expect(saida()).toBe('Episode 3');
    });

    it('usa o rotulo recebido (espanhol) com titulo de verdade', () => {
        act(() => { root.render(<Sonda rotulo="Episodio" titulo="O Retorno" />); });
        expect(saida()).toBe('Episodio 3 - O Retorno');
    });

    it('sem rotulo continua em portugues', () => {
        act(() => { root.render(<Sonda titulo="" />); });
        expect(saida()).toBe('Epis\u00f3dio 3');
    });
});

describe('isGenericTitle — qualquer idioma', () => {
    it.each(['Episodio 3', 'Episode 3', 'episódio 3', 'S01E03', '', 'Ep 3'])('"%s" e generico', titulo => {
        expect(isGenericTitle({ episode_num: 3, title: titulo }, 'Episode')).toBe(true);
    });

    it('titulo de verdade nao e generico, nem "Episodio 4" no episodio 3', () => {
        expect(isGenericTitle({ episode_num: 3, title: 'O Retorno' })).toBe(false);
        expect(isGenericTitle({ episode_num: 3, title: 'Episodio 4' })).toBe(false);
    });
});
