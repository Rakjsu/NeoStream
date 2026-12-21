import { useState, useRef } from 'react';
import { profileService } from '../../services/profileService';
import { useLanguage } from '../../services/languageService';
import { extractYouTubeId } from '../../utils/youtube';

interface Props {
    trailerUrl: string | null;
    /** Há um player por cima da ficha: cai no pôster e some com os controles do trailer. */
    suspended: boolean;
    name: string;
    cover: string;
}

/** Hero da ficha: trailer do YouTube (autoplay, mudo) ou o pôster de reserva. */
export function TrailerDaFicha({ trailerUrl, suspended, name, cover }: Props) {
    const { t } = useLanguage();
    const trailerFrameRef = useRef<HTMLIFrameElement>(null);
    // Trailer sound preference, remembered per profile (default muted so autoplay works).
    const soundPrefKey = () => `neostream_trailer_muted_${profileService.getActiveProfile()?.id ?? 'default'}`;
    const [trailerMuted, setTrailerMuted] = useState<boolean>(() => {
        try { return localStorage.getItem(`neostream_trailer_muted_${profileService.getActiveProfile()?.id ?? 'default'}`) !== '0'; } catch { return true; }
    });

    // Mute/unmute the YouTube trailer in place via the IFrame API (no reload).
    const sendToTrailer = (func: 'mute' | 'unMute') => {
        trailerFrameRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
    };
    const toggleTrailerSound = () => {
        setTrailerMuted(prev => {
            const next = !prev;
            sendToTrailer(next ? 'mute' : 'unMute');
            try { localStorage.setItem(soundPrefKey(), next ? '1' : '0'); } catch { /* ignore */ }
            return next;
        });
    };

    return (
        <div style={{
            position: 'relative',
            flex: '1 1 0',
            minWidth: 0,
            aspectRatio: '16 / 9',
            background: '#000',
            overflow: 'hidden'
        }}>
            {(() => {
                // Com player por cima, cai no pôster: desmontar o iframe é o
                // único jeito garantido de calar o trailer — o `sendToTrailer`
                // é postMessage sem resposta e uma ordem perdida deixaria o
                // áudio (e o download do segundo vídeo) rolando para sempre.
                const trailerId = suspended ? null : extractYouTubeId(trailerUrl);
                if (trailerId) {
                    return (
                        <iframe
                            ref={trailerFrameRef}
                            src={`https://www.youtube-nocookie.com/embed/${trailerId}?autoplay=1&mute=1&controls=0&modestbranding=1&rel=0&playsinline=1&loop=1&playlist=${trailerId}&enablejsapi=1`}
                            title={`${name} trailer`}
                            referrerPolicy="strict-origin-when-cross-origin"
                            allow="autoplay; encrypted-media; picture-in-picture"
                            onLoad={() => { if (!trailerMuted) window.setTimeout(() => sendToTrailer('unMute'), 600); }}
                            style={{
                                position: 'absolute',
                                top: '50%',
                                left: '50%',
                                width: '100%',
                                height: '100%',
                                transform: 'translate(-50%, -50%) scale(1.02)',
                                border: 'none',
                                pointerEvents: 'none'
                            }}
                        />
                    );
                }
                return (
                    <img
                        src={cover}
                        alt={name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                );
            })()}

            {/* Fade into the content below */}
            <div style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                background: 'linear-gradient(to bottom, transparent 55%, var(--ns-bg-panel) 100%)'
            }} />

            {/* ⛶ Trailer em tela cheia com 1 clique (ESC volta) */}
            {!suspended && extractYouTubeId(trailerUrl) && (
                <button
                    onClick={() => { void trailerFrameRef.current?.requestFullscreen().catch(() => undefined); }}
                    title={t('contentModal', 'trailerFullscreen')}
                    aria-label={t('contentModal', 'trailerFullscreen')}
                    style={{
                        position: 'absolute',
                        bottom: 14,
                        right: 62,
                        width: 40,
                        height: 40,
                        borderRadius: '50%',
                        background: 'rgba(0, 0, 0, 0.55)',
                        border: '1px solid rgba(255, 255, 255, 0.35)',
                        color: 'white',
                        fontSize: 16,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 5
                    }}
                >
                    ⛶
                </button>
            )}

            {/* Mute / unmute toggle (only when a trailer is playing) */}
            {!suspended && extractYouTubeId(trailerUrl) && (
                <button
                    onClick={toggleTrailerSound}
                    title={trailerMuted ? t('contentModal', 'unmute') : t('contentModal', 'mute')}
                    aria-label={trailerMuted ? 'Ativar som' : 'Silenciar'}
                    style={{
                        position: 'absolute',
                        bottom: 14,
                        right: 14,
                        width: 40,
                        height: 40,
                        borderRadius: '50%',
                        background: 'rgba(0, 0, 0, 0.55)',
                        border: '1px solid rgba(255, 255, 255, 0.35)',
                        color: 'white',
                        fontSize: 16,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 5
                    }}
                >
                    {trailerMuted ? '🔇' : '🔊'}
                </button>
            )}
        </div>
    );
}
