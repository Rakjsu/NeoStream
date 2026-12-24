import { Fragment } from 'react';
import { useLanguage } from '../../services/languageService';
import { TEXTO_LEGAL } from './textoLegal';

/** `**texto**` vira negrito; o resto segue como texto puro. */
function comNegrito(texto: string) {
    return texto.split('**').map((parte, i) =>
        i % 2 === 1 ? <strong key={i} className="legal-strong">{parte}</strong> : <Fragment key={i}>{parte}</Fragment>);
}

/**
 * Modal de Termos de Uso / Politica de Privacidade. Os termos usam a cor de
 * destaque do tema; a privacidade, o verde fixo de sempre (`legal-green`).
 */
export function LegalModal({ doc, onClose }: { doc: 'termos' | 'privacidade'; onClose: () => void }) {
    const { t, language } = useLanguage();
    const documento = TEXTO_LEGAL[language][doc];
    const verde = doc === 'privacidade';

    return (
        <div
            className={`legal-overlay${verde ? ' legal-green' : ''}`}
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <style>{legalModalStyles}</style>
            <div className="legal-card">
                <div className="legal-header">
                    <h2 className="legal-title">
                        <span className="legal-icon">{verde ? '🔒' : '📄'}</span>
                        <span className="legal-title-text">{documento.titulo}</span>
                    </h2>
                    <button className="legal-close" onClick={onClose}>
                        ✕ {t('common', 'close')}
                    </button>
                </div>
                <div className="legal-body">
                    <p className="legal-updated">
                        <strong>📅 {documento.ultimaAtualizacao}</strong> <span>{documento.dataDaAtualizacao}</span>
                    </p>
                    {documento.secoes.map((secao, i) => (
                        <Fragment key={i}>
                            <h3>{i + 1}. {secao.titulo}</h3>
                            <p className={secao.destaque ? 'legal-warn' : undefined}>{comNegrito(secao.texto)}</p>
                            {secao.itens && (
                                <ul>
                                    {secao.itens.map((item, j) => <li key={j}>{item}</li>)}
                                </ul>
                            )}
                        </Fragment>
                    ))}
                </div>
            </div>
        </div>
    );
}

const legalModalStyles = `
.legal-overlay {
    --legal-accent: var(--ns-accent);
    --legal-rgb: var(--ns-accent-rgb);
    --legal-grad-from: var(--ns-accent);
    --legal-grad-to: var(--ns-accent-grad-to);
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.9);
    backdrop-filter: blur(12px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    padding: 20px;
    animation: modalFadeIn 0.3s ease;
}
.legal-overlay.legal-green {
    --legal-accent: #10b981;
    --legal-rgb: 16, 185, 129;
    --legal-grad-from: #10b981;
    --legal-grad-to: #059669;
}
.legal-card {
    background: linear-gradient(145deg, #1e293b 0%, #0f172a 100%);
    border-radius: 24px;
    padding: 32px;
    max-width: 700px;
    width: 100%;
    max-height: calc(80 * var(--ns-vh));
    overflow: auto;
    border: 1px solid rgba(var(--legal-rgb), 0.3);
    box-shadow: 0 25px 80px rgba(0, 0, 0, 0.5), 0 0 40px rgba(var(--legal-rgb), 0.1);
    animation: modalSlideIn 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.legal-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; }
.legal-title { color: white; font-size: 24px; font-weight: 700; margin: 0; display: flex; align-items: center; gap: 12px; }
.legal-icon { font-size: 32px; animation: iconPulse 2s ease infinite; }
.legal-title-text {
    background: linear-gradient(135deg, var(--legal-grad-from) 0%, var(--legal-grad-to) 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
}
.legal-close {
    background: rgba(var(--legal-rgb), 0.15);
    border: 1px solid rgba(var(--legal-rgb), 0.3);
    border-radius: 12px;
    padding: 10px 16px;
    color: var(--legal-accent);
    cursor: pointer;
    font-size: 14px;
    font-weight: 600;
    transition: all 0.2s ease;
}
.legal-close:hover { background: rgba(var(--legal-rgb), 0.25); transform: scale(1.05); }
.legal-body { color: #9ca3af; font-size: 14px; line-height: 1.8; animation: fadeInUp 0.5s ease 0.2s both; }
.legal-updated {
    margin-bottom: 16px;
    padding: 12px 16px;
    background: rgba(var(--legal-rgb), 0.1);
    border-radius: 12px;
    border: 1px solid rgba(var(--legal-rgb), 0.2);
}
.legal-updated strong { color: var(--legal-accent); }
.legal-updated span { color: white; }
.legal-body h3 { color: var(--legal-accent); font-size: 16px; margin-top: 24px; margin-bottom: 12px; }
.legal-body ul { margin-left: 20px; margin-top: 8px; }
.legal-body .legal-warn { color: #10b981; }
.legal-body .legal-strong { color: white; }
@keyframes modalFadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
}
@keyframes modalSlideIn {
    from { opacity: 0; transform: translateY(-40px) scale(0.95); }
    to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes iconPulse {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.1); }
}
@keyframes fadeInUp {
    from { opacity: 0; transform: translateY(20px); }
    to { opacity: 1; transform: translateY(0); }
}
`;
