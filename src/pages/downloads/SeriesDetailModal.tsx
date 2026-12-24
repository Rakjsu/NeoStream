import type { Dispatch, SetStateAction } from 'react';
import { Play, Pause, RefreshCw } from 'lucide-react';
import { downloadService } from '../../services/downloadService';
import type { DownloadItem } from '../../services/downloadService';
import type { SeriesGroup, Traduz } from './tipos';

export interface SeriesModalState { isOpen: boolean; series: SeriesGroup | null; selectedSeason: number; selectedEpisode: number }

interface SeriesDetailModalProps {
    t: Traduz;
    series: SeriesGroup;
    selectedSeason: number;
    selectedEpisode: number;
    setSeriesModal: Dispatch<SetStateAction<SeriesModalState>>;
    handlePlayOfflineEpisode: (episode: DownloadItem) => Promise<void>;
    handleResumeDownload: (item: DownloadItem) => Promise<void>;
    /** Falha ao abrir o arquivo no player do sistema (o modal fica aberto). */
    avisoDeArquivo?: string | null;
}

/** Modal de detalhe da série baixada (temporadas + episódios). */
export function SeriesDetailModal({ t, series, selectedSeason, selectedEpisode, setSeriesModal, handlePlayOfflineEpisode, handleResumeDownload, avisoDeArquivo }: SeriesDetailModalProps) {
    return (
            <>
                <div className="delete-modal-overlay" onClick={() => setSeriesModal({ isOpen: false, series: null, selectedSeason: 1, selectedEpisode: 1 })} />
                <div style={{
                    position: 'fixed',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '90%',
                    maxWidth: 800,
                    maxHeight: 'calc(85 * var(--ns-vh))',
                    background: 'linear-gradient(135deg, var(--ns-bg-panel) 0%, var(--ns-bg-tint) 100%)',
                    borderRadius: 20,
                    overflow: 'hidden',
                    display: 'flex',
                    zIndex: 1001,
                    boxShadow: '0 25px 80px rgba(0, 0, 0, 0.6)',
                    border: '1px solid rgba(var(--ns-accent-rgb), 0.3)'
                }}>
                    {/* Poster */}
                    <div style={{ width: 260, minWidth: 260, position: 'relative' }}>
                        <img
                            src={series.cover}
                            alt={series.seriesName}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg, transparent 60%, rgba(26, 26, 46, 1) 100%)' }} />
                    </div>

                    {/* Content */}
                    <div style={{ flex: 1, padding: 24, overflowY: 'auto' }}>
                        <button
                            onClick={() => setSeriesModal({ isOpen: false, series: null, selectedSeason: 1, selectedEpisode: 1 })}
                            style={{
                                position: 'absolute', top: 16, right: 16, width: 36, height: 36,
                                borderRadius: '50%', background: 'rgba(0,0,0,0.5)', border: 'none',
                                color: 'white', fontSize: 18, cursor: 'pointer', display: 'flex',
                                alignItems: 'center', justifyContent: 'center'
                            }}
                        >
                            ✕
                        </button>

                        <h2 style={{ color: 'white', fontSize: 24, marginBottom: 8 }}>{series.seriesName}</h2>

                        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
                            {series.year && <span style={{ background: 'rgba(var(--ns-accent-rgb),0.3)', padding: '4px 10px', borderRadius: 6, color: 'var(--ns-accent-light)', fontSize: 12 }}>{series.year}</span>}
                            {series.rating && <span style={{ background: 'rgba(251,191,36,0.3)', padding: '4px 10px', borderRadius: 6, color: '#fcd34d', fontSize: 12 }}>⭐ {series.rating}</span>}
                            <span style={{ background: 'rgba(16,185,129,0.3)', padding: '4px 10px', borderRadius: 6, color: '#6ee7b7', fontSize: 12 }}>{series.seasons.length} {series.seasons.length > 1 ? t('downloads', 'seasons') : t('downloads', 'season')}</span>
                            <span style={{ background: 'rgba(59,130,246,0.3)', padding: '4px 10px', borderRadius: 6, color: '#93c5fd', fontSize: 12 }}>📥 {t('downloads', 'offline')}</span>
                        </div>

                        {/* Genres */}
                        {series.genres && series.genres.length > 0 && (
                            <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
                                {series.genres.slice(0, 4).map((genre, i) => (
                                    <span key={i} style={{
                                        background: 'rgba(236, 72, 153, 0.2)',
                                        padding: '4px 10px',
                                        borderRadius: 20,
                                        color: '#f9a8d4',
                                        fontSize: 11
                                    }}>
                                        {genre}
                                    </span>
                                ))}
                            </div>
                        )}

                        {series.plot && (
                            <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 14, marginBottom: 20, lineHeight: 1.6 }}>
                                {series.plot.slice(0, 200)}{series.plot.length > 200 ? '...' : ''}
                            </p>
                        )}

                        {/* Season Tabs - Style matching ContentDetailModal */}
                        <div style={{
                            display: 'flex',
                            gap: 8,
                            marginBottom: 12,
                            flexWrap: 'wrap'
                        }}>
                            {series.seasons.map(s => (
                                <button
                                    key={s.season}
                                    onClick={() => setSeriesModal(prev => ({ ...prev, selectedSeason: s.season, selectedEpisode: 1 }))}
                                    style={{
                                        padding: '8px 16px',
                                        borderRadius: 20,
                                        border: selectedSeason === s.season
                                            ? '2px solid #10b981'
                                            : '2px solid rgba(255, 255, 255, 0.1)',
                                        background: selectedSeason === s.season
                                            ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.3), rgba(5, 150, 105, 0.2))'
                                            : 'rgba(255, 255, 255, 0.05)',
                                        color: 'white',
                                        fontSize: 13,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        transition: 'all 0.2s'
                                    }}
                                >
                                    T{s.season}
                                </button>
                            ))}
                        </div>

                        {/* Episodes List - Selectable like ContentDetailModal */}
                        <div style={{
                            maxHeight: 180,
                            overflowY: 'auto',
                            background: 'rgba(0, 0, 0, 0.2)',
                            borderRadius: 12,
                            padding: 8,
                            marginBottom: 20
                        }}>
                            {series.seasons
                                .find(s => s.season === selectedSeason)?.episodes
                                .map(ep => {
                                    const isCompleted = ep.status === 'completed';
                                    const isDownloading = ep.status === 'downloading';
                                    const isSelected = ep.episode === selectedEpisode;
                                    return (
                                        <div
                                            key={ep.id}
                                            onClick={() => setSeriesModal(prev => ({ ...prev, selectedEpisode: ep.episode || 1 }))}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 12,
                                                padding: '10px 14px',
                                                borderRadius: 10,
                                                cursor: 'pointer',
                                                background: isSelected
                                                    ? 'linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.2), rgba(var(--ns-accent-grad-to-rgb), 0.15))'
                                                    : 'transparent',
                                                border: isSelected ? '1px solid rgba(var(--ns-accent-rgb), 0.4)' : '1px solid transparent',
                                                opacity: isCompleted ? 1 : 0.7,
                                                transition: 'all 0.2s'
                                            }}
                                        >
                                            <span
                                                className={isDownloading ? 'download-pulse' : ''}
                                                style={{
                                                    width: 32,
                                                    height: 32,
                                                    borderRadius: 8,
                                                    background: isCompleted
                                                        ? 'linear-gradient(135deg, #10b981, #059669)'
                                                        : isDownloading
                                                            ? 'linear-gradient(135deg, #3b82f6, #1d4ed8)'
                                                            : 'linear-gradient(135deg, #f59e0b, #d97706)',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    fontSize: 12,
                                                    fontWeight: 700,
                                                    color: 'white'
                                                }}>
                                                {isDownloading ? '↓' : ep.episode}
                                            </span>
                                            <span style={{
                                                fontSize: 13,
                                                color: 'white',
                                                flex: 1,
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                                whiteSpace: 'nowrap'
                                            }}>
                                                {t('downloads', 'episode')} {ep.episode}
                                            </span>
                                            {/* Progress percentage for downloading episodes */}
                                            {isDownloading && (
                                                <span style={{
                                                    fontSize: 12,
                                                    fontWeight: 600,
                                                    color: '#3b82f6',
                                                    minWidth: 40,
                                                    textAlign: 'right'
                                                }}>
                                                    {ep.progress || 0}%
                                                </span>
                                            )}
                                            {isSelected && isCompleted && (
                                                <span style={{
                                                    width: 24,
                                                    height: 24,
                                                    borderRadius: '50%',
                                                    background: 'linear-gradient(135deg, #10b981, #059669)',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    fontSize: 10,
                                                    color: 'white'
                                                }}>
                                                    ▶
                                                </span>
                                            )}
                                        </div>
                                    );
                                })}
                        </div>

                        {avisoDeArquivo && (
                            <p role="alert" style={{ color: '#fca5a5', fontSize: 13, margin: '0 0 12px', textAlign: 'center' }}>{avisoDeArquivo}</p>
                        )}

                        {/* Ação do episódio selecionado — um ramo por estado (D180).
                            Antes tudo que não era 'completed' caía no mesmo ramo: com o
                            episódio BAIXANDO o modal dizia "ainda não foi baixado" e o
                            botão laranja executava um bloco vazio; com 'pending' o
                            "Aguardando na fila..." seguia com cara de clicável. */}
                        {(() => {
                            const selectedEp = series.seasons
                                .find(s => s.season === selectedSeason)?.episodes
                                .find(ep => ep.episode === selectedEpisode);
                            const status = selectedEp?.status;

                            if (selectedEp && status === 'completed') {
                                return (
                                    <button
                                        onClick={() => { void handlePlayOfflineEpisode(selectedEp); }}
                                        style={{
                                            width: '100%',
                                            padding: '14px 28px',
                                            borderRadius: 12,
                                            border: 'none',
                                            background: 'linear-gradient(135deg, #10b981, #059669)',
                                            color: 'white',
                                            fontSize: 16,
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: 10,
                                            transition: 'all 0.2s',
                                            boxShadow: '0 4px 15px rgba(16, 185, 129, 0.4)'
                                        }}
                                    >
                                        <Play size={20} fill="white" />
                                        {t('downloads', 'watchEpisode')} {selectedEpisode}
                                    </button>
                                );
                            }

                            const baixando = status === 'downloading';
                            const naFila = status === 'pending';
                            const retomavel = status === 'paused' || status === 'failed';

                            return (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                    <div style={{
                                        width: '100%',
                                        padding: '12px 20px',
                                        borderRadius: 12,
                                        background: baixando ? 'rgba(59, 130, 246, 0.2)' : 'rgba(245, 158, 11, 0.2)',
                                        border: baixando ? '1px solid rgba(59, 130, 246, 0.4)' : '1px solid rgba(245, 158, 11, 0.4)',
                                        color: baixando ? '#93c5fd' : '#fcd34d',
                                        fontSize: 14,
                                        textAlign: 'center'
                                    }}>
                                        {baixando
                                            ? <>↓ {t('downloads', 'episode')} {selectedEpisode} · {t('downloads', 'downloading')} {selectedEp?.progress || 0}%</>
                                            : <>⏳ {t('downloads', 'episode')} {selectedEpisode} {t('downloads', 'episodeNotDownloaded')}</>}
                                    </div>
                                    {/* O mesmo ⏸ do card; o modal troca de ramo no evento 'paused'. */}
                                    {selectedEp && baixando && (
                                        <button
                                            className="pause-download-btn"
                                            onClick={() => { void downloadService.pauseDownload(selectedEp.id); }}
                                            style={{
                                                width: '100%',
                                                padding: '14px 28px',
                                                borderRadius: 12,
                                                border: 'none',
                                                background: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
                                                color: 'white',
                                                fontSize: 16,
                                                fontWeight: 600,
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: 10,
                                                transition: 'all 0.2s',
                                                boxShadow: '0 4px 15px rgba(59, 130, 246, 0.4)'
                                            }}
                                        >
                                            <Pause size={20} fill="white" />
                                            {t('downloads', 'pauseDownload')}
                                        </button>
                                    )}
                                    {selectedEp && (naFila || retomavel) && (
                                        <button
                                            className="resume-download-btn"
                                            disabled={naFila}
                                            onClick={() => { void handleResumeDownload(selectedEp); }}
                                            style={{
                                                width: '100%',
                                                padding: '14px 28px',
                                                borderRadius: 12,
                                                border: 'none',
                                                background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                                                color: 'white',
                                                fontSize: 16,
                                                fontWeight: 600,
                                                cursor: naFila ? 'default' : 'pointer',
                                                opacity: naFila ? 0.6 : 1,
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: 10,
                                                transition: 'all 0.2s',
                                                boxShadow: '0 4px 15px rgba(245, 158, 11, 0.4)'
                                            }}
                                        >
                                            <RefreshCw size={20} className="spin-icon" />
                                            {naFila ? t('downloads', 'waitingInQueue') : t('downloads', 'resumeDownload')}
                                        </button>
                                    )}
                                </div>
                            );
                        })()}
                    </div>
                </div>
            </>
    );
}
