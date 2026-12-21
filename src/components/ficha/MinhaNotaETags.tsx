import type { Dispatch, SetStateAction } from 'react';
import { allTags, getMark, setRating, toggleTag } from '../../services/personalMarksService';
import { isTraktConnected, traktRate } from '../../services/traktService';
import { useLanguage } from '../../services/languageService';
import type { DadosDoConteudo } from './fichaCompartilhado';

interface Props {
    contentType: 'series' | 'movie';
    contentId: string;
    contentData: DadosDoConteudo;
    tagInput: string;
    setTagInput: Dispatch<SetStateAction<string>>;
    setRefresh: Dispatch<SetStateAction<number>>;
}

/** ⭐ Minha nota + 🏷️ tags pessoais (locais à máquina). */
export function MinhaNotaETags({ contentType, contentId, contentData, tagInput, setTagInput, setRefresh }: Props) {
    const { t } = useLanguage();
    return (
        <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
            <div title={t('contentModal', 'myRating')} style={{ whiteSpace: 'nowrap' }}>
                {[1, 2, 3, 4, 5].map(star => (
                    <button
                        key={star}
                        onClick={() => {
                            const current = getMark(contentType, contentId).rating ?? 0;
                            const next = current === star ? 0 : star;
                            setRating(contentType, contentId, next);
                            // ⭐ Item 36: espelha no Trakt (2–10; 0 remove) — fire-and-forget.
                            if (isTraktConnected()) void traktRate(contentType, contentData.name, next);
                            setRefresh(r => r + 1);
                        }}
                        aria-label={`${t('contentModal', 'myRating')}: ${star}`}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 18, padding: 2, opacity: (getMark(contentType, contentId).rating ?? 0) >= star ? 1 : 0.25 }}
                    >
                        ⭐
                    </button>
                ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {(getMark(contentType, contentId).tags ?? []).map(tag => (
                    <button
                        key={tag}
                        onClick={() => { toggleTag(contentType, contentId, tag); setRefresh(r => r + 1); }}
                        title={tag}
                        style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.18)', color: 'rgba(255,255,255,0.85)', borderRadius: 999, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}
                    >
                        🏷️ {tag} ✕
                    </button>
                ))}
                <input
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && tagInput.trim()) {
                            toggleTag(contentType, contentId, tagInput);
                            setTagInput('');
                            setRefresh(r => r + 1);
                        }
                    }}
                    placeholder={t('contentModal', 'tagPlaceholder')}
                    list="ns-known-tags"
                    style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.15)', color: 'white', borderRadius: 999, padding: '5px 10px', fontSize: 12, width: 90 }}
                />
                <datalist id="ns-known-tags">
                    {allTags().map(tag => <option key={tag} value={tag} />)}
                </datalist>
            </div>
        </div>
    );
}
