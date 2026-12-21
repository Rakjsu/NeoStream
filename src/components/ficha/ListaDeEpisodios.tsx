import { useState, type Dispatch, type SetStateAction } from 'react';
import { watchProgressService } from '../../services/watchProgressService';
import { useLanguage } from '../../services/languageService';
import { getEpisodeTitle, type SeriesEpisode } from './fichaCompartilhado';

interface Props {
    narrow: boolean;
    contentId: string;
    loading: boolean;
    loadError: boolean;
    seasons: string[];
    episodes: SeriesEpisode[];
    selectedSeason: number;
    setSelectedSeason: Dispatch<SetStateAction<number>>;
    selectedEpisode: number;
    setSelectedEpisode: Dispatch<SetStateAction<number>>;
    episodeProgressMap: Map<number, { watched: boolean; pct: number }>;
    castSeason: () => Promise<void>;
    castingSeason: boolean;
    castSeasonMsg: string | null;
    setRefresh: Dispatch<SetStateAction<number>>;
    setRetryNonce: Dispatch<SetStateAction<number>>;
}

/** Coluna de episódios ao lado do trailer: temporadas, "transmitir temporada" e a lista. */
export function ListaDeEpisodios({
    narrow, contentId, loading, loadError, seasons, episodes, selectedSeason, setSelectedSeason,
    selectedEpisode, setSelectedEpisode, episodeProgressMap, castSeason, castingSeason, castSeasonMsg,
    setRefresh, setRetryNonce,
}: Props) {
    const { t } = useLanguage();
    // Lightweight windowing for long episode lists (uniform-height rows).
    const [epScroll, setEpScroll] = useState({ top: 0, height: 0 });

    // Windowing for long seasons: uniform rows → render only the visible
    // slice with top/bottom spacers keeping the scrollbar honest.
    const EP_ROW_H = 52;
    const EP_OVERSCAN = 8;
    const windowEpisodes = episodes.length > 60;
    const epStart = windowEpisodes ? Math.max(0, Math.floor(epScroll.top / EP_ROW_H) - EP_OVERSCAN) : 0;
    const epEnd = windowEpisodes
        ? Math.min(episodes.length, Math.ceil((epScroll.top + (epScroll.height || 360)) / EP_ROW_H) + EP_OVERSCAN)
        : episodes.length;
    const visibleEpisodes = episodes.slice(epStart, epEnd);

    return (
        <div style={narrow ? {
            width: '100%',
            flexShrink: 0,
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            background: 'rgba(0, 0, 0, 0.25)'
        } : {
            width: 320,
            flexShrink: 0,
            position: 'relative',
            borderLeft: '1px solid rgba(255, 255, 255, 0.08)',
            background: 'rgba(0, 0, 0, 0.25)'
        }}>
            {/* Wide: absolute inner takes the trailer's height then scrolls. Narrow: normal flow with its own cap. */}
            <div style={narrow ? {
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                padding: 14,
                maxHeight: 300
            } : {
                position: 'absolute',
                inset: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 12
            }}>
                {!loading && seasons.length > 0 && (
                    <>
                        {/* Season Tabs */}
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
                            {seasons.map(season => (
                                <button
                                    key={season}
                                    onClick={() => { setSelectedSeason(Number(season)); setSelectedEpisode(1); }}
                                    style={{
                                        padding: '6px 14px',
                                        borderRadius: 20,
                                        border: selectedSeason === Number(season) ? '2px solid var(--ns-accent)' : '2px solid rgba(255, 255, 255, 0.1)',
                                        background: selectedSeason === Number(season) ? 'linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.3), rgba(var(--ns-accent-grad-to-rgb), 0.2))' : 'rgba(255, 255, 255, 0.05)',
                                        color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all 0.2s'
                                    }}
                                >
                                    T{season}
                                </button>
                            ))}
                        </div>

                        {/* Cast the whole season to a Chromecast (QUEUE_LOAD) */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                            <button
                                onClick={() => void castSeason()}
                                disabled={castingSeason || episodes.length === 0}
                                style={{
                                    padding: '6px 14px', borderRadius: 20, border: '2px solid rgba(var(--ns-accent-rgb), 0.4)',
                                    background: 'rgba(var(--ns-accent-rgb), 0.12)', color: 'var(--ns-accent-light)',
                                    fontSize: 12, fontWeight: 700, cursor: castingSeason ? 'default' : 'pointer',
                                    opacity: castingSeason || episodes.length === 0 ? 0.6 : 1
                                }}
                            >
                                📡 {t('contentModal', 'castSeason').replace('{season}', String(selectedSeason))}
                            </button>
                            {castSeasonMsg && (
                                <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)' }}>{castSeasonMsg}</span>
                            )}
                        </div>

                        {/* Episode List (fills the remaining height, scrolls; windowed for long seasons) */}
                        <div
                            style={{ flex: 1, minHeight: 0, overflowY: 'auto', background: 'rgba(0, 0, 0, 0.2)', borderRadius: 12, padding: 8 }}
                            onScroll={windowEpisodes ? (e) => {
                                const el = e.currentTarget;
                                setEpScroll({ top: el.scrollTop, height: el.clientHeight });
                            } : undefined}
                        >
                            {windowEpisodes && epStart > 0 && (
                                <div style={{ height: epStart * EP_ROW_H }} aria-hidden="true" />
                            )}
                            {visibleEpisodes.map((ep: SeriesEpisode, index: number) => {
                                const epNum = Number(ep.episode_num);
                                const isSelected = epNum === selectedEpisode;
                                const state = episodeProgressMap.get(epNum);
                                const isWatched = state?.watched ?? false;
                                const pct = state?.pct ?? 0;
                                return (
                                    <div key={ep.id || (epStart + index)} onClick={() => setSelectedEpisode(epNum)}
                                        data-testid="ficha-episodio"
                                        style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
                                            background: isSelected ? 'linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.2), rgba(var(--ns-accent-grad-to-rgb), 0.15))' : 'transparent',
                                            border: isSelected ? '1px solid rgba(var(--ns-accent-rgb), 0.4)' : '1px solid transparent', opacity: isWatched ? 0.6 : 1, transition: 'all 0.2s' }}>
                                        {/* Botao de verdade: Tab chega, Enter/Espaco selecionam. O clique do mouse na linha inteira continua no div. */}
                                        <button
                                            type="button"
                                            aria-current={isSelected ? 'true' : undefined}
                                            style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, padding: 0, margin: 0, border: 'none', background: 'none', font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}
                                        >
                                        <span style={{ width: 32, height: 32, borderRadius: 8, flexShrink: 0, background: isWatched ? 'linear-gradient(135deg, #10b981, #059669)' : 'rgba(var(--ns-accent-rgb), 0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: 'white' }}>
                                            {isWatched ? '✓' : epNum}
                                        </span>
                                        <span style={{ fontSize: 13, color: 'white', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {getEpisodeTitle(ep)}
                                        </span>
                                        </button>
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (isWatched) watchProgressService.clearEpisodeProgress(contentId, selectedSeason, epNum);
                                                else watchProgressService.markEpisodeWatched(contentId, selectedSeason, epNum);
                                                setRefresh(r => r + 1);
                                            }}
                                            title={isWatched ? t('contentModal', 'unmarkWatched') : t('contentModal', 'markWatched')}
                                            style={{ width: 24, height: 24, borderRadius: 6, flexShrink: 0, border: '1px solid rgba(255,255,255,0.2)', background: isWatched ? 'rgba(16,185,129,0.25)' : 'rgba(255,255,255,0.05)', color: isWatched ? '#10b981' : 'rgba(255,255,255,0.5)', fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                        >
                                            ✓
                                        </button>
                                        {isSelected && (
                                            <span style={{ width: 24, height: 24, borderRadius: '50%', flexShrink: 0, background: 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: 'white' }}>▶</span>
                                        )}
                                        {pct > 0 && (
                                            <div style={{ position: 'absolute', left: 14, right: 14, bottom: 3, height: 3, borderRadius: 2, background: 'rgba(255, 255, 255, 0.15)' }}>
                                                <div style={{ height: '100%', width: `${pct}%`, borderRadius: 2, background: 'var(--ns-accent)' }} />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                            {windowEpisodes && epEnd < episodes.length && (
                                <div style={{ height: (episodes.length - epEnd) * EP_ROW_H }} aria-hidden="true" />
                            )}
                        </div>
                    </>
                )}

                {/* Loading */}
                {loading && (
                    <div style={{ margin: 'auto', textAlign: 'center', color: 'rgba(255, 255, 255, 0.5)', fontSize: 13 }}>{t('contentModal', 'loadingEpisodes')}</div>
                )}

                {/* Error / retry */}
                {!loading && loadError && (
                    <div style={{ margin: 'auto', textAlign: 'center', color: 'rgba(255, 255, 255, 0.7)', fontSize: 13 }}>
                        <p style={{ marginBottom: 12 }}>{t('contentModal', 'episodesLoadError')}</p>
                        <button onClick={() => setRetryNonce(n => n + 1)} style={{ padding: '8px 20px', borderRadius: 8, border: '1px solid rgba(var(--ns-accent-rgb), 0.6)', background: 'rgba(var(--ns-accent-rgb), 0.25)', color: 'white', cursor: 'pointer', fontWeight: 600 }}>{t('common', 'retry')}</button>
                    </div>
                )}
            </div>
        </div>
    );
}
