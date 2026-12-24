import { useEffect, useState } from 'react';
import { useLanguage } from '../../services/languageService';
import { collectBackup, applyBackup, decryptBackup, encryptBackup, isEncryptedBackup, toBackupPlaylist, toPlaylistImport, type BackupPlaylist, type MainPlaylistPayload } from '../../services/backupService';
import { remapLocalStoragePlaylistScope } from '../../services/playlistIdRemap';
import { SYNC_PASSWORD_MIN_LENGTH, getMaquinasComOutraSenha } from '../../services/syncCipher';
import { useSaveAnimation } from './useSaveAnimation';

interface SyncConfig { enabled: boolean; dirPath: string; machineId: string; lastSyncAt: number; hasPassword?: boolean }

interface BackupFileResult {
    success: boolean;
    canceled?: boolean;
    path?: string;
    json?: string;
    error?: string;
}

export function BackupSection() {
    const { t } = useLanguage();
    const { saveAnimation, triggerSaveAnimation } = useSaveAnimation();
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);
    const [pendingImportJson, setPendingImportJson] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // Senha opcional: cifra o export e destranca imports NEOENC2 e NEOENC3.
    const [backupPassword, setBackupPassword] = useState('');
    // Auto-backup config (lives in the main process store)
    const [autoBackup, setAutoBackup] = useState<{ enabled: boolean; dirPath: string; lastBackupAt: number } | null>(null);
    // Machine sync config (lives in the main process store)
    const [syncConfig, setSyncConfig] = useState<SyncConfig | null>(null);
    // Senha da sincronização: o campo é só digitação; o valor guardado nunca volta do main.
    const [syncPassInput, setSyncPassInput] = useState('');
    const [confirmRemovePass, setConfirmRemovePass] = useState(false);
    const [machinesLocked, setMachinesLocked] = useState<string[]>(() => getMaquinasComOutraSenha());
    // ☁️ Pastas de nuvem detectadas (OneDrive/Dropbox/Google Drive locais)
    const [cloudDirs, setCloudDirs] = useState<{ provider: string; path: string }[]>([]);

    useEffect(() => {
        let cancelled = false;
        window.ipcRenderer.invoke('backup:auto-config-get')
            .then((result: { success: boolean; config?: { enabled: boolean; dirPath: string; lastBackupAt: number } }) => {
                if (!cancelled && result?.success && result.config) setAutoBackup(result.config);
            })
            .catch(() => undefined);
        window.ipcRenderer.invoke('backup:cloud-dirs')
            .then((result: { success: boolean; dirs?: { provider: string; path: string }[] }) => {
                if (!cancelled && result?.success && result.dirs) setCloudDirs(result.dirs);
            })
            .catch(() => undefined);
        window.ipcRenderer.invoke('sync:config-get')
            .then((result: { success: boolean; config?: SyncConfig }) => {
                if (!cancelled && result?.success && result.config) setSyncConfig(result.config);
            })
            .catch(() => undefined);
        const onSyncApplied = (event: Event) => {
            const added = (event as CustomEvent<{ added: number }>).detail?.added ?? 0;
            if (added > 0) setSuccessMessage(t('backup', 'syncApplied').replace('{n}', String(added)));
        };
        window.addEventListener('neostream:sync-applied', onSyncApplied);
        const onSyncLocked = (event: Event) => {
            setMachinesLocked((event as CustomEvent<{ machines: string[] }>).detail?.machines ?? []);
        };
        window.addEventListener('neostream:sync-locked', onSyncLocked);
        return () => {
            cancelled = true;
            window.removeEventListener('neostream:sync-locked', onSyncLocked);
            window.removeEventListener('neostream:sync-applied', onSyncApplied);
        };
    }, [t]);

    const handleSyncToggle = async (enabled: boolean) => {
        if (enabled && !syncConfig?.dirPath) {
            const picked = await window.ipcRenderer.invoke('sync:choose-dir') as { success: boolean; config?: SyncConfig };
            if (!picked.success || !picked.config) return; // canceled
            setSyncConfig(picked.config);
        }
        const result = await window.ipcRenderer.invoke('sync:config-set', { enabled }) as { success: boolean; config?: SyncConfig };
        if (result.success && result.config) setSyncConfig(result.config);
    };

    const applySyncPassword = async (password: string | null) => {
        setErrorMessage(null);
        setSuccessMessage(null);
        const result = await window.ipcRenderer.invoke('sync:password-set', { password }).catch(() => undefined) as
            { success: boolean; config?: SyncConfig; error?: string } | undefined;
        if (result?.success && result.config) {
            setSyncConfig(result.config);
            setSyncPassInput('');
            setConfirmRemovePass(false);
            setSuccessMessage(t('backup', password ? 'syncPassSaved' : 'syncPassRemoved'));
        } else {
            setErrorMessage(t('backup', result?.error === 'short' ? 'syncPassShort' : 'exportError'));
        }
    };

    const handleSyncPasswordSave = () => {
        const password = syncPassInput.trim();
        if (password.length < SYNC_PASSWORD_MIN_LENGTH) {
            setErrorMessage(t('backup', 'syncPassShort'));
            return;
        }
        void applySyncPassword(password);
    };

    const handleSyncNow = async () => {
        await window.ipcRenderer.invoke('sync:run-now').catch(() => undefined);
        setSuccessMessage(t('backup', 'syncStarted'));
    };

    const handleUseCloudDir = async (dirPath: string) => {
        const result = await window.ipcRenderer.invoke('backup:cloud-use', { dirPath }) as { success: boolean; config?: { enabled: boolean; dirPath: string; lastBackupAt: number } };
        if (result.success && result.config) {
            setAutoBackup(result.config);
            triggerSaveAnimation('cloud');
        }
    };

    const handleAutoBackupToggle = async (enabled: boolean) => {
        if (enabled && !autoBackup?.dirPath) {
            const picked = await window.ipcRenderer.invoke('backup:choose-dir') as { success: boolean; config?: { enabled: boolean; dirPath: string; lastBackupAt: number } };
            if (!picked.success || !picked.config) return; // canceled
            setAutoBackup(picked.config);
        }
        const result = await window.ipcRenderer.invoke('backup:auto-config-set', { enabled }) as { success: boolean; config?: { enabled: boolean; dirPath: string; lastBackupAt: number } };
        if (result.success && result.config) setAutoBackup(result.config);
    };

    const handleExport = async () => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setBusy(true);
        try {
            // Saved playlists come from the main-process store; passwords are
            // base64-encoded before touching the file.
            let playlists: BackupPlaylist[] = [];
            try {
                const exported = await window.ipcRenderer.invoke('backup:export-playlists') as {
                    success: boolean;
                    playlists?: MainPlaylistPayload[];
                };
                if (exported.success && exported.playlists) {
                    playlists = exported.playlists.map(toBackupPlaylist);
                }
            } catch { /* main handler absent in old builds — export without playlists */ }

            // v3: the user's OpenSubtitles credentials ride along too.
            let openSubtitles: { apiKey: string; username: string; password: string } | undefined;
            try {
                const cfg = await window.ipcRenderer.invoke('opensubtitles:get-config') as
                    { success: boolean; apiKey: string; username: string; password: string } | null;
                if (cfg?.success && cfg.apiKey) openSubtitles = { apiKey: cfg.apiKey, username: cfg.username, password: cfg.password };
            } catch { /* export without OpenSubtitles */ }

            const payload = collectBackup(playlists, openSubtitles);
            let json = JSON.stringify(payload, null, 2);
            if (backupPassword.trim()) json = await encryptBackup(json, backupPassword.trim());
            const result = await window.ipcRenderer.invoke(
                'backup:save-file',
                { json }
            ) as BackupFileResult;

            if (result.success) {
                triggerSaveAnimation('export');
            } else if (!result.canceled) {
                setErrorMessage(t('backup', 'exportError'));
            }
        } catch (error) {
            console.error('[Backup] Export failed:', error);
            setErrorMessage(t('backup', 'exportError'));
        } finally {
            setBusy(false);
        }
    };

    const handleImportClick = async () => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setBusy(true);
        try {
            const result = await window.ipcRenderer.invoke('backup:load-file') as BackupFileResult;
            if (result.success && result.json) {
                // Ask for confirmation before overwriting current data
                setPendingImportJson(result.json);
            } else if (!result.canceled) {
                setErrorMessage(t('backup', 'importError'));
            }
        } catch (error) {
            console.error('[Backup] Load failed:', error);
            setErrorMessage(t('backup', 'importError'));
        } finally {
            setBusy(false);
        }
    };

    const handleConfirmImport = async () => {
        if (!pendingImportJson) return;

        try {
            let jsonText = pendingImportJson;
            if (isEncryptedBackup(jsonText)) {
                const decrypted = await decryptBackup(jsonText, backupPassword.trim());
                if (decrypted === null) {
                    setErrorMessage(t('backup', 'wrongPassword'));
                    setPendingImportJson(null);
                    return;
                }
                jsonText = decrypted;
            }
            const parsed: unknown = JSON.parse(jsonText);
            const report = applyBackup(parsed);

            // v2 backups also carry saved playlists — restored in the main store.
            if (report.playlists.length > 0) {
                try {
                    const res = await window.ipcRenderer.invoke('backup:import-playlists', {
                        playlists: report.playlists.map(toPlaylistImport)
                    }) as { idMap?: Record<string, string> } | undefined;
                    // O `applyBackup` acima já gravou os dados com o id da
                    // máquina de ORIGEM; só agora sabemos o id daqui. Restore é
                    // autoritativo, então a chave do arquivo sobrepõe a local.
                    remapLocalStoragePlaylistScope(res?.idMap ?? {});
                } catch (error) {
                    console.error('[Backup] Playlist import failed:', error);
                }
            }

            // v3: restore is authoritative — apply the OpenSubtitles creds too.
            if (report.openSubtitles) {
                await window.ipcRenderer.invoke('opensubtitles:set-config', report.openSubtitles)
                    .catch((error: unknown) => console.error('[Backup] OpenSubtitles restore failed:', error));
            }

            if (report.failed.length > 0) setErrorMessage(t('backup', 'importPartial'));
            else setSuccessMessage(t('backup', 'importSuccess'));
        } catch (error) {
            console.error('[Backup] Apply failed:', error);
            setErrorMessage(t('backup', 'invalidFile'));
        } finally {
            setPendingImportJson(null);
        }
    };

    return (
        <div className="section-card">
            <div className="section-header">
                <div className="section-icon" style={{ background: 'linear-gradient(135deg, #64748b, #475569)' }}>💾</div>
                <div>
                    <h2>{t('backup', 'title')}</h2>
                    <p>{t('backup', 'description')}</p>
                </div>
            </div>

            <div className="settings-group">
                {/* Export */}
                <div className="setting-item">
                    <div className="setting-info">
                        <label>{t('backup', 'exportTitle')}</label>
                        <p>{t('backup', 'exportDesc')}</p>
                    </div>
                    <button
                        className="check-btn"
                        style={{ width: 'auto', padding: '14px 24px' }}
                        onClick={handleExport}
                        disabled={busy}
                    >
                        <span>📤</span>
                        <span>{t('backup', 'exportButton')}</span>
                    </button>
                    {saveAnimation === 'export' && (
                        <span className="save-indicator">{t('backup', 'exported')}</span>
                    )}
                </div>

                {/* Import */}
                <div className="setting-item">
                    <div className="setting-info">
                        <label>{t('backup', 'importTitle')}</label>
                        <p>{t('backup', 'importDesc')}</p>
                    </div>
                    <button
                        className="check-btn"
                        style={{ width: 'auto', padding: '14px 24px' }}
                        onClick={handleImportClick}
                        disabled={busy}
                    >
                        <span>📥</span>
                        <span>{t('backup', 'importButton')}</span>
                    </button>
                </div>

                {/* Senha opcional do arquivo de backup */}
                <div className="setting-item">
                    <div className="setting-info">
                        <label>🔒 {t('backup', 'passwordTitle')}</label>
                        <p>{t('backup', 'passwordDesc')}</p>
                    </div>
                    <input
                        type="password"
                        value={backupPassword}
                        onChange={(e) => setBackupPassword(e.target.value)}
                        placeholder={t('backup', 'passwordPlaceholder')}
                        autoComplete="new-password"
                        style={{
                            width: 200, padding: '12px 14px', borderRadius: 10,
                            border: '1px solid rgba(255,255,255,.15)', background: 'rgba(255,255,255,.06)',
                            color: '#fff', fontSize: 14,
                        }}
                    />
                </div>

                {/* Scheduled automatic backup */}
                <div className="setting-item">
                    <div className="setting-info">
                        <label>🗓️ {t('backup', 'autoTitle')}</label>
                        <p>
                            {t('backup', 'autoDesc')}
                            {autoBackup?.dirPath ? ` · ${autoBackup.dirPath}` : ''}
                            {autoBackup?.lastBackupAt
                                ? ` · ${t('backup', 'autoLast')}: ${new Date(autoBackup.lastBackupAt).toLocaleDateString()}`
                                : ''}
                        </p>
                    </div>
                    <label className="toggle-switch">
                        <input
                            type="checkbox"
                            checked={autoBackup?.enabled ?? false}
                            onChange={(e) => void handleAutoBackupToggle(e.target.checked)}
                        />
                        <span className="toggle-slider"></span>
                    </label>
                </div>

                {/* ☁️ Atalhos: apontar o auto-backup pra pasta sincronizada da nuvem */}
                {cloudDirs.length > 0 && (
                    <div className="backup-actions" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <span style={{ color: '#9ca3af', fontSize: 13 }}>☁️ {t('backup', 'cloudUse')}:</span>
                        {cloudDirs.map(dir => (
                            <button
                                key={dir.provider}
                                className="check-btn"
                                style={{ width: 'auto', padding: '10px 20px' }}
                                onClick={() => void handleUseCloudDir(dir.path)}
                            >
                                <span>{dir.provider}</span>
                            </button>
                        ))}
                        {saveAnimation === 'cloud' && (
                            <span className="save-indicator">{t('backup', 'cloudSet')}</span>
                        )}
                    </div>
                )}

                {/* Multi-machine sync over a synced folder */}
                <div className="setting-item">
                    <div className="setting-info">
                        <label>🔄 {t('backup', 'syncTitle')}</label>
                        <p>
                            {t('backup', 'syncDesc')}
                            {syncConfig?.dirPath ? ` · ${syncConfig.dirPath}` : ''}
                            {syncConfig?.lastSyncAt
                                ? ` · ${t('backup', 'syncLast')}: ${new Date(syncConfig.lastSyncAt).toLocaleString()}`
                                : ''}
                        </p>
                    </div>
                    <label className="toggle-switch">
                        <input
                            type="checkbox"
                            checked={syncConfig?.enabled ?? false}
                            onChange={(e) => void handleSyncToggle(e.target.checked)}
                        />
                        <span className="toggle-slider"></span>
                    </label>
                </div>

                {syncConfig?.enabled && (
                    <div className="backup-actions" style={{ display: 'flex', gap: 12 }}>
                        <button
                            className="check-btn"
                            style={{ width: 'auto', padding: '10px 20px' }}
                            onClick={() => void handleSyncNow()}
                        >
                            <span>🔄</span>
                            <span>{t('backup', 'syncNow')}</span>
                        </button>
                    </div>
                )}

                {syncConfig?.enabled && (
                    <>
                        <div className="setting-item">
                            <div className="setting-info">
                                <label>🔒 {t('backup', 'syncPassTitle')}</label>
                                <p>{t('backup', 'syncPassDesc')}</p>
                            </div>
                            <input
                                type="password"
                                value={syncPassInput}
                                onChange={(e) => setSyncPassInput(e.target.value)}
                                placeholder={t('backup', 'syncPassPlaceholder')}
                                autoComplete="new-password"
                                style={{
                                    width: 200, padding: '12px 14px', borderRadius: 10,
                                    border: '1px solid rgba(255,255,255,.15)', background: 'rgba(255,255,255,.06)',
                                    color: '#fff', fontSize: 14,
                                }}
                            />
                        </div>
                        <div className="backup-actions" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                            <button
                                className="check-btn"
                                style={{ width: 'auto', padding: '10px 20px' }}
                                onClick={handleSyncPasswordSave}
                                disabled={!syncPassInput.trim()}
                            >
                                <span>{t('backup', syncConfig.hasPassword ? 'syncPassChange' : 'syncPassSet')}</span>
                            </button>
                            {syncConfig.hasPassword && !confirmRemovePass && (
                                <button
                                    className="check-btn"
                                    style={{ width: 'auto', padding: '10px 20px' }}
                                    onClick={() => setConfirmRemovePass(true)}
                                >
                                    <span>{t('backup', 'syncPassRemove')}</span>
                                </button>
                            )}
                        </div>
                        {confirmRemovePass && (
                            <div className="certificate-warning">
                                <p>{t('backup', 'syncPassRemoveWarn')}</p>
                                <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
                                    <button className="check-btn" style={{ width: 'auto', padding: '10px 20px' }} onClick={() => void applySyncPassword(null)}>
                                        <span>{t('backup', 'syncPassRemoveYes')}</span>
                                    </button>
                                    <button className="check-btn" style={{ width: 'auto', padding: '10px 20px' }} onClick={() => setConfirmRemovePass(false)}>
                                        <span>{t('backup', 'syncPassRemoveNo')}</span>
                                    </button>
                                </div>
                            </div>
                        )}
                        {syncConfig.hasPassword
                            ? <div className="last-check"><span>{t('backup', 'syncPassOn')}</span></div>
                            : <div className="certificate-warning">{t('backup', 'syncNoPassWarn')}</div>}
                        {machinesLocked.length > 0 && (
                            <div className="certificate-warning" style={{ borderColor: 'rgba(239, 68, 68, 0.4)', background: 'rgba(239, 68, 68, 0.12)' }}>
                                ⚠️ {t('backup', 'syncLocked').replace('{machines}', machinesLocked.join(', '))}
                            </div>
                        )}
                    </>
                )}

                {/* Credentials are not part of the backup */}
                <div className="certificate-warning">
                    {t('backup', 'credentialsNote')}
                </div>

                {errorMessage && (
                    <div className="certificate-warning" style={{ borderColor: 'rgba(239, 68, 68, 0.4)', background: 'rgba(239, 68, 68, 0.12)' }}>
                        ⚠️ {errorMessage}
                    </div>
                )}

                {successMessage && (
                    <div className="last-check">
                        <span className="check-icon">✅</span>
                        <span>{successMessage}</span>
                    </div>
                )}
            </div>

            {/* Import confirmation modal */}
            {pendingImportJson && (
                <div
                    style={{
                        position: 'fixed',
                        inset: 0,
                        background: 'rgba(0, 0, 0, 0.85)',
                        backdropFilter: 'blur(8px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 10001
                    }}
                    onClick={() => setPendingImportJson(null)}
                >
                    <div
                        style={{
                            background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
                            borderRadius: 24,
                            padding: 32,
                            maxWidth: 480,
                            width: '90%',
                            border: '1px solid rgba(var(--ns-accent-rgb), 0.2)',
                            boxShadow: '0 25px 80px rgba(0, 0, 0, 0.5)'
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div style={{ textAlign: 'center', marginBottom: 24 }}>
                            <span style={{ fontSize: 48, display: 'block', marginBottom: 12 }}>⚠️</span>
                            <h2 style={{ color: 'white', fontSize: 24, fontWeight: 700, margin: 0 }}>
                                {t('backup', 'confirmImportTitle')}
                            </h2>
                        </div>

                        <p style={{ color: '#9ca3af', textAlign: 'center', lineHeight: 1.6, marginBottom: 28 }}>
                            {t('backup', 'confirmImportMessage')}
                            {/* D114: o restore não apaga playlist (o import do main só faz upsert) */}
                            {' '}{t('backup', 'confirmImportKeepsPlaylists')}
                        </p>

                        <div style={{ display: 'flex', gap: 12 }}>
                            <button
                                style={{
                                    flex: 1,
                                    padding: '14px 20px',
                                    borderRadius: 12,
                                    fontSize: 15,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    border: '2px solid rgba(255, 255, 255, 0.2)',
                                    background: 'rgba(255, 255, 255, 0.1)',
                                    color: 'rgba(255, 255, 255, 0.8)'
                                }}
                                onClick={() => setPendingImportJson(null)}
                            >
                                {t('backup', 'confirmImportCancel')}
                            </button>
                            <button
                                style={{
                                    flex: 1,
                                    padding: '14px 20px',
                                    borderRadius: 12,
                                    fontSize: 15,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    border: 'none',
                                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                                    color: 'white',
                                    boxShadow: '0 8px 24px rgba(239, 68, 68, 0.3)'
                                }}
                                onClick={() => void handleConfirmImport()}
                            >
                                {t('backup', 'confirmImportConfirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
