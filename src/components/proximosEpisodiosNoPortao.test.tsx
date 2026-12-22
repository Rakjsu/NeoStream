import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { NextEpisodes } from './NextEpisodes';
import { watchProgressService, type SeriesProgress } from '../services/watchProgressService';

/**
 * ⏭️ "Próximos episódios": série barrada pelo portão não vira card, e o filtro
 * vem ANTES do corte de 12 — a fileira não fica curta só porque as mais
 * recentes eram barradas. Montada de verdade; o progresso é dublê.
 */
let container: HTMLDivElement;
let root: Root;

const SERIES = Array.from({ length: 16 }, (_, i) => ({
    series_id: i + 1, name: `Serie ${String(i + 1).padStart(2, '0')}`, cover: '', category_id: i < 3 ? 'adulta' : 'livre',
}));

beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // Série 1 é a mais recente; as 3 mais recentes são as barradas.
    vi.spyOn(watchProgressService, 'getContinueWatching').mockReturnValue(new Map(SERIES.map((s, i) => [
        String(s.series_id),
        {
            seriesId: String(s.series_id), seriesName: s.name, lastWatchedSeason: 1, lastWatchedEpisode: 1,
            lastWatchedAt: 10_000 - i, episodeCount: 5, completedCount: 1,
        } as SeriesProgress,
    ])));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.restoreAllMocks();
});

const cards = () => container.querySelectorAll('.content-card').length;

describe('NextEpisodes e o portão', () => {
    it('filtra antes do corte de 12: sobram 12 cards, nenhum barrado', async () => {
        await act(async () => {
            root.render(<MemoryRouter><NextEpisodes allSeries={SERIES} passaNoPortao={item => item.categoryIds[0] !== 'adulta'} /></MemoryRouter>);
        });
        expect(cards()).toBe(12);
        expect(container.textContent).not.toContain('Serie 01');
        expect(container.textContent).not.toContain('Serie 03');
        expect(container.textContent).toContain('Serie 04');
    });

    it('portão ainda carregando (nada passa): a fileira some em vez de piscar título barrado', async () => {
        await act(async () => {
            root.render(<MemoryRouter><NextEpisodes allSeries={SERIES} passaNoPortao={() => false} /></MemoryRouter>);
        });
        expect(cards()).toBe(0);
    });

    it('sem filtro (tudo passa): as 12 mais recentes, como sempre', async () => {
        await act(async () => {
            root.render(<MemoryRouter><NextEpisodes allSeries={SERIES} passaNoPortao={() => true} /></MemoryRouter>);
        });
        expect(cards()).toBe(12);
        expect(container.textContent).toContain('Serie 01');
    });
});
