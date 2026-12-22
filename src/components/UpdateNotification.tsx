import { useState, useEffect } from 'react';
import { useLanguage, languageService } from '../services/languageService';
import { updateService } from '../services/updateService';
import { SHOW_UP_TO_DATE_MODAL_EVENT } from './updateNotificationBus';
import type { UpdateInfo, DownloadProgress } from '../types/update';
import './UpdateNotification.css';

export function UpdateNotification() {
    const { t } = useLanguage();
    const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
    const [isVisible, setIsVisible] = useState(false);
    const [isDownloading, setIsDownloading] = useState(false);
    const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
    const [isDownloaded, setIsDownloaded] = useState(false);
    const [instalacaoAdiada, setInstalacaoAdiada] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isUpToDate, setIsUpToDate] = useState(false);
    const [currentVersion, setCurrentVersion] = useState<string>('');
    // 🍎 macOS sem assinatura da Apple não instala sozinho (ver
    // electron/macUpdateSupport.ts): aqui o aviso vira "baixar no site".
    const [instalaSozinho, setInstalaSozinho] = useState(true);
    const [abriuNoSite, setAbriuNoSite] = useState(false);

    useEffect(() => {
        let vivo = true;
        void updateService.autoInstallSupport().then(({ supported }) => {
            if (vivo) setInstalaSozinho(supported);
        });
        return () => { vivo = false; };
    }, []);

    useEffect(() => {
        // Listen for manual trigger to show "up to date" modal
        const handleShowUpToDate = () => {
            setIsUpToDate(true);
            setCurrentVersion(__APP_VERSION__);
            setIsVisible(true);
        };
        window.addEventListener(SHOW_UP_TO_DATE_MODAL_EVENT, handleShowUpToDate);

        // Listen for update available
        const cleanupAvailable = updateService.onUpdateAvailable((info) => {
                        setUpdateInfo(info);
            setIsUpToDate(false);
            setIsVisible(true);
            setError(null);
        });

        // Listen for no update available (already up to date)
        // Note: We don't auto-show modal here, only when user manually triggers check
        const cleanupNotAvailable = updateService.onUpdateNotAvailable(() => {
                        // Only update state, don't show modal automatically
            // Modal will be shown when user clicks "Check for updates"
        });

        // Listen for download progress
        const cleanupProgress = updateService.onDownloadProgress((progress) => {
            setDownloadProgress(progress);
        });

        // Listen for update downloaded
        const cleanupDownloaded = updateService.onUpdateDownloaded(() => {
                        setIsDownloading(false);
            setIsDownloaded(true);
        });

        // Instalação automática adiada: entra no próximo fechamento
        const cleanupDeferred = updateService.onInstallDeferred(() => {
            setInstalacaoAdiada(true);
            setIsDownloading(false);
            setIsDownloaded(true);
            setIsVisible(true);
        });

        // Listen for errors
        const cleanupError = updateService.onUpdateError((err) => {
            console.error('Update error:', err);
            setError(err.message || languageService.t('updates', 'updateError'));
            setIsDownloading(false);
        });

        return () => {
            window.removeEventListener(SHOW_UP_TO_DATE_MODAL_EVENT, handleShowUpToDate);
            cleanupAvailable();
            cleanupNotAvailable();
            cleanupProgress();
            cleanupDownloaded();
            cleanupDeferred();
            cleanupError();
        };
    }, []);

    const handleDownload = async () => {
        setIsDownloading(true);
        setError(null);
        const resultado = await updateService.downloadUpdate();
        if (resultado.manual) {
            // Não houve download: o main abriu a página da release no navegador.
            setAbriuNoSite(true);
            setIsDownloading(false);
        }
    };

    const handleInstall = async () => {
        await updateService.installUpdate();
    };

    const handleClose = () => {
        setIsVisible(false);
        setIsUpToDate(false);
    };

    const handleSkip = async () => {
        if (updateInfo?.version) {
            await updateService.skipVersion(updateInfo.version);
        }
        setIsVisible(false);
    };

    if (!isVisible) return null;

    // Modal for "Up to Date"
    if (isUpToDate) {
        return (
            <>
                <style>{notificationStyles}</style>
                <div className="update-backdrop" onClick={handleClose} />
                <div className="update-notification">
                    <div className="update-header">
                        <div className="update-icon" style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}>✓</div>
                        <div>
                            <h3>{t('updates', 'upToDateTitle')}</h3>
                            <p className="version-info" style={{ color: '#10b981' }}>
                                v{currentVersion || __APP_VERSION__}
                            </p>
                        </div>
                        <button className="close-btn" onClick={handleClose}>✕</button>
                    </div>
                    <div className="update-content">
                        <div className="download-complete">
                            <span className="success-icon">✓</span>
                            <span>{t('updates', 'upToDateMessage')}</span>
                        </div>
                    </div>
                    <div className="update-actions">
                        <button className="btn-primary" onClick={handleClose} style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}>
                            <span>👍</span>
                            {t('updates', 'gotIt')}
                        </button>
                    </div>
                </div>
            </>
        );
    }

    // Modal for "Update Available"
    if (!updateInfo) return null;

    return (
        <>
            <style>{notificationStyles}</style>

            {/* Backdrop */}
            <div className="update-backdrop" onClick={handleClose} />

            {/* Notification Modal */}
            <div className="update-notification">
                {/* Header */}
                <div className="update-header">
                    <div className="update-icon">🚀</div>
                    <div>
                        <h3>{t('updates', 'newVersionTitle')}</h3>
                        <p className="version-info">
                            v{updateInfo.version}
                        </p>
                    </div>
                    <button className="close-btn" onClick={handleClose}>✕</button>
                </div>

                {/* Content */}
                <div className="update-content">
                    {error ? (
                        <div className="error-message">
                            <span>⚠️</span>
                            <span>{error}</span>
                        </div>
                    ) : isDownloading ? (
                        <div className="download-progress">
                            <div className="progress-text">
                                <span>{t('updates', 'downloading')}</span>
                                <span>{downloadProgress?.percent?.toFixed(0) || 0}%</span>
                            </div>
                            <div className="progress-bar">
                                <div
                                    className="progress-fill"
                                    style={{ width: `${downloadProgress?.percent || 0}%` }}
                                />
                            </div>
                            <div className="progress-details">
                                {downloadProgress?.transferred && downloadProgress?.total && (
                                    <span>
                                        {(downloadProgress.transferred / 1024 / 1024).toFixed(1)} MB /
                                        {(downloadProgress.total / 1024 / 1024).toFixed(1)} MB
                                    </span>
                                )}
                                {downloadProgress?.bytesPerSecond && (
                                    <span>
                                        {(downloadProgress.bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s
                                    </span>
                                )}
                            </div>
                        </div>
                    ) : isDownloaded ? (
                        <div className="download-complete">
                            <span className="success-icon">✓</span>
                            <span>{t('updates', instalacaoAdiada ? 'installDeferred' : 'downloadedRestart')}</span>
                        </div>
                    ) : abriuNoSite ? (
                        <div className="download-complete">
                            <span className="success-icon">✓</span>
                            <span>{t('updates', 'releasePageOpened')}</span>
                        </div>
                    ) : !instalaSozinho ? (
                        <p className="update-description">
                            {t('updates', 'manualDownloadHint')}
                        </p>
                    ) : (
                        <p className="update-description">
                            {t('updates', 'newVersionDescription')}
                        </p>
                    )}
                </div>

                {/* Actions */}
                <div className="update-actions">
                    {isDownloaded ? (
                        <button className="btn-primary" onClick={handleInstall}>
                            <span>🔄</span>
                            {t('updates', 'restartAndInstall')}
                        </button>
                    ) : isDownloading ? (
                        <button className="btn-secondary" disabled>
                            <span className="spinner" />
                            {t('updates', 'downloadingShort')}
                        </button>
                    ) : (
                        <>
                            <button className="btn-primary" onClick={handleDownload}>
                                <span>{instalaSozinho ? '📥' : '🌐'}</span>
                                {instalaSozinho ? t('updates', 'downloadNow') : t('updates', 'openReleasePage')}
                            </button>
                            <button className="btn-secondary" onClick={handleClose}>
                                <span>⏰</span>
                                {t('updates', 'later')}
                            </button>
                            <button className="btn-skip" onClick={handleSkip}>
                                {t('updates', 'skipVersion')}
                            </button>
                        </>
                    )}
                </div>
            </div>
        </>
    );
}

// So `.progress-bar`, `.error-message` e `.spinner` ficam aqui (o resto esta em UpdateNotification.css):
// o mesmo nome solto existe em outras telas, e um .css importado entraria na cascata em outra ordem.
const notificationStyles = `
.progress-bar {
    height: 8px;
    background: rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    overflow: hidden;
}
.error-message {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px;
    background: rgba(239, 68, 68, 0.1);
    border-radius: 12px;
    color: #fca5a5;
    font-size: 14px;
}
.spinner {
    width: 18px;
    height: 18px;
    border: 2px solid rgba(255, 255, 255, 0.3);
    border-top-color: white;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
}
`;
