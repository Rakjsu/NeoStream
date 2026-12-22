import { useState, useEffect } from 'react';
import { useLanguage } from '../services/languageService';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { novidadesDaRelease, pareceAutoGerada } from '../utils/releaseNotes';
import './PostUpdateChangelog.css';


export function PostUpdateChangelog() {
    const [isVisible, setIsVisible] = useState(false);
    const [notes, setNotes] = useState<string[] | null>(null);
    const [previousVersion, setPreviousVersion] = useState<string>('');
    const { t } = useLanguage();

    useEffect(() => {
        // Check if this is first launch after update
        const lastVersion = localStorage.getItem('lastAppVersion');
        const currentVersion = __APP_VERSION__;

        if (lastVersion && lastVersion !== currentVersion) {
            // Version changed - show changelog
            queueMicrotask(() => {
                setPreviousVersion(lastVersion);
                setIsVisible(true);
            });
        }

        // NAO marca como visto aqui.
        //
        // O modal e one-shot: gravar a versao neste ponto queimava a unica
        // chance de mostrar as novidades. Quem abrisse o app na janela entre a
        // tag subir e o dono reescrever a release via o texto auto-gerado do
        // GitHub — titulos de PR com `by @fulano in <url>` — e nunca mais via
        // as notas de verdade. Quem marca agora e o efeito de busca, e so
        // quando o texto ja e o definitivo.
        if (!lastVersion) localStorage.setItem('lastAppVersion', currentVersion);
    }, []);

    const handleClose = () => {
        setIsVisible(false);
    };

    // Diálogo de verdade: papel, trava de foco, Esc e devolução do foco.
    const { containerRef, dialogProps } = useDialogA11y({
        aberto: isVisible,
        aoFechar: handleClose,
        rotulo: t('changelog', 'title'),
    });

    // As novidades REAIS vêm das release notes da versão instalada (GitHub).
    // Sem rede (ou release sem notas), fica o fallback genérico com o link.
    useEffect(() => {
        if (!isVisible) return;
        let cancelled = false;
        fetch(`https://api.github.com/repos/Rakjsu/NeoStream/releases/tags/v${__APP_VERSION__}`)
            .then(res => (res.ok ? res.json() : null))
            .then((release: { body?: string } | null) => {
                if (cancelled) return;
                const corpo = release?.body ?? '';
                if (corpo) {
                    const itens = novidadesDaRelease(corpo);
                    if (itens.length > 0) setNotes(itens);
                }
                // Só considera "visto" quando o texto já é o definitivo. Com o
                // corpo ainda auto-gerado, a versão não é gravada e o modal
                // volta na próxima abertura — quando a release já foi escrita.
                if (!corpo || !pareceAutoGerada(corpo)) {
                    localStorage.setItem('lastAppVersion', __APP_VERSION__);
                }
            })
            .catch(() => {
                // Offline: o fallback cobre a tela, mas não queima a chance de
                // mostrar as novidades de verdade quando houver rede.
            });
        return () => { cancelled = true; };
    }, [isVisible]);

    if (!isVisible) return null;

    return (
        <>

            {/* Backdrop */}
            <div className="changelog-backdrop" onClick={handleClose} />

            {/* Modal */}
            <div className="changelog-modal" ref={containerRef} {...dialogProps}>
                {/* Header */}
                <div className="changelog-header">
                    <div className="changelog-icon">🎉</div>
                    <div>
                        <h3>{t('changelog', 'updateInstalled')}</h3>
                        <p className="changelog-version">
                            v{previousVersion} → v{__APP_VERSION__}
                        </p>
                    </div>
                    <button className="changelog-close" onClick={handleClose}>✕</button>
                </div>

                {/* Content */}
                <div className="changelog-content">
                    <h4>✨ {t('changelog', 'whatsNew')} v{__APP_VERSION__}:</h4>

                    {notes ? (
                        <div className="changelog-section">
                            <ul>
                                {notes.map((line, index) => (
                                    <li key={index}>{line}</li>
                                ))}
                            </ul>
                        </div>
                    ) : (
                        <div className="changelog-section">
                            <p style={{ margin: 0, opacity: 0.8 }}>{t('changelog', 'fallback')}</p>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="changelog-footer">
                    <button className="changelog-btn" onClick={handleClose}>
                        <span>👍</span>
                        {t('changelog', 'gotIt')}
                    </button>
                </div>
            </div>
        </>
    );
}
