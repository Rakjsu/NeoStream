import { useState, useEffect } from 'react';
import { useLanguage, languageService } from '../services/languageService';
import { updateService } from '../services/updateService';
import { SHOW_UP_TO_DATE_MODAL_EVENT } from './updateNotificationBus';
import type { UpdateInfo, DownloadProgress } from '../types/update';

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

const notificationStyles = `
/* Update Notification Styles */
.update-backdrop {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(8px);
    z-index: 9998;
    animation: fadeIn 0.3s ease;
}

.update-notification {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 90%;
    max-width: 420px;
    background: linear-gradient(135deg, var(--ns-bg-panel) 0%, var(--ns-bg-tint) 100%);
    border: 1px solid rgba(var(--ns-accent-rgb), 0.3);
    border-radius: 24px;
    padding: 24px;
    z-index: 9999;
    box-shadow: 
        0 25px 50px -12px rgba(0, 0, 0, 0.5),
        0 0 0 1px rgba(255, 255, 255, 0.05),
        0 0 60px rgba(var(--ns-accent-rgb), 0.2);
    animation: slideUp 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
}

@keyframes slideUp {
    from { 
        opacity: 0;
        transform: translate(-50%, -40%);
    }
    to { 
        opacity: 1;
        transform: translate(-50%, -50%);
    }
}

.update-header {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 20px;
}

.update-icon {
    width: 56px;
    height: 56px;
    background: linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to));
    border-radius: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 28px;
    box-shadow: 0 8px 24px rgba(var(--ns-accent-rgb), 0.4);
}

.update-header h3 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    color: white;
}

.version-info {
    margin: 4px 0 0 0;
    font-size: 14px;
    color: var(--ns-accent);
    font-weight: 600;
}

.close-btn {
    margin-left: auto;
    width: 32px;
    height: 32px;
    border: none;
    background: rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    color: rgba(255, 255, 255, 0.6);
    font-size: 16px;
    cursor: pointer;
    transition: all 0.2s;
}

.close-btn:hover {
    background: rgba(255, 255, 255, 0.2);
    color: white;
}

.update-content {
    margin-bottom: 24px;
}

.update-description {
    color: rgba(255, 255, 255, 0.7);
    font-size: 14px;
    line-height: 1.6;
    margin: 0;
}

.download-progress {
    padding: 16px;
    background: rgba(var(--ns-accent-rgb), 0.1);
    border-radius: 12px;
}

.progress-text {
    display: flex;
    justify-content: space-between;
    margin-bottom: 12px;
    color: white;
    font-size: 14px;
    font-weight: 500;
}

.progress-bar {
    height: 8px;
    background: rgba(255, 255, 255, 0.1);
    border-radius: 4px;
    overflow: hidden;
}

.progress-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--ns-accent), var(--ns-accent-grad-to));
    border-radius: 4px;
    transition: width 0.3s ease;
}

.progress-details {
    display: flex;
    justify-content: space-between;
    margin-top: 10px;
    font-size: 12px;
    color: rgba(255, 255, 255, 0.5);
}

.download-complete {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px;
    background: rgba(16, 185, 129, 0.1);
    border-radius: 12px;
    color: #6ee7b7;
    font-size: 14px;
}

.success-icon {
    width: 28px;
    height: 28px;
    background: linear-gradient(135deg, #10b981, #059669);
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    color: white;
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

.update-actions {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.btn-primary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    width: 100%;
    padding: 14px 24px;
    background: linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to));
    border: none;
    border-radius: 12px;
    color: white;
    font-size: 15px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.3s;
    box-shadow: 0 8px 24px rgba(var(--ns-accent-rgb), 0.3);
}

.btn-primary:hover {
    transform: translateY(-2px);
    box-shadow: 0 12px 32px rgba(var(--ns-accent-rgb), 0.4);
}

.btn-secondary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    width: 100%;
    padding: 12px 24px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 12px;
    color: white;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.2s;
}

.btn-secondary:hover {
    background: rgba(255, 255, 255, 0.12);
}

.btn-secondary:disabled {
    opacity: 0.6;
    cursor: not-allowed;
}

.btn-skip {
    background: none;
    border: none;
    color: rgba(255, 255, 255, 0.4);
    font-size: 13px;
    cursor: pointer;
    padding: 8px;
    transition: color 0.2s;
}

.btn-skip:hover {
    color: rgba(255, 255, 255, 0.7);
}

.spinner {
    width: 18px;
    height: 18px;
    border: 2px solid rgba(255, 255, 255, 0.3);
    border-top-color: white;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
}

@keyframes spin {
    to { transform: rotate(360deg); }
}
`;
