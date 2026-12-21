// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

const getEpisodeProgress = vi.fn();
const getMoviePositionById = vi.fn();
vi.mock('../services/watchProgressService', () => ({ watchProgressService: { getEpisodeProgress: (...a: unknown[]) => getEpisodeProgress(...a) } }));
vi.mock('../services/movieProgressService', () => ({ movieProgressService: { getMoviePositionById: (...a: unknown[]) => getMoviePositionById(...a) } }));

import { decidirReproducao, usePlayFlow } from './usePlayFlow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const serie = { id: 's1', type: 'series' as const, name: 'Serie' };
const filme = { id: 'm1', type: 'movie' as const, name: 'Filme' };

beforeEach(() => {
    getEpisodeProgress.mockReset();
    getMoviePositionById.mockReset();
});

describe('decidirReproducao', () => {
    it('serie com progresso no meio pergunta se quer retomar', () => {
        getEpisodeProgress.mockReturnValue({ currentTime: 600, duration: 1200 });
        const d = decidirReproducao(serie, 2, 3);
        expect(d.acao).toBe('perguntar');
        if (d.acao === 'perguntar') expect(d.pendente).toMatchObject({ id: 's1', season: 2, episode: 3, currentTime: 600, duration: 1200 });
        expect(getEpisodeProgress).toHaveBeenCalledWith('s1', 2, 3);
    });

    it('serie quase no fim (95%) toca do inicio, sem perguntar', () => {
        getEpisodeProgress.mockReturnValue({ currentTime: 1140, duration: 1200 });
        expect(decidirReproducao(serie, 1, 1).acao).toBe('tocar');
    });

    it('serie com 10 s ou menos de progresso toca do inicio', () => {
        getEpisodeProgress.mockReturnValue({ currentTime: 10, duration: 1200 });
        expect(decidirReproducao(serie, 1, 1).acao).toBe('tocar');
    });

    it('serie sem progresso usa temporada 1 episodio 1 na consulta', () => {
        getEpisodeProgress.mockReturnValue(null);
        expect(decidirReproducao(serie).acao).toBe('tocar');
        expect(getEpisodeProgress).toHaveBeenCalledWith('s1', 1, 1);
    });

    it('filme toca direto, ja na posicao salva', () => {
        getMoviePositionById.mockReturnValue({ currentTime: 321 });
        const d = decidirReproducao(filme);
        expect(d).toEqual({ acao: 'tocar', conteudo: { id: 'm1', type: 'movie', name: 'Filme', resumeTime: 321 } });
    });
});

describe('usePlayFlow', () => {
    function montar() {
        let api!: ReturnType<typeof usePlayFlow>;
        function H() { api = usePlayFlow(); return null; }
        const root = createRoot(document.createElement('div'));
        act(() => root.render(<H />));
        return { get: () => api, root };
    }

    it('retomar leva ao player na posicao salva e limpa a pergunta', () => {
        getEpisodeProgress.mockReturnValue({ currentTime: 600, duration: 1200 });
        const { get } = montar();
        act(() => get().aoTocar(serie, 1, 2));
        expect(get().pendingPlay).not.toBeNull();
        expect(get().playingContent).toBeNull();
        act(() => get().retomar());
        expect(get().pendingPlay).toBeNull();
        expect(get().playingContent).toMatchObject({ id: 's1', season: 1, episode: 2, resumeTime: 600 });
    });

    it('recomecar toca do zero e cancelar so fecha a pergunta', () => {
        getEpisodeProgress.mockReturnValue({ currentTime: 600, duration: 1200 });
        const { get } = montar();
        act(() => get().aoTocar(serie, 1, 2));
        act(() => get().recomecar());
        expect(get().playingContent?.resumeTime).toBe(0);
        act(() => get().setPlayingContent(null));
        act(() => get().aoTocar(serie, 1, 2));
        act(() => get().cancelar());
        expect(get().pendingPlay).toBeNull();
        expect(get().playingContent).toBeNull();
    });
});
