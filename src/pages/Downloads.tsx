import { useState, useEffect, useCallback } from 'react';
import { AgendaPanel } from '../components/AgendaPanel';
import { Download, Trash2, Play, FolderOpen, RefreshCw, HardDrive, Film, Tv, AlertTriangle, X } from 'lucide-react';
import { downloadService, resumoDaSerie } from '../services/downloadService';
import type { DownloadItem, StorageInfo } from '../services/downloadService';
import { useLanguage } from '../services/languageService';
import { getDvrMaxAgeDays, getProtectedRecordings, pickExpiredRecordings, renameProtectedRecording, setDvrMaxAgeDays } from '../services/dvrSweep';
import AsyncVideoPlayer from '../components/AsyncVideoPlayer';
import { urlDeArquivoLocal } from '../utils/urlDeArquivoLocal';
import { downloadsStyles } from './downloads/downloadsStyles';
import type { SeriesGroup, ResultadoFaxina, RecordingFile, ActiveRec } from './downloads/tipos';
import { RecordingsPanel } from './downloads/RecordingsPanel';
import { QueueSettingsCard } from './downloads/QueueSettingsCard';
import { SeriesDetailModal } from './downloads/SeriesDetailModal';
import type { SeriesModalState } from './downloads/SeriesDetailModal';
import { MovieDetailModal } from './downloads/MovieDetailModal';
import type { MovieModalState } from './downloads/MovieDetailModal';
import { useFlashMessage } from '../hooks/useFlashMessage';

// DVR auto-sweep runs at most once per app session — e só com o painel de
// Gravações ABERTO (D182): é lá que mora o botão que liga e explica a regra,
// e é lá que o resultado da varredura aparece.
let sweptThisSession = false;

export function Downloads() {
    const [downloads, setDownloads] = useState<DownloadItem[]>([]);
    const [groupedData, setGroupedData] = useState<{ movies: DownloadItem[]; series: SeriesGroup[] }>({ movies: [], series: [] });
    const [activeTab, setActiveTab] = useState<'all' | 'movies' | 'series'>('all');
    const [storageInfo, setStorageInfo] = useState<StorageInfo>({
        used: 0,
        total: 100 * 1024 * 1024 * 1024,
        available: 100 * 1024 * 1024 * 1024,
        downloadsPath: ''
    });
    const { t } = useLanguage();

    // Delete confirmation modal state
    // 🗑️ O mesmo modal serve ao filme e à SÉRIE: apagar série é recursivo
    // (todos os episódios + a pasta) e era feito num clique, sem perguntar
    // nada, enquanto o filme sozinho — que apaga um arquivo só — perguntava.
    const [deleteModal, setDeleteModal] = useState<{ isOpen: boolean; item: DownloadItem | null; series: SeriesGroup | null }>({
        isOpen: false,
        item: null,
        series: null
    });

    // Series detail modal state
    const [seriesModal, setSeriesModal] = useState<SeriesModalState>({
        isOpen: false,
        series: null,
        selectedSeason: 1,
        selectedEpisode: 1
    });

    // Movie detail modal state
    const [movieModal, setMovieModal] = useState<MovieModalState>({
        isOpen: false,
        movie: null
    });

    // Live TV recordings (DVR files on disk)
    const [showRecordings, setShowRecordings] = useState(false);
    const [showAgenda, setShowAgenda] = useState(false);
    const [recordings, setRecordings] = useState<RecordingFile[]>([]);
    const [playingRecording, setPlayingRecording] = useState<RecordingFile | null>(null);
    const [dvrMaxAge, setDvrMaxAge] = useState(() => getDvrMaxAgeDays());
    const [protectedRecs, setProtectedRecs] = useState<Set<string>>(() => getProtectedRecordings());
    // ⏺ Item 16: gravações ATIVAS (2+ canais em paralelo) com progresso ao vivo.
    const [activeRecs, setActiveRecs] = useState<ActiveRec[]>([]);
    const [recTick, setRecTick] = useState(() => Date.now());
    const [renamingPath, setRenamingPath] = useState<string | null>(null);
    const [renameValue, setRenameValue] = useState('');
    // 🎞️/📤 conversão e exportação + 🖼️ thumbnails cacheadas por path.
    const [convertingPath, setConvertingPath] = useState<string | null>(null);
    const { message: dvrMsg, show: avisarDvr } = useFlashMessage(6000);
    const { message: avisoDeArquivo, show: avisarArquivo, clear: limparAvisoDeArquivo } = useFlashMessage(6000);
    // 🧹 D182: a faxina apagava arquivos do disco sem dizer uma palavra — nem
    // quantos saíram, nem quais falharam. Fica na tela até sair da página:
    // roda uma vez por sessão, então é o único registro de que aconteceu.
    const [faxina, setFaxina] = useState<ResultadoFaxina | null>(null);
    const [thumbs, setThumbs] = useState<Record<string, string>>({});

    useEffect(() => {
        if (!showRecordings) return;
        let cancelled = false;
        const poll = async () => {
            const result = await window.ipcRenderer.invoke('dvr:active').catch(() => null) as
                { success?: boolean; recordings?: ActiveRec[] } | null;
            if (cancelled) return;
            setActiveRecs(result?.success ? result.recordings ?? [] : []);
            setRecTick(Date.now());
        };
        void poll();
        const timer = window.setInterval(() => { void poll(); }, 2000);
        return () => { cancelled = true; window.clearInterval(timer); };
    }, [showRecordings]);

    // `varrer` só vem verdadeiro do efeito do painel ABERTO: a lista também é
    // lida com o painel fechado (a contagem do botão ⏺), e abrir a página de
    // Downloads não pode apagar gravação nenhuma (D182).
    const loadRecordings = useCallback(async (varrer = false) => {
        try {
            const result = await window.ipcRenderer.invoke('dvr:list-files');
            let files: RecordingFile[] = result?.success ? result.files : [];
            // Auto-sweep: delete recordings older than the configured limit (once per session)
            if (varrer && !sweptThisSession) {
                sweptThisSession = true;
                const dias = getDvrMaxAgeDays();
                const expired = pickExpiredRecordings(files, dias, Date.now(), getProtectedRecordings());
                if (expired.length > 0) {
                    // O `dvr:delete-file` não LANÇA quando falha — devolve
                    // `{ success: false, error }` (arquivo em uso, fora da
                    // pasta). O catch vazio de antes não via nenhuma das duas.
                    let apagadas = 0;
                    let falhas = 0;
                    let erro = '';
                    for (const file of expired) {
                        try {
                            const res = await window.ipcRenderer.invoke('dvr:delete-file', { path: file.path }) as { success?: boolean; error?: string } | null | undefined;
                            if (res?.success) {
                                apagadas++;
                            } else {
                                falhas++;
                                if (!erro) erro = res?.error || '';
                            }
                        } catch (err) {
                            falhas++;
                            if (!erro) erro = String(err);
                        }
                    }
                    setFaxina({ apagadas, falhas, dias, erro });
                    const refreshed = await window.ipcRenderer.invoke('dvr:list-files');
                    files = refreshed?.success ? refreshed.files : files;
                }
            }
            setRecordings(files);
        } catch {
            setRecordings([]);
        }
    }, []);

    useEffect(() => {
        queueMicrotask(() => {
            void loadRecordings(showRecordings);
        });
    }, [loadRecordings, showRecordings]);

    // ⏺ A lista é uma FOTOGRAFIA do `dvr:list-files`: o campo `recording` vale
    // só no instante da consulta. Quando a gravação termina sozinha — fim do
    // agendamento, provedor caiu, ⏹ dado em outra janela — o painel "🔴 ao
    // vivo" esvazia pelo poll, mas a linha do arquivo fica com o selo GRAVANDO
    // e com os quatro botões travados até alguém fechar e reabrir o painel.
    // O main já avisa: é o mesmo `dvr:stopped` que o DvrNotifyBridge escuta.
    useEffect(() => {
        const aoTerminar = () => { void loadRecordings(); };
        window.ipcRenderer.on('dvr:stopped', aoTerminar);
        return () => window.ipcRenderer.off('dvr:stopped', aoTerminar);
    }, [loadRecordings]);

    // 🖼️ Thumbnails das gravações (frame ~30s, gerado e cacheado no main).
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            for (const rec of recordings) {
                if (cancelled || rec.recording) continue;
                try {
                    const result = await window.ipcRenderer.invoke('dvr:thumbnail', { path: rec.path }) as { success: boolean; path?: string };
                    if (!cancelled && result?.success && result.path) {
                        setThumbs(prev => (prev[rec.path] === result.path ? prev : { ...prev, [rec.path]: result.path! }));
                    }
                } catch { /* fica no emoji */ }
            }
        })();
        return () => { cancelled = true; };
    }, [recordings]);

    // 🔐 Renomear move a gravação pra um caminho NOVO, e a marca de protegida
    // é guardada por CAMINHO: sem migrar a entrada, renomear desligava a
    // proteção em silêncio e a auto-faxina (logo ali no loadRecordings) levava
    // justamente o arquivo que a pessoa marcou pra guardar. O state anda junto
    // porque é dele que sai o 🔐 da lista.
    const confirmRename = async () => {
        if (!renamingPath) return;
        const result = await window.ipcRenderer.invoke('dvr:rename-file', { path: renamingPath, name: renameValue }) as { success: boolean; path?: string; error?: string };
        setRenamingPath(null);
        if (result?.success) {
            if (result.path) setProtectedRecs(new Set(renameProtectedRecording(renamingPath, result.path)));
            void loadRecordings();
            return;
        }
        // O main sabe o porquê ("já existe uma gravação com esse nome",
        // "arquivo fora da pasta") e esse texto morria aqui: a linha sumia da
        // tela e voltava com o nome velho, sem uma palavra.
        avisarDvr(result?.error || t('downloads', 'renameFail'));
    };

    // As listas saem da memória do serviço: de graça, pode correr a cada
    // progresso.
    const loadData = useCallback(() => {
        setDownloads(downloadService.getDownloads());
        setGroupedData(downloadService.getDownloadsGrouped());
    }, []);

    // 💽 O espaço em disco NÃO: ele custa um IPC que varre a pasta inteira de
    // downloads (readdirSync + statSync por entrada, recursivo) no event loop
    // do processo principal — o mesmo que está lendo os sockets do download.
    // Estava amarrado ao evento de progresso, que sai 4 vezes por segundo no
    // caminho paralelo e UMA VEZ POR CHUNK DE SOCKET no caminho de conexão
    // única (~80/s a 5 MB/s). O app varria a árvore de arquivos 80 vezes por
    // segundo pra redesenhar uma barrinha, com o custo caindo justamente em
    // quem está baixando.
    const loadStorage = useCallback(async () => {
        setStorageInfo(await downloadService.getStorageInfo());
    }, []);

    useEffect(() => {
        queueMicrotask(() => {
            loadData();
            void loadStorage();
        });

        // Subscribe to download events
        const handleUpdate = () => loadData();
        // Só quando o disco muda de tamanho de um jeito que a pessoa liga.
        const handleDiskChange = () => { loadData(); void loadStorage(); };
        downloadService.on('added', handleDiskChange);
        downloadService.on('progress', handleUpdate);
        // ⏸ O pausar muda o status no próprio item e depois o main para de
        // mandar progresso: sem ouvir o 'paused', o card e o modal da série
        // seguiam desenhando "baixando" (D180).
        downloadService.on('paused', handleUpdate);
        downloadService.on('completed', handleDiskChange);
        downloadService.on('deleted', handleDiskChange);
        downloadService.on('cancelled', handleDiskChange);

        return () => {
            downloadService.off('added', handleDiskChange);
            downloadService.off('progress', handleUpdate);
            downloadService.off('paused', handleUpdate);
            downloadService.off('completed', handleDiskChange);
            downloadService.off('deleted', handleDiskChange);
            downloadService.off('cancelled', handleDiskChange);
        };
    }, [loadData, loadStorage]);

    const selectedSeriesName = seriesModal.series?.seriesName;

    // Sync modal data when groupedData changes (e.g., after delete)
    useEffect(() => {
        if (seriesModal.isOpen && selectedSeriesName) {
            const updatedSeries = groupedData.series.find(
                (s: SeriesGroup) => s.seriesName === selectedSeriesName
            );
            if (updatedSeries) {
                queueMicrotask(() => {
                    setSeriesModal(prev => ({
                        ...prev,
                        series: updatedSeries
                    }));
                });
            } else {
                // Series no longer exists (all episodes deleted), close modal
                queueMicrotask(() => {
                    setSeriesModal({ isOpen: false, series: null, selectedSeason: 1, selectedEpisode: 1 });
                });
            }
        }
    }, [groupedData, seriesModal.isOpen, selectedSeriesName]);

    const handleDeleteClick = (item: DownloadItem) => {
        setDeleteModal({ isOpen: true, item, series: null });
    };

    const handleDeleteSeriesClick = (series: SeriesGroup) => {
        setDeleteModal({ isOpen: true, item: null, series });
    };

    const handleDeleteConfirm = async () => {
        if (deleteModal.item) {
            await downloadService.deleteDownload(deleteModal.item.id);
        } else if (deleteModal.series) {
            await downloadService.deleteSeries(deleteModal.series.seriesName);
        }
        setDeleteModal({ isOpen: false, item: null, series: null });
    };

    const handleDeleteCancel = () => {
        setDeleteModal({ isOpen: false, item: null, series: null });
    };

    const handleCardClick = (item: DownloadItem) => {
        // Open movie modal when clicking on a movie card
        if (item.type === 'movie') {
            setMovieModal({ isOpen: true, movie: item });
        }
    };

    const handleSeriesClick = (series: SeriesGroup) => {
        // Refresh data before opening modal to get latest status
        const freshData = downloadService.getDownloadsGrouped();
        setGroupedData(freshData);

        // Find the updated series data
        const updatedSeries = freshData.series.find((s: SeriesGroup) => s.seriesName === series.seriesName);
        if (!updatedSeries) return;

        // Open series modal with first available season and episode
        const firstSeason = updatedSeries.seasons[0]?.season || 1;
        const firstEpisode = updatedSeries.seasons[0]?.episodes[0]?.episode || 1;
        setSeriesModal({
            isOpen: true,
            series: updatedSeries,
            selectedSeason: firstSeason,
            selectedEpisode: firstEpisode
        });
    };

    // Abre o arquivo no player do sistema (VLC, Media Player...). O main devolve
    // { success: false } quando nao acha o arquivo ou o sistema recusa: antes isso
    // nem era lido e o modal fechava como se tivesse dado certo.
    const abrirNoPlayerDoSistema = async (caminho: string): Promise<boolean> => {
        try {
            const r = await window.ipcRenderer.invoke('download:open-file', caminho) as { success?: boolean } | undefined;
            if (r?.success === false) {
                avisarArquivo(t('downloads', 'openFileFail'));
                return false;
            }
            return true;
        } catch (e) {
            console.error('Failed to open file:', e);
            avisarArquivo(t('downloads', 'openFileFail'));
            return false;
        }
    };

    const handlePlayOfflineEpisode = async (episode: DownloadItem) => {
        if (!episode.filePath) return;
        if (!(await abrirNoPlayerDoSistema(episode.filePath))) return;
        limparAvisoDeArquivo();
        setSeriesModal({ isOpen: false, series: null, selectedSeason: 1, selectedEpisode: 1 });
    };

    const handleOpenFolder = async () => {
        await downloadService.openDownloadsFolder();
    };

    const handleResumeDownload = async (item: DownloadItem) => {
        await downloadService.resumeDownload(item.id);
        // O retomar só devolve o item à fila ('pending') e não emite nada
        // até a fila andar: sem recarregar, o botão seguia dizendo "Retomar"
        // para um item que já estava na fila (D180).
        loadData();
    };

    // Play movie in system default player
    const handlePlayOfflineMovie = async (movie: DownloadItem) => {
        if (!movie.filePath) return;
        if (!(await abrirNoPlayerDoSistema(movie.filePath))) return;
        limparAvisoDeArquivo();
        setMovieModal({ isOpen: false, movie: null });
    };


    // Filter downloads - episodes are shown grouped, so exclude them here
    const filteredDownloads = downloads.filter(item => {
        // Episodes are grouped separately, exclude from main grid
        if (item.type === 'episode') return false;
        if (activeTab === 'all') return true;
        if (activeTab === 'movies') return item.type === 'movie';
        return true;
    });

    const storagePercent = storageInfo.total > 0
        ? Math.round((storageInfo.used / storageInfo.total) * 100)
        : 0;

    // Nome, contagem e tamanho do que o OK vai apagar — o filme traz 0
    // episódios, e é isso que separa os dois textos do modal.
    const alvoDaExclusao = deleteModal.item
        ? { nome: deleteModal.item.name, episodios: 0, bytes: deleteModal.item.size }
        : deleteModal.series ? resumoDaSerie(deleteModal.series) : null;

    return (
        <>
            <style>{downloadsStyles}</style>
            <div className="downloads-page">
                <div className="downloads-backdrop" />

                {/* Delete Confirmation Modal */}
                {deleteModal.isOpen && alvoDaExclusao && (
                    <>
                        <div className="delete-modal-overlay" onClick={handleDeleteCancel} />
                        <div className="delete-modal">
                            <button className="delete-modal-close" onClick={handleDeleteCancel}>
                                <X size={20} />
                            </button>
                            <div className="delete-modal-icon">
                                <AlertTriangle size={48} />
                            </div>
                            <h3>{t('downloads', 'deleteConfirm')}?</h3>
                            <p>
                                {t('downloads', 'deleteConfirm')} <strong>"{alvoDaExclusao.nome}"</strong>?
                                {/* O texto ramifica pelo ALVO, não pela contagem: série sem
                                    episódio no disco continua sendo uma série, e chamá-la de
                                    "arquivo" é justamente a mentira que este item conserta. */}
                                {deleteModal.series
                                    ? t('downloads', 'deleteSeriesConfirmText')
                                    : t('downloads', 'deleteConfirmText')}
                            </p>
                            <div className="delete-modal-size">
                                📦 {downloadService.formatBytes(alvoDaExclusao.bytes)}
                                {alvoDaExclusao.episodios > 0 && ` · ${alvoDaExclusao.episodios} ${t('downloads', 'episodesCount')}`}
                            </div>
                            <div className="delete-modal-buttons">
                                <button className="cancel-btn" onClick={handleDeleteCancel}>
                                    {t('downloads', 'cancel')}
                                </button>
                                <button className="confirm-btn" onClick={handleDeleteConfirm}>
                                    <Trash2 size={18} />
                                    {t('downloads', 'delete')}
                                </button>
                            </div>
                        </div>
                    </>
                )}

                {/* Header */}
                <header className="downloads-header">
                    <div className="header-icon">📥</div>
                    <div>
                        <h1>{t('downloads', 'title')}</h1>
                        <p className="subtitle">{t('downloads', 'emptyText')}</p>
                    </div>
                    <button
                        onClick={() => setShowAgenda(v => !v)}
                        title={t('agenda', 'title')}
                        style={{
                            marginLeft: 'auto',
                            padding: '10px 18px',
                            borderRadius: 12,
                            border: showAgenda ? '1px solid #3b82f6' : '1px solid rgba(59, 130, 246, 0.5)',
                            background: showAgenda ? 'rgba(59, 130, 246, 0.25)' : 'rgba(59, 130, 246, 0.12)',
                            color: '#93c5fd',
                            fontSize: 14,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8
                        }}
                    >
                        🗓️ {t('agenda', 'title')}
                    </button>
                    <button
                        onClick={() => setShowRecordings(v => !v)}
                        title={t('downloads', 'recordingsTooltip')}
                        style={{
                            marginLeft: 12,
                            padding: '10px 18px',
                            borderRadius: 12,
                            border: showRecordings ? '1px solid #ef4444' : '1px solid rgba(239, 68, 68, 0.5)',
                            background: showRecordings ? 'rgba(239, 68, 68, 0.25)' : 'rgba(239, 68, 68, 0.12)',
                            color: '#fca5a5',
                            fontSize: 14,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8
                        }}
                    >
                        ⏺ {t('downloads', 'recordings')} {recordings.length > 0 ? `(${recordings.length})` : ''}
                    </button>
                    {showRecordings && (
                        <button
                            onClick={() => {
                                const next = dvrMaxAge === 0 ? 15 : dvrMaxAge === 15 ? 30 : dvrMaxAge === 30 ? 60 : 0;
                                setDvrMaxAgeDays(next);
                                setDvrMaxAge(next);
                            }}
                            title={t('downloads', 'sweepTooltip')}
                            style={{
                                marginLeft: 12,
                                padding: '10px 18px',
                                borderRadius: 12,
                                border: '1px solid rgba(148, 163, 184, 0.4)',
                                background: 'rgba(148, 163, 184, 0.1)',
                                color: '#cbd5e1',
                                fontSize: 14,
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8
                            }}
                        >
                            {dvrMaxAge > 0 ? t('downloads', 'sweepDays').replace('{n}', String(dvrMaxAge)) : t('downloads', 'sweepOff')}
                        </button>
                    )}
                </header>

                {/* Unified agenda (reminders + scheduled recordings) */}
                {showAgenda && <AgendaPanel />}

                {/* Recordings (live TV DVR files) */}
                {showRecordings && (
                    <RecordingsPanel t={t} recordings={recordings} setPlayingRecording={setPlayingRecording} protectedRecs={protectedRecs} setProtectedRecs={setProtectedRecs} activeRecs={activeRecs} setActiveRecs={setActiveRecs} recTick={recTick} renamingPath={renamingPath} setRenamingPath={setRenamingPath} renameValue={renameValue} setRenameValue={setRenameValue} convertingPath={convertingPath} setConvertingPath={setConvertingPath} dvrMsg={dvrMsg} avisarDvr={avisarDvr} faxina={faxina} thumbs={thumbs} loadRecordings={loadRecordings} confirmRename={confirmRename} />
                )}

                {/* ⚙️ Fila de downloads: limite simultâneo + modo madrugada */}
                <QueueSettingsCard t={t} />

                {/* Storage Info */}
                <div className="storage-card">
                    <div className="storage-icon">
                        <HardDrive size={24} />
                    </div>
                    <div className="storage-info">
                        <div className="storage-text">
                            <span>{t('downloads', 'storageUsed')}</span>
                            <span className="storage-value">
                                {downloadService.formatBytes(storageInfo.used)} / {downloadService.formatBytes(storageInfo.total)}
                            </span>
                        </div>
                        <div className="storage-bar">
                            <div className="storage-fill" style={{ width: `${storagePercent}%` }} />
                        </div>
                    </div>
                    <button className="storage-btn" onClick={handleOpenFolder}>
                        <FolderOpen size={18} />
                        {t('downloads', 'openFolder')}
                    </button>
                </div>

                {/* Tabs */}
                <div className="downloads-tabs">
                    <button
                        className={`tab-btn ${activeTab === 'all' ? 'active' : ''}`}
                        onClick={() => setActiveTab('all')}
                    >
                        <Download size={18} />
                        {t('downloads', 'all')}
                    </button>
                    <button
                        className={`tab-btn ${activeTab === 'movies' ? 'active' : ''}`}
                        onClick={() => setActiveTab('movies')}
                    >
                        <Film size={18} />
                        {t('downloads', 'movies')}
                    </button>
                    <button
                        className={`tab-btn ${activeTab === 'series' ? 'active' : ''}`}
                        onClick={() => setActiveTab('series')}
                    >
                        <Tv size={18} />
                        {t('downloads', 'series')}
                    </button>
                </div>

                {/* Content */}
                <div className="downloads-content">
                    {filteredDownloads.length === 0 && groupedData.series.length === 0 ? (
                        <div className="empty-state">
                            <div className="empty-icon">📥</div>
                            <h3>{t('downloads', 'emptyTitle')}</h3>
                            <p>{t('downloads', 'emptyText')}</p>
                            <div className="empty-hint">
                                <span>💡</span>
                                <span>{t('downloads', 'emptyText')}</span>
                            </div>
                        </div>
                    ) : (
                        <div className="downloads-grid">
                            {filteredDownloads.map((item) => (
                                <div
                                    key={item.id}
                                    className={`download-card ${item.status === 'completed' ? 'clickable' : ''}`}
                                    onClick={() => handleCardClick(item)}
                                >
                                    {/* Cover/Poster */}
                                    <div className="card-poster">
                                        <img
                                            src={item.cover}
                                            alt={item.name}
                                            onError={(e) => {
                                                const target = e.target as HTMLImageElement;
                                                target.src = 'https://via.placeholder.com/150x225?text=No+Image';
                                            }}
                                        />
                                        {/* Progress bar on poster for incomplete downloads */}
                                        {item.status !== 'completed' && item.progress > 0 && (
                                            <div className="poster-progress">
                                                <div
                                                    className="poster-progress-fill"
                                                    style={{ width: `${item.progress}%` }}
                                                />
                                            </div>
                                        )}
                                        {/* Type badge - top left */}
                                        <div className="type-badge">
                                            {item.type === 'movie' ? '🎬' : '📺'}
                                        </div>
                                        {/* Delete button - top right (always visible on hover) */}
                                        <button
                                            className="delete-btn-corner"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleDeleteClick(item);
                                            }}
                                            title={t('downloads', 'removeDownload')}
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                        {/* Status badge - bottom right */}
                                        {item.status === 'completed' && (
                                            <div className="status-badge completed">✓ {t('downloads', 'downloaded')}</div>
                                        )}
                                        {item.status === 'downloading' && (
                                            <div className="status-badge downloading">
                                                {item.progress}%{item.speedBps ? ` · ${(item.speedBps / (1024 * 1024)).toFixed(1)} MB/s` : ''}
                                            </div>
                                        )}
                                        {(item.status === 'paused' || item.status === 'failed') && (
                                            <div className="status-badge paused">⏸ {t('downloads', 'paused')}</div>
                                        )}
                                        {/* Hover overlay - show play for completed, resume for paused */}
                                        <div className="card-overlay">
                                            {item.status === 'completed' ? (
                                                <button
                                                    className="play-btn-center"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleCardClick(item);
                                                    }}
                                                >
                                                    <Play size={28} fill="white" />
                                                </button>
                                            ) : item.status === 'downloading' ? (
                                                <button
                                                    className="resume-btn"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        void downloadService.pauseDownload(item.id);
                                                    }}
                                                    title={t('downloads', 'pauseDownload')}
                                                >
                                                    ⏸
                                                    <span>{t('downloads', 'pauseDownload')}</span>
                                                </button>
                                            ) : (item.status === 'paused' || item.status === 'failed') && (
                                                <button
                                                    className="resume-btn"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleResumeDownload(item);
                                                    }}
                                                    title={t('downloads', 'resumeDownload')}
                                                >
                                                    <RefreshCw size={24} />
                                                    <span>{t('downloads', 'continueDownload')}</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    {/* Info */}
                                    <div className="card-info">
                                        <h4 className="card-title">{item.name}</h4>
                                        <p className="card-size">{downloadService.formatBytes(item.size)}</p>
                                    </div>
                                </div>
                            ))}

                            {/* Grouped Series Cards */}
                            {(activeTab === 'all' || activeTab === 'series') && groupedData.series.map((series) => (
                                <div
                                    key={series.seriesName}
                                    className="download-card clickable"
                                    onClick={() => handleSeriesClick(series)}
                                >
                                    <div className="card-poster">
                                        <img
                                            src={series.cover}
                                            alt={series.seriesName}
                                        />
                                        <div className="type-badge">📺</div>
                                        {/* Delete button */}
                                        <button
                                            className="delete-btn-corner"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleDeleteSeriesClick(series);
                                            }}
                                            title={t('downloads', 'removeSeries')}
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                        <div className="status-badge completed">✓ {t('downloads', 'downloaded')}</div>
                                        <div className="card-overlay">
                                            <button className="play-btn-center">
                                                <Play size={28} fill="white" />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="card-info">
                                        <h4 className="card-title">{series.seriesName}</h4>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Series Detail Modal */}
            {seriesModal.isOpen && seriesModal.series && (
                <SeriesDetailModal t={t} series={seriesModal.series} selectedSeason={seriesModal.selectedSeason} selectedEpisode={seriesModal.selectedEpisode} setSeriesModal={setSeriesModal} handlePlayOfflineEpisode={handlePlayOfflineEpisode} handleResumeDownload={handleResumeDownload} avisoDeArquivo={avisoDeArquivo} />
            )}

            {/* Movie Detail Modal */}
            {movieModal.isOpen && movieModal.movie && (
                <MovieDetailModal t={t} movie={movieModal.movie} setMovieModal={setMovieModal} handlePlayOfflineMovie={handlePlayOfflineMovie} avisoDeArquivo={avisoDeArquivo} />
            )}

            {/* Recording playback (local .ts file via file:// URL, same scheme
                the offline downloads use) */}
            {playingRecording && (
                <AsyncVideoPlayer
                    movie={{ name: playingRecording.name.replace(/\.ts$/i, ''), stream_id: playingRecording.path }}
                    buildStreamUrl={async () => urlDeArquivoLocal(playingRecording.path)}
                    onClose={() => setPlayingRecording(null)}
                    customTitle={playingRecording.name.replace(/\.ts$/i, '')}
                    contentId={`rec-${playingRecording.path}`}
                    contentType="movie"
                />
            )}
        </>
    );
}
