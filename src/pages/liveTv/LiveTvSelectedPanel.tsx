import type { Dispatch, RefObject, SetStateAction } from 'react';
import { UpNextList } from '../../components/UpNextList';
import { qualityLabel } from '../../services/channelVariantsService';
import { epgService } from '../../services/epgService';
import { favoritesService } from '../../services/favoritesService';
import type { useLanguage } from '../../services/languageService';
import { isRestartable } from '../../utils/epgGuide';
import { mobilePushMessageKey } from '../../utils/mobilePushResult';
import type { EPGProgram, LiveStream } from './types';

type Traduzir = ReturnType<typeof useLanguage>['t'];

interface LiveTvSelectedPanelProps {
    t: Traduzir;
    selectedChannel: LiveStream;
    /** Outras qualidades (FHD/HD/SD) do mesmo canal. */
    qualityVariants: LiveStream[];
    previewVideoRef: RefObject<HTMLVideoElement | null>;
    currentProgram: EPGProgram | null;
    upcomingPrograms: EPGProgram[];
    progressTick: number;
    replayablePrograms: EPGProgram[];
    favoriteChannelIds: Set<string>;
    setFavoriteChannelIds: Dispatch<SetStateAction<Set<string>>>;
    sendMobileMsg: string;
    setSendMobileMsg: Dispatch<SetStateAction<string>>;
    setSelectedChannel: Dispatch<SetStateAction<LiveStream | null>>;
    setPlayingChannel: Dispatch<SetStateAction<LiveStream | null>>;
    setReplayPlayback: Dispatch<SetStateAction<{ channel: LiveStream; program: EPGProgram } | null>>;
}

/** Painel do canal escolhido: prévia, botões de ação e a programação (agora, a seguir e replay). */
export function LiveTvSelectedPanel({
    t, selectedChannel, qualityVariants, previewVideoRef, currentProgram, upcomingPrograms, progressTick,
    replayablePrograms, favoriteChannelIds, setFavoriteChannelIds, sendMobileMsg, setSendMobileMsg,
    setSelectedChannel, setPlayingChannel, setReplayPlayback,
}: LiveTvSelectedPanelProps) {
    return (
        <div style={{
            padding: '24px 20px 24px 60px',
            marginBottom: '24px',
            background: 'linear-gradient(135deg, rgba(17, 24, 39, 0.98) 0%, rgba(31, 41, 55, 0.95) 50%, rgba(17, 24, 39, 0.98) 100%)',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            animation: 'slideDown 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
            backdropFilter: 'blur(20px)'
        }}>
            <style>{`
                            @keyframes slideDown {
                                from { opacity: 0; transform: translateY(-20px); }
                                to { opacity: 1; transform: translateY(0); }
                            }
                            @keyframes fadeInScale {
                                from { opacity: 0; transform: scale(0.95); }
                                to { opacity: 1; transform: scale(1); }
                            }
                            @keyframes shimmer {
                                0% { background-position: -200% 0; }
                                100% { background-position: 200% 0; }
                            }
                            @keyframes progressGlow {
                                0%, 100% { box-shadow: 0 0 8px rgba(59, 130, 246, 0.5); }
                                50% { box-shadow: 0 0 16px rgba(59, 130, 246, 0.8); }
                            }
                            @keyframes pulse {
                                0%, 100% { opacity: 1; }
                                50% { opacity: 0.6; }
                            }
                            @keyframes liveGlow {
                                0%, 100% { box-shadow: 0 0 10px rgba(239, 68, 68, 0.6), 0 0 20px rgba(239, 68, 68, 0.4); }
                                50% { box-shadow: 0 0 20px rgba(239, 68, 68, 0.8), 0 0 40px rgba(239, 68, 68, 0.5); }
                            }
                            @keyframes liveDot {
                                0%, 100% { opacity: 1; transform: scale(1); }
                                50% { opacity: 0.5; transform: scale(0.7); }
                            }
                            @keyframes slideUp {
                                from { opacity: 0; transform: translateY(20px); }
                                to { opacity: 1; transform: translateY(0); }
                            }
                            .epg-program-item {
                                animation: slideUp 0.4s ease-out forwards;
                            }
                            .epg-item { transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1); }
                            .epg-item:hover { transform: translateX(8px); background: rgba(255, 255, 255, 0.1) !important; }
                            .preview-container { flex: 1; min-width: 0; }
                            .epg-container { flex: 1; min-width: 0; }
                            @media (max-width: 1200px) {
                                .preview-epg-wrapper { flex-direction: column !important; }
                                .preview-container, .epg-container { flex: none !important; width: 100% !important; }
                            }
                        `}</style>

            {/* Channel Title */}
            <h2 style={{
                fontSize: 'clamp(24px, 3vw, 32px)',
                fontWeight: '800',
                background: 'linear-gradient(135deg, #ffffff 0%, #94a3b8 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                marginBottom: '20px',
                letterSpacing: '-0.5px',
                animation: 'fadeInScale 0.5s ease-out'
            }}>
                {selectedChannel.name}
            </h2>

            <div className="preview-epg-wrapper" style={{ display: 'flex', gap: '24px', alignItems: 'flex-start' }}>
                {/* Preview Video Container - 50% */}
                <div className="preview-container" style={{ animation: 'fadeInScale 0.5s ease-out 0.1s both' }}>
                    <div style={{
                        width: '100%',
                        aspectRatio: '16/9',
                        borderRadius: '16px',
                        overflow: 'hidden',
                        position: 'relative',
                        marginBottom: '20px',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                        border: '1px solid rgba(255, 255, 255, 0.1)'
                    }}>
                        <video
                            id="preview-video"
                            key={selectedChannel.stream_id}
                            ref={previewVideoRef}
                            autoPlay
                            muted
                            playsInline
                            style={{ width: '100%', height: '100%', objectFit: 'cover', background: 'transparent' }}
                        />
                        {/* Live Badge */}
                        <div style={{
                            position: 'absolute',
                            top: '16px',
                            right: '16px',
                            background: 'linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)',
                            padding: '8px 16px',
                            borderRadius: '24px',
                            fontSize: '11px',
                            fontWeight: '700',
                            color: 'white',
                            textTransform: 'uppercase',
                            letterSpacing: '1.5px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            animation: 'liveGlow 2s ease-in-out infinite'
                        }}>
                            <span style={{
                                width: '8px',
                                height: '8px',
                                background: 'white',
                                borderRadius: '50%',
                                animation: 'liveDot 1s ease-in-out infinite'
                            }} />
                            {t('liveTV', 'live')}
                        </div>
                    </div>

                    {/* Buttons */}
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                        {qualityVariants.map(variant => (
                            <button
                                key={variant.stream_id}
                                title={variant.name}
                                onClick={() => {
                                    setPlayingChannel(variant);
                                    setSelectedChannel(null);
                                }}
                                style={{
                                    padding: '14px 18px',
                                    background: 'rgba(255, 255, 255, 0.08)',
                                    color: 'white',
                                    fontWeight: '700',
                                    fontSize: '13px',
                                    borderRadius: '12px',
                                    border: '1px solid rgba(255, 255, 255, 0.15)',
                                    cursor: 'pointer',
                                }}
                            >
                                {qualityLabel(variant.name)}
                            </button>
                        ))}
                        <button
                            onClick={() => {
                                setPlayingChannel(selectedChannel);
                                setSelectedChannel(null);
                            }}
                            style={{
                                flex: '1 1 auto',
                                minWidth: '150px',
                                padding: '14px 32px',
                                background: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
                                color: 'white',
                                fontWeight: '700',
                                fontSize: '15px',
                                borderRadius: '12px',
                                border: 'none',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '10px',
                                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                                boxShadow: '0 10px 30px -5px rgba(59, 130, 246, 0.5)'
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.transform = 'translateY(-2px) scale(1.02)';
                                e.currentTarget.style.boxShadow = '0 15px 40px -5px rgba(59, 130, 246, 0.6)';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.transform = 'translateY(0) scale(1)';
                                e.currentTarget.style.boxShadow = '0 10px 30px -5px rgba(59, 130, 246, 0.5)';
                            }}
                        >
                            <span style={{ fontSize: '18px' }}>▶</span> {t('liveTV', 'watchNow')}
                        </button>

                        {currentProgram && isRestartable(currentProgram, selectedChannel) && (
                            <button
                                onClick={() => setReplayPlayback({ channel: selectedChannel, program: currentProgram })}
                                title={currentProgram.title}
                                style={{
                                    padding: '14px 18px',
                                    background: 'rgba(var(--ns-accent-rgb), 0.18)',
                                    color: 'var(--ns-accent-light)',
                                    fontWeight: '700',
                                    fontSize: '13px',
                                    borderRadius: '12px',
                                    border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
                                    cursor: 'pointer',
                                }}
                            >
                                ⏮ {t('liveTV', 'restartProgram')}
                            </button>
                        )}

                        <button
                            onClick={() => {
                                const id = String(selectedChannel.stream_id);
                                if (favoriteChannelIds.has(id)) {
                                    favoritesService.remove(id, 'channel');
                                } else {
                                    favoritesService.add({
                                        id,
                                        type: 'channel',
                                        title: selectedChannel.name,
                                        poster: selectedChannel.stream_icon || '',
                                        streamId: selectedChannel.stream_id
                                    });
                                }
                                setFavoriteChannelIds(new Set(
                                    favoritesService.getAll().filter(f => f.type === 'channel').map(f => f.id)));
                            }}
                            title={favoriteChannelIds.has(String(selectedChannel.stream_id))
                                ? t('liveTV', 'unfavoriteChannel')
                                : t('liveTV', 'favoriteChannel')}
                            style={{
                                padding: '14px 20px',
                                background: favoriteChannelIds.has(String(selectedChannel.stream_id))
                                    ? 'rgba(251, 191, 36, 0.2)'
                                    : 'rgba(255, 255, 255, 0.05)',
                                color: favoriteChannelIds.has(String(selectedChannel.stream_id)) ? '#fbbf24' : 'rgba(255, 255, 255, 0.9)',
                                fontWeight: '600',
                                fontSize: '17px',
                                borderRadius: '12px',
                                border: favoriteChannelIds.has(String(selectedChannel.stream_id))
                                    ? '1px solid rgba(251, 191, 36, 0.5)'
                                    : '1px solid rgba(255, 255, 255, 0.15)',
                                cursor: 'pointer',
                                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
                            }}
                        >
                            {favoriteChannelIds.has(String(selectedChannel.stream_id)) ? '⭐' : '☆'}
                        </button>

                        <button
                            onClick={() => {
                                void window.ipcRenderer.invoke('web-remote:play-on-mobile', {
                                    streamId: selectedChannel.stream_id,
                                    name: selectedChannel.name
                                }).then((result: { success?: boolean; delivered?: number; status?: string }) => {
                                    setSendMobileMsg(t('common', mobilePushMessageKey(result)));
                                    setTimeout(() => setSendMobileMsg(''), 4000);
                                }).catch(() => undefined);
                            }}
                            title={t('liveTV', 'sendToPhone')}
                            style={{
                                padding: '14px 20px',
                                background: 'rgba(255, 255, 255, 0.05)',
                                color: 'rgba(255, 255, 255, 0.9)',
                                fontWeight: '600',
                                fontSize: '17px',
                                borderRadius: '12px',
                                border: '1px solid rgba(255, 255, 255, 0.15)',
                                cursor: 'pointer',
                            }}
                        >
                            📱
                        </button>

                        {sendMobileMsg && (
                            <span style={{ alignSelf: 'center', color: 'rgba(255,255,255,0.75)', fontSize: '12px' }}>
                                {sendMobileMsg}
                            </span>
                        )}

                        <button
                            onClick={() => setSelectedChannel(null)}
                            style={{
                                padding: '14px 24px',
                                background: 'rgba(255, 255, 255, 0.05)',
                                color: 'rgba(255, 255, 255, 0.9)',
                                fontWeight: '600',
                                fontSize: '15px',
                                borderRadius: '12px',
                                border: '1px solid rgba(255, 255, 255, 0.15)',
                                cursor: 'pointer',
                                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                                backdropFilter: 'blur(10px)'
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)';
                                e.currentTarget.style.transform = 'translateY(-2px)';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                                e.currentTarget.style.transform = 'translateY(0)';
                            }}
                        >
                            ✕ {t('liveTV', 'close')}
                        </button>
                    </div>
                </div>

                {/* EPG Schedule Panel - 50% */}
                <div className="epg-container" style={{
                    background: 'linear-gradient(145deg, rgba(30, 41, 59, 0.8) 0%, rgba(15, 23, 42, 0.9) 100%)',
                    borderRadius: '16px',
                    padding: 'clamp(16px, 2vw, 24px)',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    backdropFilter: 'blur(20px)',
                    animation: 'fadeInScale 0.5s ease-out 0.2s both',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.4)',
                    height: 'fit-content'
                }}>
                    <h3 style={{
                        fontSize: 'clamp(16px, 2vw, 18px)',
                        fontWeight: '700',
                        color: 'white',
                        marginBottom: '20px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px'
                    }}>
                        <span style={{
                            background: 'linear-gradient(135deg, #3b82f6 0%, var(--ns-accent) 100%)',
                            padding: '8px',
                            borderRadius: '10px',
                            display: 'flex',
                            boxShadow: '0 4px 15px rgba(59, 130, 246, 0.3)'
                        }}>📺</span>
                        {t('liveTV', 'scheduleTitle')}
                    </h3>

                    {currentProgram ? (
                        <>
                            {/* Current Program */}
                            <div style={{
                                marginBottom: '20px',
                                padding: 'clamp(14px, 2vw, 20px)',
                                background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.15) 0%, rgba(var(--ns-accent-rgb), 0.1) 100%)',
                                borderRadius: '14px',
                                border: '1px solid rgba(59, 130, 246, 0.25)',
                                position: 'relative',
                                overflow: 'hidden'
                            }}>
                                <div style={{
                                    position: 'absolute',
                                    top: 0, left: 0, right: 0, bottom: 0,
                                    background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.03), transparent)',
                                    backgroundSize: '200% 100%',
                                    animation: 'shimmer 3s infinite',
                                    pointerEvents: 'none'
                                }} />

                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                                    <span style={{
                                        width: '10px',
                                        height: '10px',
                                        background: '#ef4444',
                                        borderRadius: '50%',
                                        animation: 'pulse 1.5s ease-in-out infinite',
                                        boxShadow: '0 0 10px rgba(239, 68, 68, 0.6)'
                                    }} />
                                    <span style={{ fontSize: '12px', color: '#93c5fd', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '1px' }}>
                                        {t('liveTV', 'nowPlaying')}
                                    </span>
                                </div>

                                <div style={{ fontSize: 'clamp(14px, 1.5vw, 18px)', color: 'white', fontWeight: '700', marginBottom: '8px', lineHeight: '1.4' }}>
                                    {currentProgram.title}
                                </div>

                                <div style={{ fontSize: '13px', color: 'rgba(148, 163, 184, 1)', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <span>🕐</span>
                                    {epgService.formatTime(currentProgram.start)} - {epgService.formatTime(currentProgram.end)}
                                </div>

                                {/* Progress Bar */}
                                <div key={`progress-${progressTick}`} style={{ width: '100%', height: '6px', background: 'rgba(255, 255, 255, 0.1)', borderRadius: '3px', overflow: 'hidden' }}>
                                    <div style={{
                                        width: `${epgService.getProgramProgress(currentProgram)}%`,
                                        height: '100%',
                                        background: 'linear-gradient(90deg, #3b82f6 0%, var(--ns-accent) 100%)',
                                        borderRadius: '3px',
                                        transition: 'width 1s ease',
                                        animation: 'progressGlow 2s ease-in-out infinite'
                                    }} />
                                </div>
                            </div>

                            {/* Upcoming Programs */}
                            <UpNextList programs={upcomingPrograms} heading={t('liveTV', 'upNext')} />
                        </>
                    ) : (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: 'rgba(148, 163, 184, 0.8)' }}>
                            <div style={{ fontSize: '48px', marginBottom: '16px', filter: 'grayscale(0.3)' }}>📺</div>
                            <div style={{ fontWeight: '500' }}>{t('liveTV', 'noScheduleInfo')}</div>
                        </div>
                    )}

                    {/* Replay (catch-up): recent past programs on archive channels */}
                    {replayablePrograms.length > 0 && (
                        <div style={{ marginTop: '20px' }}>
                            <div style={{ fontSize: '13px', color: 'rgba(148, 163, 184, 1)', marginBottom: '14px', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                ⏪ {t('guide', 'replay')}
                            </div>
                            {replayablePrograms.map((program, index) => (
                                <div
                                    key={program.id || `${program.start}-${index}`}
                                    className="epg-item epg-program-item"
                                    style={{
                                        marginBottom: '10px',
                                        padding: 'clamp(10px, 1.5vw, 14px) clamp(12px, 1.5vw, 16px)',
                                        background: 'rgba(var(--ns-accent-rgb), 0.05)',
                                        borderRadius: '10px',
                                        border: '1px solid rgba(255, 255, 255, 0.05)',
                                        borderLeft: '3px solid rgba(var(--ns-accent-rgb), 0.5)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '12px',
                                        animationDelay: `${index * 0.1}s`
                                    }}
                                >
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontSize: 'clamp(12px, 1.2vw, 14px)', color: 'white', fontWeight: '500', marginBottom: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            {program.title}
                                        </div>
                                        <div style={{ fontSize: '12px', color: 'rgba(148, 163, 184, 0.8)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <span style={{ opacity: 0.7 }}>🕐</span>
                                            {epgService.formatTime(program.start)} - {epgService.formatTime(program.end)}
                                        </div>
                                    </div>
                                    <button
                                        title={t('guide', 'replayOf').replace('{title}', program.title)}
                                        onClick={() => setReplayPlayback({ channel: selectedChannel, program })}
                                        style={{
                                            flexShrink: 0,
                                            padding: '8px 14px',
                                            background: 'rgba(var(--ns-accent-rgb), 0.18)',
                                            color: 'var(--ns-accent-light)',
                                            border: '1px solid rgba(var(--ns-accent-rgb), 0.4)',
                                            borderRadius: '8px',
                                            fontSize: '12px',
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            transition: 'background 0.2s ease'
                                        }}
                                        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(var(--ns-accent-rgb), 0.32)'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(var(--ns-accent-rgb), 0.18)'; }}
                                    >
                                        ▶ {t('guide', 'replay')}
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
