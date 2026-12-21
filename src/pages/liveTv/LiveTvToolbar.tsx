import type { Dispatch, SetStateAction } from 'react';
import { SortSelect } from '../../components/SortSelect';
import { FAV_CHECK_LIMIT, type FavoritesHealthCheck } from '../../hooks/useFavoritesHealthCheck';
import type { useLanguage } from '../../services/languageService';
import type { CatalogSort } from '../../utils/catalogSort';
import type { LiveStream } from './types';

type Traduzir = ReturnType<typeof useLanguage>['t'];

interface LiveTvToolbarProps {
    t: Traduzir;
    filteredStreams: LiveStream[];
    playingChannel: LiveStream | null;
    hasFavorites: boolean;
    favoritesSelected: boolean;
    favCheck: FavoritesHealthCheck<LiveStream>;
    groupVariants: boolean;
    setGroupVariantsState: Dispatch<SetStateAction<boolean>>;
    onlyWithEpg: boolean;
    setOnlyWithEpgState: Dispatch<SetStateAction<boolean>>;
    hiddenCount: number;
    showHidden: boolean;
    setShowHidden: Dispatch<SetStateAction<boolean>>;
    sortBy: CatalogSort;
    setSortBy: Dispatch<SetStateAction<CatalogSort>>;
    setSelectedChannel: Dispatch<SetStateAction<LiveStream | null>>;
    setPlayingChannel: Dispatch<SetStateAction<LiveStream | null>>;
    onOpenMultiView: () => void;
    onOpenFavMosaic: () => void;
}

/** Botões do topo da TV ao vivo: multi-view, mosaico, sonda, variantes, aleatório, EPG, ocultos e ordenação. */
export function LiveTvToolbar({
    t, filteredStreams, playingChannel, hasFavorites, favoritesSelected, favCheck,
    groupVariants, setGroupVariantsState, onlyWithEpg, setOnlyWithEpgState,
    hiddenCount, showHidden, setShowHidden, sortBy, setSortBy,
    setSelectedChannel, setPlayingChannel, onOpenMultiView, onOpenFavMosaic,
}: LiveTvToolbarProps) {
    return (
        <div style={{
            position: 'absolute', top: 22, right: 84, zIndex: 20,
            display: 'flex', alignItems: 'center', gap: 10,
        }}>
            <button
                onClick={onOpenMultiView}
                title={t('liveTV', 'multiViewHint')}
                style={{
                    padding: '9px 16px',
                    borderRadius: 12,
                    border: '1px solid rgba(var(--ns-accent-rgb), 0.5)',
                    background: 'rgba(var(--ns-accent-rgb), 0.15)',
                    color: 'var(--ns-accent-light)',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                }}
            >
                🔲 {t('liveTV', 'multiView')}
            </button>
            {hasFavorites && (
                <button
                    onClick={onOpenFavMosaic}
                    title={t('favMosaic', 'hint')}
                    style={{
                        padding: '9px 16px',
                        borderRadius: 12,
                        border: '1px solid rgba(var(--ns-accent-rgb), 0.5)',
                        background: 'rgba(var(--ns-accent-rgb), 0.15)',
                        color: 'var(--ns-accent-light)',
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                    }}
                >
                    🧩 {t('favMosaic', 'title')}
                </button>
            )}
            {favoritesSelected && (
                <button
                    onClick={() => { void favCheck.check(filteredStreams); }}
                    disabled={favCheck.busy}
                    title={t('liveTV', 'favCheckHint').replace('{n}', String(FAV_CHECK_LIMIT))}
                    style={{
                        padding: '8px 14px',
                        borderRadius: 10,
                        border: '1px solid rgba(255,255,255,0.15)',
                        background: 'rgba(255,255,255,0.06)',
                        color: 'rgba(255,255,255,0.7)',
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                    }}
                >
                    {favCheck.busy ? `⏳ ${t('liveTV', 'favChecking')}` : favCheck.msg || `🩺 ${t('liveTV', 'favCheck')}`}
                </button>
            )}
            <button
                onClick={() => {
                    const next = !groupVariants;
                    setGroupVariantsState(next);
                    if (next) localStorage.removeItem('neostream_group_variants');
                    else localStorage.setItem('neostream_group_variants', 'off');
                }}
                title={t('liveTV', 'groupVariantsHint')}
                style={{
                    padding: '8px 14px',
                    borderRadius: 10,
                    border: groupVariants ? '1px solid rgba(var(--ns-accent-rgb), 0.5)' : '1px solid rgba(255,255,255,0.15)',
                    background: groupVariants ? 'rgba(var(--ns-accent-rgb), 0.15)' : 'rgba(255,255,255,0.06)',
                    color: groupVariants ? 'var(--ns-accent-light)' : 'rgba(255,255,255,0.7)',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                }}
            >
                🧬 FHD/HD/SD
            </button>
            <button
                onClick={() => {
                    const pool = filteredStreams.filter(s => s.stream_id !== playingChannel?.stream_id);
                    const list = pool.length > 0 ? pool : filteredStreams;
                    if (list.length === 0) return;
                    const target = list[Math.floor(Math.random() * list.length)];
                    setSelectedChannel(target);
                    setPlayingChannel(target);
                }}
                title={t('liveTV', 'randomZapHint')}
                style={{
                    padding: '8px 14px',
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.15)',
                    background: 'rgba(255,255,255,0.06)',
                    color: 'rgba(255,255,255,0.7)',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                }}
            >
                🎲
            </button>
            <button
                onClick={() => {
                    const next = !onlyWithEpg;
                    setOnlyWithEpgState(next);
                    if (next) localStorage.setItem('neostream_live_only_epg', 'on');
                    else localStorage.removeItem('neostream_live_only_epg');
                }}
                title={t('liveTV', 'onlyEpgHint')}
                style={{
                    padding: '8px 14px',
                    borderRadius: 10,
                    border: onlyWithEpg ? '1px solid rgba(var(--ns-accent-rgb), 0.5)' : '1px solid rgba(255,255,255,0.15)',
                    background: onlyWithEpg ? 'rgba(var(--ns-accent-rgb), 0.15)' : 'rgba(255,255,255,0.06)',
                    color: onlyWithEpg ? 'var(--ns-accent-light)' : 'rgba(255,255,255,0.7)',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                }}
            >
                📅 EPG
            </button>
            {(hiddenCount > 0 || showHidden) && (
                <button
                    onClick={() => setShowHidden(v => !v)}
                    title={t('liveTV', 'hiddenHint')}
                    style={{
                        padding: '8px 14px',
                        borderRadius: 10,
                        border: showHidden ? '1px solid rgba(var(--ns-accent-rgb), 0.5)' : '1px solid rgba(255,255,255,0.15)',
                        background: showHidden ? 'rgba(var(--ns-accent-rgb), 0.15)' : 'rgba(255,255,255,0.06)',
                        color: showHidden ? 'var(--ns-accent-light)' : 'rgba(255,255,255,0.7)',
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                    }}
                >
                    🙈 {hiddenCount}
                </button>
            )}
            <SortSelect value={sortBy} onChange={setSortBy} withRating={false} withMyWatch inline />
        </div>
    );
}
