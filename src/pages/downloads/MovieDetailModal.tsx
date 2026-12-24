import type { Dispatch, SetStateAction } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { downloadService } from '../../services/downloadService';
import type { DownloadItem } from '../../services/downloadService';
import type { Traduz } from './tipos';

export interface MovieModalState { isOpen: boolean; movie: DownloadItem | null }

interface MovieDetailModalProps {
    t: Traduz;
    movie: DownloadItem;
    setMovieModal: Dispatch<SetStateAction<MovieModalState>>;
    handlePlayOfflineMovie: (movie: DownloadItem) => Promise<void>;
    /** Falha ao abrir o arquivo no player do sistema (o modal fica aberto). */
    avisoDeArquivo?: string | null;
}

/** Modal de detalhe do filme baixado. */
export function MovieDetailModal({ t, movie, setMovieModal, handlePlayOfflineMovie, avisoDeArquivo }: MovieDetailModalProps) {
    return (
            <>
                <div className="delete-modal-overlay" onClick={() => setMovieModal({ isOpen: false, movie: null })} />
                <div style={{
                    position: 'fixed',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '90%',
                    maxWidth: 700,
                    maxHeight: 'calc(85 * var(--ns-vh))',
                    background: 'linear-gradient(135deg, var(--ns-bg-panel) 0%, var(--ns-bg-tint) 100%)',
                    borderRadius: 20,
                    overflow: 'hidden',
                    display: 'flex',
                    zIndex: 1001,
                    boxShadow: '0 25px 80px rgba(0, 0, 0, 0.6)',
                    border: '1px solid rgba(16, 185, 129, 0.3)'
                }}>
                    {/* Poster */}
                    <div style={{ width: 260, minWidth: 260, position: 'relative' }}>
                        <img
                            src={movie.cover}
                            alt={movie.name}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg, transparent 60%, rgba(26, 26, 46, 1) 100%)' }} />
                    </div>

                    {/* Content */}
                    <div style={{ flex: 1, padding: 24, overflowY: 'auto' }}>
                        <button
                            onClick={() => setMovieModal({ isOpen: false, movie: null })}
                            style={{
                                position: 'absolute', top: 16, right: 16, width: 36, height: 36,
                                borderRadius: '50%', background: 'rgba(0,0,0,0.5)', border: 'none',
                                color: 'white', fontSize: 18, cursor: 'pointer', display: 'flex',
                                alignItems: 'center', justifyContent: 'center'
                            }}
                        >
                            ✕
                        </button>

                        <h2 style={{ color: 'white', fontSize: 24, marginBottom: 8 }}>{movie.name}</h2>

                        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
                            {movie.year && <span style={{ background: 'rgba(var(--ns-accent-rgb),0.3)', padding: '4px 10px', borderRadius: 6, color: 'var(--ns-accent-light)', fontSize: 12 }}>{movie.year}</span>}
                            {movie.rating && <span style={{ background: 'rgba(251,191,36,0.3)', padding: '4px 10px', borderRadius: 6, color: '#fcd34d', fontSize: 12 }}>⭐ {movie.rating}</span>}
                            <span style={{
                                background: movie.status === 'completed' ? 'rgba(16,185,129,0.3)' : 'rgba(245,158,11,0.3)',
                                padding: '4px 10px',
                                borderRadius: 6,
                                color: movie.status === 'completed' ? '#6ee7b7' : '#fcd34d',
                                fontSize: 12
                            }}>
                                {movie.status === 'completed' ? `📥 ${t('downloads', 'offline')}` : `⏳ ${movie.progress || 0}%`}
                            </span>
                        </div>

                        {/* Genres */}
                        {movie.genres && movie.genres.length > 0 && (
                            <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
                                {movie.genres.slice(0, 4).map((genre, i) => (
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

                        {/* Plot */}
                        {movie.plot && (
                            <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 14, marginBottom: 20, lineHeight: 1.6 }}>
                                {movie.plot.slice(0, 300)}{movie.plot.length > 300 ? '...' : ''}
                            </p>
                        )}

                        {avisoDeArquivo && (
                            <p role="alert" style={{ color: '#fca5a5', fontSize: 13, margin: '0 0 12px', textAlign: 'center' }}>{avisoDeArquivo}</p>
                        )}

                        {/* Action buttons */}
                        {movie.status === 'completed' ? (
                            <button
                                onClick={() => handlePlayOfflineMovie(movie!)}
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
                                {t('downloads', 'play')} {t('downloads', 'movie')}
                            </button>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <div style={{
                                    width: '100%',
                                    padding: '12px 20px',
                                    borderRadius: 12,
                                    background: 'rgba(245, 158, 11, 0.2)',
                                    border: '1px solid rgba(245, 158, 11, 0.4)',
                                    color: '#fcd34d',
                                    fontSize: 14,
                                    textAlign: 'center'
                                }}>
                                    ⏳ {t('downloads', 'movie')} {t('downloads', 'episodeNotDownloaded')} ({movie.progress || 0}%)
                                </div>
                                <button
                                    className="resume-download-btn"
                                    onClick={() => downloadService.resumeDownload(movie!.id)}
                                    style={{
                                        width: '100%',
                                        padding: '14px 28px',
                                        borderRadius: 12,
                                        border: 'none',
                                        background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                                        color: 'white',
                                        fontSize: 16,
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: 10,
                                        transition: 'all 0.2s'
                                    }}
                                >
                                    <RefreshCw size={20} className="spin-icon" />
                                    {t('downloads', 'resumeDownload')}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </>
    );
}
