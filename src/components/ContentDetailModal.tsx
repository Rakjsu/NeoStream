import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { pedirAberturaDeFicha } from '../services/abrirFicha';
import { movieProgressService } from '../services/movieProgressService';
import { CastDeviceSelector } from './CastDeviceSelector';
import { useLanguage } from '../services/languageService';
import type { DadosDoConteudo, TmdbDetails } from './ficha/fichaCompartilhado';
import { useDadosTmdbDaFicha } from './ficha/useDadosTmdbDaFicha';
import { useTemporadasDaFicha } from './ficha/useTemporadasDaFicha';
import { useCastDaTemporada } from './ficha/useCastDaTemporada';
import { useDownloadsDaFicha } from './ficha/useDownloadsDaFicha';
import { useAvisoDaFicha } from './ficha/useAvisoDaFicha';
import { TrailerDaFicha } from './ficha/TrailerDaFicha';
import { ListaDeEpisodios } from './ficha/ListaDeEpisodios';
import { CabecalhoDaFicha } from './ficha/CabecalhoDaFicha';
import { BotoesDaFicha } from './ficha/BotoesDaFicha';
import { MinhaNotaETags } from './ficha/MinhaNotaETags';
import { SeletorDeDownloadDaFicha } from './ficha/SeletorDeDownloadDaFicha';
import { FaixaDaColecao, FaixaDeParecidos, FaixaDoElenco, FaixaDaFilmografia } from './ficha/FaixasTmdbDaFicha';

interface ContentDetailModalProps {
    isOpen: boolean;
    onClose: () => void;
    contentId: string;
    contentType: 'series' | 'movie';
    contentData: DadosDoConteudo;
    onPlay: (season?: number, episode?: number, offlineUrl?: string) => void;
    /** 🎞️ Item 45: versões do mesmo filme (4K/FHD/HD/legendado) pros chips. */
    versions?: { id: string; label: string }[];
    activeVersionId?: string;
    onSelectVersion?: (id: string) => void;
    /**
     * 🔇 Há um player por cima desta ficha. A Série continua com a ficha
     * montada durante a reprodução (zerar `selectedSeries` derrubaria o
     * `seriesInfo` da página), então quem monta avisa e o trailer sai do ar —
     * senão ele fica em loop, com som, por baixo do episódio.
     */
    suspended?: boolean;
}

export function ContentDetailModal({
    isOpen,
    onClose,
    contentId,
    contentType,
    contentData,
    onPlay, versions, activeVersionId, onSelectVersion, suspended = false }: ContentDetailModalProps) {
    const navigate = useNavigate();
    const [tagInput, setTagInput] = useState('');
    const [refresh, setRefresh] = useState(0); // Force re-render for button states
    // Narrow window → stack episodes below the trailer instead of beside it.
    const [narrow, setNarrow] = useState<boolean>(() => typeof window !== 'undefined' && window.innerWidth < 900);
    const modalRef = useRef<HTMLDivElement>(null);
    const { t } = useLanguage();

    const {
        tmdbData, collection, castList, filmography, setFilmography, trailerUrl,
        hasCollectionRail, similarInCatalog, filmographyInCatalog, collectionInCatalog, collectionIndexKnown,
    } = useDadosTmdbDaFicha(isOpen, contentType, contentData);

    const { mobileMsg, avisar } = useAvisoDaFicha();

    const {
        seriesInfo, selectedSeason, setSelectedSeason, selectedEpisode, setSelectedEpisode,
        loading, loadError, setRetryNonce, tocarSelecionado, episodeProgressMap, seasons, episodes,
    } = useTemporadasDaFicha({ isOpen, contentId, contentType, contentName: contentData.name, onPlay, refresh });

    const { castSeasonMsg, setCastSeasonMsg, castingSeason, seasonQueue, setSeasonQueue, castSeason } =
        useCastDaTemporada(seriesInfo, selectedSeason);

    const {
        downloadStatus, downloadProgress, showDownloadModal, setShowDownloadModal,
        episodioJaPedido, downloadSingleEpisode, baixarTemporada, aoClicarEmBaixar,
    } = useDownloadsDaFicha({ isOpen, contentId, contentType, contentData, tmdbData, seriesInfo, avisar });

    // Abre a ficha de outro item do catálogo: fecha este modal e reusa o canal
    // da busca global (a página de destino consome o open-id e abre o modal).
    const openCatalogItem = (kind: 'vod' | 'series', catalogId: string) => {
        onClose();
        navigate(pedirAberturaDeFicha(kind, catalogId));
    };

    // Close on escape key
    useEffect(() => {
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', handleEscape);
        return () => window.removeEventListener('keydown', handleEscape);
    }, [onClose]);

    // Stack episodes below the trailer on narrow windows.
    useEffect(() => {
        const onResize = () => setNarrow(window.innerWidth < 900);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    // Close when clicking outside
    const handleBackdropClick = (e: React.MouseEvent) => {
        if (e.target === modalRef.current) {
            onClose();
        }
    };

    if (!isOpen) return null;

    const tmdbDetails = tmdbData as TmdbDetails | null;
    const overview = tmdbDetails?.overview || contentData.plot || t('contentModal', 'noDescription');
    const rating = contentData.rating || tmdbDetails?.vote_average?.toFixed(1);
    const genres = contentData.genre || tmdbDetails?.genres?.map((g) => g.name).join(', ');

    // Check movie progress
    const movieProgress = contentType === 'movie' ? movieProgressService.getMoviePositionById(contentId) : null;
    const hasMovieProgress = movieProgress && movieProgress.progress > 0 && movieProgress.progress < 95;

    return (
        <div
            ref={modalRef}
            onClick={handleBackdropClick}
            data-overlay="modal"
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(0, 0, 0, 0.85)',
                backdropFilter: 'blur(8px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 9999,
                animation: 'fadeIn 0.2s ease'
            }}
        >
            <style>{`
                @keyframes fadeIn {
                    from { opacity: 0; }
                    to { opacity: 1; }
                }
                @keyframes slideUp {
                    from { opacity: 0; transform: translateY(30px) scale(0.85); }
                    to { opacity: 1; transform: translateY(0) scale(1); }
                }
                @keyframes ratingPulse {
                    0%, 100% { transform: scale(1); box-shadow: 0 0 0 rgba(251, 191, 36, 0); }
                    50% { transform: scale(1.05); box-shadow: 0 0 20px rgba(251, 191, 36, 0.4); }
                }
                @keyframes starSpin {
                    0% { transform: rotate(0deg); }
                    100% { transform: rotate(360deg); }
                }
            `}</style>

            <div
                style={{
                    position: 'relative',
                    width: '68%',
                    maxWidth: 1040,
                    maxHeight: '92vh',
                    background: 'linear-gradient(135deg, var(--ns-bg-panel) 0%, var(--ns-bg-tint) 100%)',
                    borderRadius: 18,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: '0 30px 70px rgba(0, 0, 0, 0.6)',
                    border: '1px solid rgba(var(--ns-accent-rgb), 0.3)',
                    animation: 'slideUp 0.34s cubic-bezier(.32,1.28,.5,1)'
                }}
            >
                {/* Close Button */}
                <button
                    onClick={onClose}
                    style={{
                        position: 'absolute',
                        top: 16,
                        right: 16,
                        width: 40,
                        height: 40,
                        borderRadius: '50%',
                        background: 'rgba(0, 0, 0, 0.5)',
                        border: '1px solid rgba(255, 255, 255, 0.2)',
                        color: 'white',
                        fontSize: 20,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 10,
                        transition: 'all 0.2s'
                    }}
                    onMouseEnter={e => e.currentTarget.style.background = 'rgba(239, 68, 68, 0.5)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'rgba(0, 0, 0, 0.5)'}
                >
                    ✕
                </button>

                {/* Top row: trailer on the left, episodes beside it (series); stacks on narrow */}
                <div style={{
                    display: 'flex',
                    flexDirection: (contentType === 'series' && narrow) ? 'column' : 'row',
                    alignItems: 'stretch',
                    flexShrink: 0
                }}>
                    <TrailerDaFicha
                        trailerUrl={trailerUrl}
                        suspended={suspended}
                        name={contentData.name}
                        cover={contentData.cover}
                    />

                    {/* Episodes beside the trailer (series only) */}
                    {contentType === 'series' && (
                        <ListaDeEpisodios
                            narrow={narrow}
                            contentId={contentId}
                            loading={loading}
                            loadError={loadError}
                            seasons={seasons}
                            episodes={episodes}
                            selectedSeason={selectedSeason}
                            setSelectedSeason={setSelectedSeason}
                            selectedEpisode={selectedEpisode}
                            setSelectedEpisode={setSelectedEpisode}
                            episodeProgressMap={episodeProgressMap}
                            castSeason={castSeason}
                            castingSeason={castingSeason}
                            castSeasonMsg={castSeasonMsg}
                            setRefresh={setRefresh}
                            setRetryNonce={setRetryNonce}
                        />
                    )}
                </div>
                {/* End top row */}

                {/* Content */}
                <div style={{
                    flex: 1,
                    minHeight: 0,
                    padding: 32,
                    overflowY: 'auto'
                }}>
                    <CabecalhoDaFicha
                        contentData={contentData}
                        contentType={contentType}
                        rating={rating}
                        genres={genres}
                        overview={overview}
                        seasons={seasons}
                        versions={versions}
                        activeVersionId={activeVersionId}
                        onSelectVersion={onSelectVersion}
                    />

                    {/* Action Buttons */}
                    <BotoesDaFicha
                        contentId={contentId}
                        contentType={contentType}
                        contentData={contentData}
                        tmdbDetails={tmdbDetails}
                        selectedSeason={selectedSeason}
                        selectedEpisode={selectedEpisode}
                        episodes={episodes}
                        episodeProgressMap={episodeProgressMap}
                        movieProgress={movieProgress}
                        hasMovieProgress={hasMovieProgress}
                        tocarSelecionado={tocarSelecionado}
                        downloadStatus={downloadStatus}
                        downloadProgress={downloadProgress}
                        aoClicarEmBaixar={aoClicarEmBaixar}
                        avisar={avisar}
                        setRefresh={setRefresh}
                    />

                    {mobileMsg && (
                        <p style={{ color: 'var(--ns-accent-light)', fontSize: 12, marginTop: 10 }}>{mobileMsg}</p>
                    )}

                    <MinhaNotaETags
                        contentType={contentType}
                        contentId={contentId}
                        contentData={contentData}
                        tagInput={tagInput}
                        setTagInput={setTagInput}
                        setRefresh={setRefresh}
                    />

                    {/* 🎬 Coleção TMDB (franquia) */}
                    {hasCollectionRail && collection && (
                        <FaixaDaColecao
                            collection={collection}
                            tmdbId={tmdbDetails?.id}
                            collectionInCatalog={collectionInCatalog}
                            collectionIndexKnown={collectionIndexKnown}
                            contentId={contentId}
                            openCatalogItem={openCatalogItem}
                        />
                    )}

                    {/* 🍿 Parecidos com este (TMDB /similar, cruzado com o catálogo:
                        só aparece o que existe no app — clique abre a ficha) */}
                    {similarInCatalog.length > 0 && (
                        <FaixaDeParecidos
                            similarInCatalog={similarInCatalog}
                            contentType={contentType}
                            openCatalogItem={openCatalogItem}
                        />
                    )}
                    {/* 🎭 Elenco (clicável → filmografia da pessoa) */}
                    {castList.length > 0 && (
                        <FaixaDoElenco castList={castList} setFilmography={setFilmography} />
                    )}

                    {/* 🎬 Filmografia da pessoa clicada (só o que existe no app;
                        clique abre a ficha do filme) */}
                    {filmography && filmographyInCatalog.length > 0 && (
                        <FaixaDaFilmografia
                            filmography={filmography}
                            filmographyInCatalog={filmographyInCatalog}
                            openCatalogItem={openCatalogItem}
                        />
                    )}
                </div>
            </div>

            {/* Download Selection Modal */}
            {showDownloadModal && (
                <SeletorDeDownloadDaFicha
                    contentData={contentData}
                    selectedSeason={selectedSeason}
                    selectedEpisode={selectedEpisode}
                    seriesInfo={seriesInfo}
                    setShowDownloadModal={setShowDownloadModal}
                    episodioJaPedido={episodioJaPedido}
                    baixarTemporada={baixarTemporada}
                    downloadSingleEpisode={downloadSingleEpisode}
                />
            )}

            {/* Device picker for casting the whole season (Chromecast/DLNA/AirPlay) */}
            {seasonQueue && (
                <CastDeviceSelector
                    videoUrl={seasonQueue[0]?.url || ''}
                    videoTitle={contentData.name}
                    queue={seasonQueue}
                    onClose={() => setSeasonQueue(null)}
                    onDeviceSelected={(device) => {
                        setCastSeasonMsg(
                            t('contentModal', 'castQueued')
                                .replace('{n}', String(seasonQueue.length))
                                .replace('{device}', device.name));
                        setSeasonQueue(null);
                        setTimeout(() => setCastSeasonMsg(null), 6000);
                    }}
                />
            )}

        </div>
    );
}
