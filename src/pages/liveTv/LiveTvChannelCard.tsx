import { LazyImage } from '../../components/LazyImage';
import type { useLanguage } from '../../services/languageService';
import type { LiveStream } from './types';

type Traduzir = ReturnType<typeof useLanguage>['t'];

interface LiveTvChannelCardProps {
    t: Traduzir;
    stream: LiveStream;
    selected: boolean;
    /** Marcado como fora do ar pela sonda de favoritos. */
    dead: boolean;
    showHidden: boolean;
    canToggleKids: boolean;
    kidsAllowed: boolean;
    onSelect: (stream: LiveStream) => void;
    onToggleHidden: (stream: LiveStream) => void;
    onToggleKids: (stream: LiveStream) => void;
    onHoverStart: (stream: LiveStream, rect: DOMRect) => void;
    onHoverEnd: () => void;
}

/** Um card de canal da grade da TV ao vivo. */
export function LiveTvChannelCard({
    t, stream, selected, dead, showHidden, canToggleKids, kidsAllowed,
    onSelect, onToggleHidden, onToggleKids, onHoverStart, onHoverEnd,
}: LiveTvChannelCardProps) {
    return (
        <div
            onClick={() => onSelect(stream)}
            onContextMenu={(e) => {
                e.preventDefault();
                onToggleHidden(stream);
            }}
            title={t('liveTV', showHidden ? 'unhideHint' : 'hideHint')}
            onMouseEnter={(e) => onHoverStart(stream, e.currentTarget.getBoundingClientRect())}
            onMouseLeave={onHoverEnd}
            className="channel-card"
            style={{
                background: selected
                    ? 'linear-gradient(135deg, rgba(59, 130, 246, 0.2) 0%, rgba(55, 65, 81, 1) 100%)'
                    : 'linear-gradient(135deg, rgba(31, 41, 55, 0.8) 0%, rgba(55, 65, 81, 0.9) 100%)',
                padding: '12px 16px',
                borderRadius: '12px',
                border: selected
                    ? '1px solid rgba(59, 130, 246, 0.5)'
                    : '1px solid rgba(255, 255, 255, 0.06)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '16px'
            }}
        >
            <div
                className="channel-logo"
                style={{
                    position: 'relative',
                    width: '56px',
                    height: '56px',
                    background: 'linear-gradient(145deg, rgba(55, 65, 81, 1) 0%, rgba(31, 41, 55, 1) 100%)',
                    borderRadius: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    flexShrink: 0,
                    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)'
                }}
            >
                {stream.tv_archive === 1 && (
                    <span
                        title={t('liveTV', 'catchupBadge')}
                        style={{
                            position: 'absolute', top: 2, right: 2, zIndex: 1,
                            fontSize: 10, lineHeight: 1, padding: '2px 4px',
                            borderRadius: 6,
                            background: 'rgba(var(--ns-accent-rgb), 0.85)',
                            color: 'white'
                        }}
                    >
                        ⏪
                    </span>
                )}
                {stream.stream_icon ? (
                    <LazyImage
                        src={stream.stream_icon}
                        alt=""
                        style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '4px' }}
                        fallback={(
                            <div style={{
                                width: '100%',
                                height: '100%',
                                background: 'linear-gradient(135deg, #3b82f6 0%, var(--ns-accent) 100%)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '20px'
                            }}>📺</div>
                        )}
                    />
                ) : (
                    <div style={{
                        width: '100%',
                        height: '100%',
                        background: 'linear-gradient(135deg, #3b82f6 0%, var(--ns-accent) 100%)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '20px'
                    }}>📺</div>
                )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{
                    color: selected ? '#93c5fd' : 'rgba(229, 231, 235, 1)',
                    fontSize: '14px',
                    fontWeight: selected ? '600' : '500',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    letterSpacing: '-0.2px'
                }}>
                    {stream.name}
                </p>
                {dead && (
                    <span style={{ color: '#f87171', fontSize: 11, fontWeight: 800 }}>⚠ {t('liveTV', 'offAir')}</span>
                )}
            </div>
            {canToggleKids && (
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleKids(stream);
                    }}
                    title={t('liveTV', 'kidsToggleHint')}
                    style={{
                        flexShrink: 0,
                        width: 26,
                        height: 26,
                        borderRadius: 8,
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: 13,
                        background: kidsAllowed
                            ? 'rgba(34, 197, 94, 0.35)'
                            : 'rgba(255, 255, 255, 0.08)'
                    }}
                >
                    👶
                </button>
            )}
            {selected && (
                <div style={{
                    width: '8px',
                    height: '8px',
                    background: '#3b82f6',
                    borderRadius: '50%',
                    boxShadow: '0 0 10px rgba(59, 130, 246, 0.6)',
                    animation: 'pulse 2s ease-in-out infinite'
                }} />
            )}
        </div>
    );
}
