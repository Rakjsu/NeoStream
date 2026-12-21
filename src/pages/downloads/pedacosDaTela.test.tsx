/**
 * Os pedaços tirados de Downloads.tsx fazem o que a página fazia.
 * Cobre o que os testes de tela não pegavam: aviso do teto do provedor,
 * "Retomar" do filme, resumo do enredo da série e o botão de excluir da
 * gravação que ainda está gravando.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DownloadItem } from '../../services/downloadService';

const h = vi.hoisted(() => ({ resume: vi.fn(), limite: 1 }));

vi.mock('../../services/downloadService', () => ({
    downloadService: {
        getMaxConcurrent: () => 3,
        setMaxConcurrent: () => undefined,
        ensureProviderMaxConnections: async () => h.limite,
        isNightOnly: () => false,
        setNightOnly: () => undefined,
        isSmartDownloads: () => false,
        setSmartDownloads: () => undefined,
        resumeDownload: h.resume,
        pauseDownload: () => undefined,
        formatBytes: (n: number) => `${n} B`,
    },
}));

import { QueueSettingsCard } from './QueueSettingsCard';
import { MovieDetailModal } from './MovieDetailModal';
import { SeriesDetailModal } from './SeriesDetailModal';
import { RecordingsPanel } from './RecordingsPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const t = (_s: string, k: string) => k;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    h.resume.mockReset();
    h.limite = 1;
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

describe('pedaços da tela de Downloads', () => {
    it('cartão da fila avisa quando o teto do provedor é menor que o escolhido', async () => {
        await act(async () => { root.render(<QueueSettingsCard t={t} />); });
        expect(host.textContent).toContain('providerLimit');
    });

    it('cartão da fila não avisa quando o teto do provedor cobre a escolha', async () => {
        h.limite = 5;
        await act(async () => { root.render(<QueueSettingsCard t={t} />); });
        expect(host.textContent).not.toContain('providerLimit');
    });

    it('modal do filme: "Retomar" retoma o download do filme', () => {
        const movie = { id: 'mv1', name: 'F', type: 'movie', status: 'paused', progress: 40, url: '', cover: '', size: 1, createdAt: 1, downloadedBytes: 0 } as DownloadItem;
        act(() => root.render(<MovieDetailModal t={t} movie={movie} setMovieModal={() => undefined} handlePlayOfflineMovie={async () => undefined} />));
        const btn = host.querySelector('.resume-download-btn') as HTMLButtonElement;
        act(() => btn.click());
        expect(h.resume).toHaveBeenCalledWith('mv1');
    });

    it('modal da série corta o enredo em 200 caracteres', () => {
        const series = { seriesName: 'S', cover: '', plot: 'x'.repeat(250), seasons: [{ season: 1, episodes: [] }] } as never;
        act(() => root.render(<SeriesDetailModal t={t} series={series} selectedSeason={1} selectedEpisode={1} setSeriesModal={() => undefined} handlePlayOfflineEpisode={async () => undefined} handleResumeDownload={async () => undefined} />));
        expect(host.textContent).toContain('x'.repeat(200) + '...');
        expect(host.textContent).not.toContain('x'.repeat(201));
    });

    it('painel de gravações: gravação em andamento não pode ser apagada', () => {
        const recs = [{ name: 'a.ts', path: 'C:/a.ts', sizeBytes: 1, mtimeMs: 1, recording: true }];
        act(() => root.render(
            <RecordingsPanel t={t} recordings={recs} setPlayingRecording={() => undefined} protectedRecs={new Set()}
                setProtectedRecs={() => undefined} activeRecs={[]} setActiveRecs={() => undefined} recTick={0}
                renamingPath={null} setRenamingPath={() => undefined} renameValue="" setRenameValue={() => undefined}
                convertingPath={null} setConvertingPath={() => undefined} dvrMsg="" setDvrMsg={() => undefined}
                faxina={null} thumbs={{}} loadRecordings={async () => undefined} confirmRename={async () => undefined} />,
        ));
        const apagar = host.querySelector('button[title="delete"]') as HTMLButtonElement;
        expect(apagar).not.toBeNull();
        expect(apagar.disabled).toBe(true);
    });
});
