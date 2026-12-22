import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * 📣 Abrir a ficha de uma SÉRIE consome o selo de "episódio novo" (#N-selo).
 *
 * Só a tela Séries chamava `markSeen`: abrir a mesma série pela Início, pelos
 * Favoritos ou pelo Ver depois deixava o selo aceso. A ficha é o ponto comum e
 * só monta depois do portão parental. A ficha é montada DE VERDADE (react-dom/client
 * + act); só o serviço de episódios novos é espiado.
 *
 *   1. ficha de série aberta -> marca a série (uma vez);
 *   2. ficha de FILME com o mesmo id -> não marca;
 *   3. ficha suspensa (player por cima) -> não marca; ao voltar marca uma vez;
 *   4. re-render da ficha aberta -> não grava de novo.
 */

const markSeen = vi.fn();
vi.mock('../services/newEpisodesService', () => ({ newEpisodesService: { markSeen: (...a: unknown[]) => markSeen(...a) } }));

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

vi.mock('../services/tmdb', () => ({
    resolveSeriesDetails: vi.fn(async () => null),
    resolveMovieDetails: vi.fn(async () => null),
    fetchMovieTrailer: vi.fn(async () => null),
    fetchSeriesTrailer: vi.fn(async () => null),
    fetchCollection: vi.fn(async () => null),
    fetchSimilarByTmdbId: vi.fn(async () => []),
    fetchCastByTmdbId: vi.fn(async () => []),
    fetchPersonFilmography: vi.fn(async () => []),
}));

vi.mock('../services/catalogTitleIndex', () => ({
    getCatalogTitleIndex: vi.fn(async () => ({ movies: new Map(), series: new Map() })),
}));

vi.mock('../services/watchProgressService', () => ({
    watchProgressService: {
        getSeriesProgress: () => ({ lastSeason: 1, lastEpisode: 1 }),
        getLastWatchedEpisode: () => null,
        getEpisodeProgress: () => null,
        isEpisodeWatched: () => false,
        clearEpisodeProgress: vi.fn(),
        markEpisodeWatched: vi.fn(),
    },
}));

vi.mock('../services/movieProgressService', () => ({
    movieProgressService: { getMoviePositionById: () => null, getProgress: () => null, isWatched: () => false, markWatched: vi.fn(), clearProgress: vi.fn() },
}));

vi.mock('../services/watchLater', () => ({
    watchLaterService: { has: () => false, add: vi.fn(), remove: vi.fn() },
}));

vi.mock('../services/favoritesService', () => ({
    favoritesService: { has: () => false, toggle: vi.fn() },
}));

vi.mock('../services/queueService', () => ({
    queueService: { has: () => false, add: vi.fn(), remove: vi.fn() },
}));

vi.mock('../services/downloadService', () => ({
    downloadService: {
        getOfflineFilePath: () => null,
        getOfflineEpisodePath: () => null,
        isDownloaded: () => false,
        isEpisodeInQueue: () => false,
        isMovieInQueue: () => false,
        addDownload: vi.fn(),
        on: vi.fn(), off: vi.fn(),
        isDownloading: () => false,
        getProgress: () => null,
    },
}));

vi.mock('../services/traktService', () => ({
    isTraktConnected: () => false,
    traktRate: vi.fn(async () => undefined),
}));

vi.mock('../services/personalMarksService', () => ({
    allTags: () => [],
    getMark: () => ({}),
    setRating: vi.fn(),
    toggleTag: vi.fn(),
}));

vi.mock('../services/profileService', () => ({
    profileService: { getActiveProfile: () => null },
}));

vi.mock('./CastDeviceSelector', () => ({ CastDeviceSelector: () => null }));

import { ContentDetailModal } from './ContentDetailModal';
import { languageService } from '../services/languageService';

/** Espera uma CONDIÇÃO (nunca um número fixo de voltas). */
async function esperar(condicao: () => boolean, oQue: string) {
    for (let i = 0; i < 400; i++) {
        if (condicao()) return;
        await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    }
    throw new Error(`nao aconteceu: ${oQue}`);
}

describe('ficha de serie consome o selo de episodio novo', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        languageService.setLanguage('pt');
        markSeen.mockReset();
        Object.defineProperty(window, 'ipcRenderer', {
            configurable: true,
            writable: true,
            value: { invoke: vi.fn(async () => ({ success: false })), send: vi.fn(), on: vi.fn(), off: vi.fn() },
        });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => { root.unmount(); });
        container.remove();
    });

    async function montar(tipo: 'series' | 'movie', suspended = false, id = '7') {
        await act(async () => {
            root.render(
                <ContentDetailModal
                    onClose={() => { }}
                    contentId={id}
                    contentType={tipo}
                    suspended={suspended}
                    contentData={{ name: 'Titulo de Teste', cover: 'https://exemplo.invalido/capa.jpg' }}
                    onPlay={() => { }}
                />
            );
        });
        await esperar(() => !!container.textContent?.includes('Titulo de Teste'), 'ficha na tela');
    }

    it('abrir a ficha de serie marca a serie como vista, uma vez', async () => {
        await montar('series');
        expect(markSeen).toHaveBeenCalledTimes(1);
        expect(markSeen).toHaveBeenCalledWith('7');
        await montar('series');
        expect(markSeen).toHaveBeenCalledTimes(1);
    });

    it('filme com o mesmo id nao marca serie', async () => {
        await montar('movie');
        expect(markSeen).not.toHaveBeenCalled();
    });

    it('ficha suspensa nao marca; ao voltar marca uma vez so', async () => {
        await montar('series', true);
        expect(markSeen).not.toHaveBeenCalled();
        await montar('series', false);
        expect(markSeen).toHaveBeenCalledTimes(1);
        await montar('series', true);
        await montar('series', false);
        expect(markSeen).toHaveBeenCalledTimes(1);
    });
});
