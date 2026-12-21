import { useLanguage } from '../../services/languageService';
import type { DadosDoConteudo } from './fichaCompartilhado';

interface Props {
    contentData: DadosDoConteudo;
    contentType: 'series' | 'movie';
    rating: string | undefined;
    genres: string | undefined;
    overview: string;
    seasons: string[];
    versions?: { id: string; label: string }[];
    activeVersionId?: string;
    onSelectVersion?: (id: string) => void;
}

/** Título, selos, gêneros, sinopse e chips de versão da ficha. */
export function CabecalhoDaFicha({ contentData, contentType, rating, genres, overview, seasons, versions, activeVersionId, onSelectVersion }: Props) {
    const { t } = useLanguage();
    return (
        <>
            {/* Title */}
            <h2 style={{
                fontSize: 28,
                fontWeight: 700,
                color: 'white',
                marginBottom: 12,
                lineHeight: 1.2
            }}>
                {contentData.name}
            </h2>

            {/* Meta Badges */}
            <div style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                marginBottom: 16
            }}>
                {rating && (
                    <span style={{
                        padding: '6px 12px',
                        borderRadius: 20,
                        background: 'linear-gradient(135deg, rgba(251, 191, 36, 0.2), rgba(245, 158, 11, 0.3))',
                        color: '#fbbf24',
                        fontSize: 13,
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        animation: 'ratingPulse 2s ease-in-out infinite',
                        border: '1px solid rgba(251, 191, 36, 0.3)'
                    }}>
                        <span style={{
                            display: 'inline-block',
                            animation: 'starSpin 3s linear infinite'
                        }}>⭐</span>
                        {rating}
                    </span>
                )}
                <span style={{
                    padding: '6px 12px',
                    borderRadius: 20,
                    background: contentType === 'series' ? 'rgba(139, 92, 246, 0.2)' : 'rgba(59, 130, 246, 0.2)',
                    color: contentType === 'series' ? '#a78bfa' : '#60a5fa',
                    fontSize: 13,
                    fontWeight: 600
                }}>
                    {contentType === 'series' ? `📺 ${t('contentModal', 'series')}` : `🎬 ${t('contentModal', 'movie')}`}
                </span>
                {contentType === 'series' && seasons.length > 0 && (
                    <span style={{
                        padding: '6px 12px',
                        borderRadius: 20,
                        background: 'rgba(16, 185, 129, 0.2)',
                        color: '#6ee7b7',
                        fontSize: 13,
                        fontWeight: 600
                    }}>
                        {seasons.length} {seasons.length > 1 ? t('contentModal', 'seasonsPlural') : t('contentModal', 'seasons')}
                    </span>
                )}
            </div>

            {/* Genres */}
            {genres && (
                <div style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginBottom: 16
                }}>
                    {genres.split(',').map((genre: string, i: number) => (
                        <span key={i} style={{
                            padding: '4px 10px',
                            borderRadius: 12,
                            background: 'rgba(255, 255, 255, 0.08)',
                            color: 'rgba(255, 255, 255, 0.7)',
                            fontSize: 12
                        }}>
                            {genre.trim()}
                        </span>
                    ))}
                </div>
            )}

            {/* Overview */}
            <p style={{
                color: 'rgba(255, 255, 255, 0.8)',
                fontSize: 14,
                lineHeight: 1.7,
                marginBottom: 20,
                maxHeight: 100,
                overflow: 'hidden'
            }}>
                {overview}
            </p>

            {/* 🎞️ Item 45: seletor de versão (4K/FHD/HD/legendado) */}
            {versions && versions.length > 1 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                    {versions.map(version => {
                        const isActive = version.id === activeVersionId;
                        return (
                            <button
                                key={version.id}
                                onClick={() => { if (!isActive) onSelectVersion?.(version.id); }}
                                style={{
                                    padding: '6px 14px',
                                    borderRadius: 16,
                                    fontSize: 13,
                                    fontWeight: 600,
                                    cursor: isActive ? 'default' : 'pointer',
                                    border: isActive ? '1px solid var(--ns-accent)' : '1px solid rgba(255,255,255,0.25)',
                                    background: isActive ? 'rgba(var(--ns-accent-rgb), 0.3)' : 'rgba(255,255,255,0.08)',
                                    color: 'white'
                                }}
                            >
                                {version.label}
                            </button>
                        );
                    })}
                </div>
            )}
        </>
    );
}
