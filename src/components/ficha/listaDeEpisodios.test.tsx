// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * N020: a linha de episodio era um <div onClick> -- sem Tab, sem Enter/Espaco.
 * Agora a parte principal da linha e um <button> (o leitor de tela e o teclado
 * enxergam), com aria-current no selecionado.
 */
import { ListaDeEpisodios } from './ListaDeEpisodios';

describe('ListaDeEpisodios: acessibilidade por teclado', () => {
    let container: HTMLDivElement;
    let root: Root;
    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => { act(() => root.unmount()); container.remove(); });

    function montar(setSelectedEpisode: (n: number) => void) {
        return act(async () => {
            root.render(
                <ListaDeEpisodios
                    narrow={false} contentId="1" loading={false} loadError={false}
                    seasons={['1']} selectedSeason={1} setSelectedSeason={vi.fn()}
                    episodes={[{ id: 1, episode_num: 1, title: 'Um' }, { id: 2, episode_num: 2, title: 'Dois' }]}
                    selectedEpisode={2} setSelectedEpisode={setSelectedEpisode as never}
                    episodeProgressMap={new Map()} castSeason={async () => { }} castingSeason={false}
                    castSeasonMsg={null} setRefresh={vi.fn()} setRetryNonce={vi.fn()}
                />,
            );
        });
    }

    it('cada episodio tem um <button type=button> focavel e o selecionado leva aria-current', async () => {
        await montar(vi.fn());
        const linhas = container.querySelectorAll('[data-testid="ficha-episodio"]');
        expect(linhas.length).toBe(2);
        const botoes = [...linhas].map(l => l.querySelector('button[type="button"]:not([title])') as HTMLButtonElement);
        expect(botoes.every(Boolean)).toBe(true);
        expect(botoes[0].textContent).toContain('Um');
        expect(botoes[0].hasAttribute('aria-current')).toBe(false);
        expect(botoes[1].getAttribute('aria-current')).toBe('true');
    });

    it('clicar (o que Enter/Espaco disparam num botao) seleciona o episodio', async () => {
        const sel = vi.fn();
        await montar(sel);
        const btn = container.querySelector('[data-testid="ficha-episodio"] button[type="button"]:not([title])') as HTMLButtonElement;
        await act(async () => { btn.click(); });
        expect(sel).toHaveBeenCalledWith(1);
    });
});
