import type { Dispatch, SetStateAction } from 'react';
import { useLanguage } from '../../services/languageService';
import type { DadosDoConteudo, SeriesInfo } from './fichaCompartilhado';

interface Props {
    contentData: DadosDoConteudo;
    selectedSeason: number;
    selectedEpisode: number;
    seriesInfo: SeriesInfo | null;
    setShowDownloadModal: Dispatch<SetStateAction<boolean>>;
    episodioJaPedido: (seasonNum: number, episodeNum: number) => boolean;
    baixarTemporada: (seasonNum: number, pedidos: number[]) => Promise<void>;
    downloadSingleEpisode: (seasonNum: number, episodeNum: number) => Promise<void>;
}

/** Seletor "o que baixar" da série: temporada inteira ou só o episódio. */
export function SeletorDeDownloadDaFicha({
    contentData, selectedSeason, selectedEpisode, seriesInfo, setShowDownloadModal,
    episodioJaPedido, baixarTemporada, downloadSingleEpisode,
}: Props) {
    const { t } = useLanguage();
    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0, 0, 0, 0.8)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 10001
            }}
            onClick={() => setShowDownloadModal(false)}
        >
            <div
                style={{
                    background: 'linear-gradient(135deg, var(--ns-bg-panel) 0%, var(--ns-bg-tint) 100%)',
                    borderRadius: 20,
                    padding: 32,
                    maxWidth: 400,
                    textAlign: 'center',
                    border: '1px solid rgba(var(--ns-accent-rgb), 0.3)'
                }}
                onClick={e => e.stopPropagation()}
            >
                <h3 style={{ color: 'white', marginBottom: 16, fontSize: 20 }}>
                    📥 {t('contentModal', 'whatToDownload')}
                </h3>
                <p style={{ color: 'rgba(255,255,255,0.7)', marginBottom: 24, fontSize: 14 }}>
                    {contentData.name} - {t('contentModal', 'season')} {selectedSeason}
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {(() => {
                        const allEps = seriesInfo?.episodes?.[selectedSeason] || [];
                        const remainingEps = allEps.filter((ep) =>
                            !episodioJaPedido(selectedSeason, Number(ep.episode_num))
                        );
                        const downloadedCount = allEps.length - remainingEps.length;

                        if (allEps.length === downloadedCount) {
                            return (
                                <div style={{
                                    padding: '14px 24px',
                                    borderRadius: 12,
                                    background: 'rgba(16, 185, 129, 0.2)',
                                    border: '2px solid rgba(16, 185, 129, 0.4)',
                                    color: '#6ee7b7',
                                    fontSize: 14,
                                    fontWeight: 600,
                                    textAlign: 'center'
                                }}>
                                    ✓ {t('contentModal', 'seasonComplete').replace('{season}', String(selectedSeason)).replace('{count}', String(downloadedCount))}
                                </div>
                            );
                        }

                        return (
                            <button
                                onClick={() => {
                                    void baixarTemporada(selectedSeason, remainingEps.map((ep) => Number(ep.episode_num)));
                                }}
                                style={{
                                    padding: '14px 24px',
                                    borderRadius: 12,
                                    border: 'none',
                                    background: 'linear-gradient(135deg, #06b6d4, #0891b2)',
                                    color: 'white',
                                    fontSize: 14,
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                }}
                            >
                                📂 {downloadedCount > 0
                                    ? t('contentModal', 'downloadRemaining').replace('{count}', String(remainingEps.length)).replace('{downloaded}', String(downloadedCount))
                                    : t('contentModal', 'downloadSeason').replace('{season}', String(selectedSeason)).replace('{count}', String(allEps.length))}
                            </button>
                        );
                    })()}

                    {episodioJaPedido(selectedSeason, selectedEpisode) ? (
                        <div style={{
                            padding: '14px 24px',
                            borderRadius: 12,
                            background: 'rgba(var(--ns-accent-rgb), 0.2)',
                            border: '2px solid rgba(var(--ns-accent-rgb), 0.4)',
                            color: 'var(--ns-accent-light)',
                            fontSize: 14,
                            fontWeight: 600,
                            textAlign: 'center'
                        }}>
                            ✓ {t('contentModal', 'episodeAlreadyDownloading').replace('{episode}', String(selectedEpisode))}
                        </div>
                    ) : (
                        <button
                            onClick={() => downloadSingleEpisode(selectedSeason, selectedEpisode)}
                            style={{
                                padding: '14px 24px',
                                borderRadius: 12,
                                border: 'none',
                                background: 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))',
                                color: 'white',
                                fontSize: 14,
                                fontWeight: 600,
                                cursor: 'pointer'
                            }}
                        >
                            📺 {t('contentModal', 'onlyEpisode').replace('{episode}', String(selectedEpisode))}
                        </button>
                    )}

                    <button
                        onClick={() => setShowDownloadModal(false)}
                        style={{
                            padding: '14px 24px',
                            borderRadius: 12,
                            border: '2px solid rgba(255,255,255,0.2)',
                            background: 'transparent',
                            color: 'white',
                            fontSize: 14,
                            fontWeight: 600,
                            cursor: 'pointer'
                        }}
                    >
                        {t('contentModal', 'cancel')}
                    </button>
                </div>
            </div>
        </div>
    );
}
