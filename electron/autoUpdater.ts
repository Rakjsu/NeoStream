import { autoUpdater } from 'electron-updater';
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import store from './store';
import log from './logger';
import { checkUpdateArtifacts, checkUpdateFeedConfig, type PolicyVerdict } from './updatePolicy';
import { instalaAtualizacaoSozinho, urlDaRelease } from './macUpdateSupport';
import { getErrorMessage } from './errorMessage';
import { algumaJanelaComSom, updateInstallDecision } from './updateInstallPolicy';
import { hasMediaOpen } from './trayMode';
import { activeRecordingCount } from './dvrHandlers';
import { isCastSessionActive } from './castHandlers';
import { hasDetachedPlaybackWindow } from './pipHandlers';
import { isMpvRunning } from './mpvPlayer';
import { filtrarConfigDeAtualizacao } from './configFilters';

interface UpdateConfig {
    checkFrequency: 'on-open' | '1-day' | '1-week' | '1-month';
    autoInstall: boolean;
    lastCheck: number;
    skippedVersion?: string;
}

const DEFAULT_CONFIG: UpdateConfig = {
    checkFrequency: 'on-open',
    autoInstall: false,
    lastCheck: 0
};

/** Release oficial — qualquer outro destino de feed é recusado. */
const EXPECTED_FEED = { owner: 'Rakjsu', repo: 'NeoStream' };

/** `app-update.yml` empacotado ao lado do app: é ele que define o feed. */
function readPackagedFeedConfig(): string | null {
    try {
        return fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf-8');
    } catch {
        return null;
    }
}

/**
 * A janela chega por getter: no macOS fechar a janela a destrói e o app segue
 * vivo (activate cria outra). Aceita a janela direta por compatibilidade.
 */
export function initializeAutoUpdater(janelaOuGetter: BrowserWindow | (() => BrowserWindow | null)) {
    const getWindow = typeof janelaOuGetter === 'function' ? janelaOuGetter : () => janelaOuGetter;
    // Janela fechada ou destruída: o aviso se perde, e o updater não quebra.
    const enviar = (canal: string, ...args: unknown[]) => {
        const win = getWindow();
        if (!win || win.isDestroyed()) return;
        win.webContents.send(canal, ...args);
    };
    // Get or initialize config
    const getConfig = (): UpdateConfig => {
        const stored = store.get('updateConfig');
        return stored ? { ...DEFAULT_CONFIG, ...stored } : DEFAULT_CONFIG;
    };

    // Save config
    const saveConfig = (config: Partial<UpdateConfig>) => {
        const current = getConfig();
        store.set('updateConfig', { ...current, ...config });
    };

    // Update last check timestamp
    const updateLastCheck = () => {
        saveConfig({ lastCheck: Date.now() });
    };

    // Check if should check for updates based on frequency
    const shouldCheckForUpdates = (): boolean => {
        const config = getConfig();
        const now = Date.now();
        const lastCheck = config.lastCheck || 0;

        const intervals = {
            'on-open': 0, // Always check on app open
            '1-day': 24 * 60 * 60 * 1000,
            '1-week': 7 * 24 * 60 * 60 * 1000,
            '1-month': 30 * 24 * 60 * 60 * 1000
        };

        const interval = intervals[config.checkFrequency];
        return (now - lastCheck) >= interval;
    };

    // Configure autoUpdater
    autoUpdater.autoDownload = false; // Manual download control
    autoUpdater.autoInstallOnAppQuit = true;
    // `forceDevUpdateConfig` NÃO desliga verificação de assinatura (isso é
    // `verifyUpdateCodeSignature`, no package.json): ele só fazia o updater
    // rodar fora do pacote, buscando um `dev-app-update.yml` qualquer da pasta
    // do projeto. No app empacotado era inócuo; em dev, transformava um arquivo
    // solto no repo num feed de atualização. Removido.
    autoUpdater.allowDowngrade = false;   // um latest.yml antigo não empurra versão vulnerável
    autoUpdater.disableWebInstaller = true; // web installer não passa por verificação de assinatura
    // (allowPrerelease fica como o electron-updater deduziu da versão atual —
    // mexer nele quebraria um eventual canal beta e não protege de nada.)

    // Sem certificado de código não há como verificar a assinatura do
    // instalador (ver updatePolicy.ts). O que sobra — e é o que aplicamos aqui
    // — é: (a) o feed tem que ser o do GitHub oficial por https e (b) todo
    // artefato tem que trazer sha512, senão o download não é conferido contra
    // nada e o .exe roda com elevação.
    const feedVerdict: PolicyVerdict = app.isPackaged
        ? checkUpdateFeedConfig(readPackagedFeedConfig(), EXPECTED_FEED)
        // Fora do pacote o electron-updater já fica inativo por conta própria.
        : { ok: true };
    if (!feedVerdict.ok) {
        log.error('[update] feed de atualização não confiável:', feedVerdict.reason);
    }

    // 🍎 macOS sem assinatura da Apple: o Squirrel.Mac recusa aplicar a
    // atualização, então baixar 167 MB só gasta a banda de quem esperou. Aqui
    // o app passa a AVISAR e abrir a página da release (ver macUpdateSupport).
    const instalaSozinho = instalaAtualizacaoSozinho({
        plataforma: process.platform,
        empacotado: app.isPackaged,
        appPath: app.getAppPath(),
        existe: (caminho) => fs.existsSync(caminho)
    });
    if (!instalaSozinho) {
        log.info('[update] app sem assinatura no macOS: atualização vira aviso + download manual');
    }

    // Vira true quando o feed da versão anunciada passou na checagem de sha512.
    let artifactsTrusted = false;
    // Versão que o feed anunciou — é a página de release que o mac vai abrir.
    let versaoAnunciada: string | null = null;
    // Vira true só quando um download verificado terminou NESTE processo.
    let downloadedThisSession = false;

    const guardedCheck = async () => {
        if (!feedVerdict.ok) {
            log.error('[update] checagem cancelada:', feedVerdict.reason);
            return null;
        }
        return autoUpdater.checkForUpdates();
    };

    // Setup event handlers
    autoUpdater.on('checking-for-update', () => {
        log.info('Checking for updates...');
        enviar('update:checking');
    });

    autoUpdater.on('update-available', (info) => {
        log.info('Update available:', info.version);

        const artifacts = checkUpdateArtifacts(info);
        artifactsTrusted = artifacts.ok;
        if (!artifacts.ok) {
            log.error('[update] atualização recusada:', artifacts.reason);
            enviar('update:error', {
                message: `Atualização recusada por falta de verificação de integridade (${artifacts.reason}).`
            });
            return;
        }

        const config = getConfig();

        // Skip if user marked this version to skip
        if (config.skippedVersion === info.version) {
            log.info('Skipping version:', info.version);
            return;
        }

        versaoAnunciada = info.version;
        enviar('update:available', info);

        // Auto-download if configured
        if (config.autoInstall) {
            // No mac não assinado nem o "instalar automaticamente" baixa: a
            // instalação não aconteceria, e o download rodaria toda vez.
            if (!instalaSozinho) {
                log.info('[update] auto-download ignorado: no macOS sem assinatura a instalação não se aplica');
                return;
            }
            log.info('Auto-downloading update...');
            autoUpdater.downloadUpdate().catch((error: unknown) => {
                log.error('[update] auto-download falhou:', error);
            });
        }
    });

    autoUpdater.on('update-not-available', () => {
        log.info('No updates available');
        enviar('update:not-available');
        updateLastCheck();
    });

    autoUpdater.on('download-progress', (progress) => {
        log.info(`Download progress: ${progress.percent}%`);
        enviar('update:download-progress', progress);
    });

    autoUpdater.on('update-downloaded', (info) => {
        log.info('Update downloaded:', info.version);
        downloadedThisSession = true;
        enviar('update:downloaded', info);

        const config = getConfig();
        if (config.autoInstall) {
            // Give user 5 seconds before auto-installing
            setTimeout(() => {
                // Reiniciar corta vídeo, gravação e cast: se algum está em
                // andamento, a instalação fica para o próximo fechamento
                // (autoInstallOnAppQuit) e a tela é avisada.
                const decisao = updateInstallDecision({
                    hasMedia: hasMediaOpen(),
                    activeRecordings: activeRecordingCount(),
                    castActive: isCastSessionActive(),
                    // PiP, multi-view destacado, mpv, mini player e painel de
                    // Canais não passam por media:state (ou passam tarde): o
                    // main pergunta direto a quem sabe.
                    externalPlayback: hasDetachedPlaybackWindow() || isMpvRunning()
                        || algumaJanelaComSom(BrowserWindow.getAllWindows())
                });
                if (decisao === 'defer') {
                    log.info('[update] instalação automática adiada: reprodução, gravação ou cast em andamento');
                    enviar('update:install-deferred', info);
                    return;
                }
                log.info('Auto-installing update...');
                // isSilent=true: never show the NSIS wizard — the in-app
                // update UI is the only thing the user sees.
                autoUpdater.quitAndInstall(true, true);
            }, 5000);
        }
    });

    autoUpdater.on('error', (error) => {
        log.error('Auto-updater error:', error);
        enviar('update:error', {
            message: error.message,
            stack: error.stack
        });
    });

    // IPC Handlers
    ipcMain.handle('update:check-now', async () => {
        try {
            if (!feedVerdict.ok) {
                return {
                    updateAvailable: false,
                    currentVersion: autoUpdater.currentVersion.version,
                    error: `Feed de atualização não confiável: ${feedVerdict.reason}`
                };
            }
            const result = await autoUpdater.checkForUpdates();
            updateLastCheck();

            if (result) {
                return {
                    updateAvailable: result.updateInfo.version !== autoUpdater.currentVersion.version,
                    currentVersion: autoUpdater.currentVersion.version,
                    latestVersion: result.updateInfo.version,
                    updateInfo: result.updateInfo
                };
            }

            return {
                updateAvailable: false,
                currentVersion: autoUpdater.currentVersion.version
            };
        } catch (error: unknown) {
            log.error('Error checking for updates:', error);
            return {
                updateAvailable: false,
                currentVersion: autoUpdater.currentVersion.version,
                error: getErrorMessage(error)
            };
        }
    });

    /**
     * A tela pergunta uma vez, ao abrir, se o download em app faz sentido
     * aqui. É o que troca o botão "Baixar agora" por "Baixar no site" ANTES
     * do clique — em vez de deixar a pessoa clicar e não acontecer nada.
     */
    ipcMain.handle('update:auto-install-supported', () => ({
        supported: instalaSozinho,
        releaseUrl: urlDaRelease(EXPECTED_FEED, versaoAnunciada)
    }));

    ipcMain.handle('update:download', async () => {
        try {
            if (!feedVerdict.ok) return { success: false, error: feedVerdict.reason };
            // O guarda vale mesmo se a tela não tiver perguntado: uma versão
            // antiga do renderer não consegue disparar um download inútil.
            if (!instalaSozinho) {
                const url = urlDaRelease(EXPECTED_FEED, versaoAnunciada);
                log.info('[update] download manual no macOS:', url);
                void shell.openExternal(url);
                return { success: true, manual: true, url };
            }
            if (!artifactsTrusted) {
                return { success: false, error: 'Nenhuma atualização com sha512 publicado foi anunciada' };
            }
            await autoUpdater.downloadUpdate();
            return { success: true };
        } catch (error: unknown) {
            log.error('Error downloading update:', error);
            return { success: false, error: getErrorMessage(error) };
        }
    });

    ipcMain.handle('update:install', () => {
        try {
            // O instalador NSIS é perMachine + allowElevation e roda em silêncio:
            // é o único caminho de execução elevada do produto. Só liberamos
            // depois de um download que o próprio processo principal validou —
            // uma chamada avulsa deste canal não dispara instalador nenhum.
            if (!downloadedThisSession) {
                log.warn('[update] install recusado: nenhuma atualização verificada nesta sessão');
                return { success: false, error: 'Nenhuma atualização verificada foi baixada nesta sessão' };
            }
            // Quit and install immediately, silently (no NSIS wizard)
            autoUpdater.quitAndInstall(true, true);
            return { success: true };
        } catch (error: unknown) {
            log.error('Error installing update:', error);
            return { success: false, error: getErrorMessage(error) };
        }
    });

    ipcMain.handle('update:get-config', () => {
        return getConfig();
    });

    ipcMain.handle('update:set-config', (_, config: Partial<UpdateConfig>) => {
        saveConfig(filtrarConfigDeAtualizacao(config));
        return { success: true };
    });

    ipcMain.handle('update:skip-version', (_, version: string) => {
        saveConfig(filtrarConfigDeAtualizacao({ skippedVersion: version }));
        return { success: true };
    });

    // Check for updates on app ready if configured
    if (shouldCheckForUpdates()) {
        // Wait 5 seconds after app starts to check for updates
        setTimeout(() => {
            log.info('Checking for updates (scheduled)...');
            guardedCheck().catch(err => {
                log.error('Scheduled update check failed:', err);
            });
        }, 5000);
    }

    // Set up periodic checking (every hour)
    setInterval(() => {
        if (shouldCheckForUpdates()) {
            log.info('Checking for updates (periodic)...');
            guardedCheck().catch(err => {
                log.error('Periodic update check failed:', err);
            });
        }
    }, 60 * 60 * 1000); // Every hour

    log.info('Auto-updater initialized');
}
