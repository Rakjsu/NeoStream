import { useMemo, useState } from 'react';
import { X, ChevronRight, ChevronLeft } from 'lucide-react';
import { buildWrapped, type WrappedData, type WrappedPersona } from '../services/wrappedHelpers';
import { usageStatsService } from '../services/usageStatsService';
import { useLanguage } from '../services/languageService';
import { useDialogA11y } from '../hooks/useDialogA11y';
import './WrappedOverlay.css';

// NeoStream Wrapped: a slide-based retrospective of the profile's watching,
// opened from the stats dashboard. Pure data via buildWrapped(); this
// component is presentation + slide navigation only.

const PERSONA_EMOJI: Record<WrappedPersona, string> = {
    cinephile: '🎬',
    binger: '📺',
    zapper: '⚡',
    explorer: '🧭',
};

const TYPE_EMOJI: Record<string, string> = { movie: '🎬', series: '📺', live: '📡' };

export function WrappedOverlay({ onClose }: { onClose: () => void }) {
    const { t, locale } = useLanguage();
    const wrapped: WrappedData = useMemo(() => buildWrapped(usageStatsService.getStats()), []);
    const [slide, setSlide] = useState(0);

    const weekdayName = (day: number) => {
        // 2026-06-07 was a Sunday; offset picks the wanted weekday.
        const base = new Date(2026, 5, 7 + day);
        return base.toLocaleDateString(locale, { weekday: 'long' });
    };

    const slides: React.ReactNode[] = [];

    slides.push(
        <div className="wrapped-slide" key="hours">
            <span className="wrapped-kicker">{t('wrapped', 'kicker')}</span>
            <span className="wrapped-big">{wrapped.totalHours}h</span>
            <p>{t('wrapped', 'hoursLine')}</p>
            {wrapped.distinctTitles > 0 && (
                <p className="wrapped-sub">
                    {t('wrapped', 'titlesLine').replace('{n}', String(wrapped.distinctTitles))}
                </p>
            )}
        </div>
    );

    slides.push(
        <div className="wrapped-slide" key="persona">
            <span className="wrapped-kicker">{t('wrapped', 'personaKicker')}</span>
            <span className="wrapped-big">{PERSONA_EMOJI[wrapped.persona]}</span>
            <h3>{t('wrapped', `persona_${wrapped.persona}`)}</h3>
            <div className="wrapped-share">
                <span>🎬 {wrapped.share.movies}%</span>
                <span>📺 {wrapped.share.series}%</span>
                <span>📡 {wrapped.share.live}%</span>
            </div>
        </div>
    );

    if (wrapped.topContent.length > 0) {
        slides.push(
            <div className="wrapped-slide" key="top">
                <span className="wrapped-kicker">{t('wrapped', 'topKicker')}</span>
                <ol className="wrapped-top-list">
                    {wrapped.topContent.map((item, index) => (
                        <li key={`${item.name}-${index}`}>
                            <span className="wrapped-top-rank">{index + 1}</span>
                            <span className="wrapped-top-name">{TYPE_EMOJI[item.type] ?? ''} {item.name}</span>
                            <span className="wrapped-top-hours">{Math.max(1, Math.round(item.seconds / 3600))}h</span>
                        </li>
                    ))}
                </ol>
            </div>
        );
    }

    slides.push(
        <div className="wrapped-slide" key="habits">
            <span className="wrapped-kicker">{t('wrapped', 'habitsKicker')}</span>
            <span className="wrapped-big">🔥 {wrapped.longestStreakDays}</span>
            <p>{t('wrapped', 'streakLine')}</p>
            {wrapped.busiestWeekday !== null && (
                <p className="wrapped-sub">
                    {t('wrapped', 'weekdayLine').replace('{day}', weekdayName(wrapped.busiestWeekday))}
                </p>
            )}
        </div>
    );

    const isLast = slide === slides.length - 1;

    // Dialogo de verdade: papel, trava de foco, Esc e devolucao do foco. Este
    // overlay so existe quando esta na tela, entao `aberto` e sempre true.
    const { containerRef, dialogProps } = useDialogA11y({
        aberto: true,
        aoFechar: onClose,
        rotulo: t('wrapped', 'title'),
    });

    return (
        <div className="wrapped-backdrop" onClick={onClose}>
            <div className="wrapped-card" onClick={(e) => e.stopPropagation()} ref={containerRef} {...dialogProps}>
                <button className="wrapped-close" onClick={onClose} aria-label={t('wrapped', 'close')}>
                    <X size={18} />
                </button>

                {wrapped.empty ? (
                    <div className="wrapped-slide">
                        <span className="wrapped-big">🌱</span>
                        <h3>{t('wrapped', 'emptyTitle')}</h3>
                        <p>{t('wrapped', 'emptyDesc')}</p>
                    </div>
                ) : (
                    <>
                        {slides[slide]}
                        <div className="wrapped-nav">
                            <button
                                className="wrapped-nav-btn"
                                onClick={() => setSlide(s => Math.max(0, s - 1))}
                                disabled={slide === 0}
                                aria-label={t('wrapped', 'prev')}
                            >
                                <ChevronLeft size={18} />
                            </button>
                            <div className="wrapped-dots">
                                {slides.map((_, index) => (
                                    <span key={index} className={`wrapped-dot ${index === slide ? 'active' : ''}`} />
                                ))}
                            </div>
                            {isLast ? (
                                <button className="wrapped-nav-btn wrapped-done" onClick={onClose}>
                                    {t('wrapped', 'done')}
                                </button>
                            ) : (
                                <button
                                    className="wrapped-nav-btn"
                                    onClick={() => setSlide(s => Math.min(slides.length - 1, s + 1))}
                                    aria-label={t('wrapped', 'next')}
                                >
                                    <ChevronRight size={18} />
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
