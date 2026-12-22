/**
 * PiP (Picture-in-Picture) Window Handlers
 * Manages IPC communication for the independent PiP window
 */

import { BrowserWindow, ipcMain, screen, globalShortcut } from 'electron';
import type { IpcMainEvent } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import Store from 'electron-store';

import log from './logger'
import { boundsVisiveis } from './boundsDaJanela'
// ES module equivalent of __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let pipWindow: BrowserWindow | null = null;
// 🖥️ Multi-view destacável (janela própria). Fica no módulo, e não dentro de
// setupPipHandlers, para `hasDetachedPlaybackWindow` enxergar a mesma janela.
let multiViewWindow: BrowserWindow | null = null;

/**
 * Há uma janela de reprodução própria (PiP ou multi-view destacado) aberta?
 * Elas rodam em outro renderer que nunca manda `media:state`; quem decide se
 * dá para reiniciar o app (atualizador) precisa perguntar aqui.
 */
export function hasDetachedPlaybackWindow(): boolean {
    return (pipWindow !== null && !pipWindow.isDestroyed())
        || (multiViewWindow !== null && !multiViewWindow.isDestroyed());
}
let obterJanelaPrincipal: () => BrowserWindow | null = () => null;
let currentPipContent: PipContent | null = null;
let clickThroughMode = false;
let proximoCanalDeResposta = 0;

let atalhosRegistrados = false;

/**
 * F9 (click-through) e F10 (sempre no topo) são atalhos GLOBAIS: valem no
 * sistema inteiro, mesmo com o app em segundo plano. Por isso só ficam
 * registrados enquanto existe uma janela de PiP — antes eram registrados na
 * abertura do app e roubavam F9/F10 de outros programas o tempo todo.
 */
function registrarAtalhosDoPip() {
    if (atalhosRegistrados) return;
    const f9 = globalShortcut.register('F9', () => {
        if (pipWindow && !pipWindow.isDestroyed()) {
            clickThroughMode = !clickThroughMode;
            pipWindow.setIgnoreMouseEvents(clickThroughMode, { forward: true });
            pipWindow.webContents.send('pip:clickThroughChanged', clickThroughMode);
        }
    });
    // 📌 F10: alterna o "sempre no topo" do PiP — dá pra deixar o vídeo cair
    // atrás das janelas e trazê-lo de volta sem tocar no mouse. Religar traz
    // a janela pra frente.
    const f10 = globalShortcut.register('F10', () => {
        if (pipWindow && !pipWindow.isDestroyed()) {
            const next = !pipWindow.isAlwaysOnTop();
            pipWindow.setAlwaysOnTop(next, 'screen-saver');
            if (next) pipWindow.moveTop();
        }
    });
    // register devolve false quando outro app já tem a tecla.
    if (!f9) log.warn('[PiP] F9 já está em uso por outro app; click-through só pelo botão');
    if (!f10) log.warn('[PiP] F10 já está em uso por outro app; "sempre no topo" só pelo botão');
    atalhosRegistrados = true;
}

/** Solta F9/F10 e zera o click-through (ele não sobrevive à janela). */
export function liberarAtalhosDoPip() {
    clickThroughMode = false;
    if (!atalhosRegistrados) return;
    atalhosRegistrados = false;
    globalShortcut.unregister('F9');
    globalShortcut.unregister('F10');
}

interface PipContent {
    src: string;
    title: string;
    poster?: string;
    contentId?: string;
    contentType?: 'movie' | 'series' | 'live';
    currentTime?: number;
    seasonNumber?: number;
    episodeNumber?: number;
}

// Multi-monitor: which display hosts the PiP window (absent = primary).
const pipStore = new Store<{ pipDisplayId?: number }>({ name: 'pip-config' });

function pickPipDisplay() {
    const preferredId = pipStore.get('pipDisplayId');
    if (typeof preferredId === 'number') {
        const match = screen.getAllDisplays().find(d => d.id === preferredId);
        if (match) return match;
    }
    return screen.getPrimaryDisplay();
}

/**
 * A janela principal chega por getter: no macOS fechar a janela a destrói e o
 * app segue vivo (activate cria outra). Aceita a janela direta por compatibilidade.
 */
export function setupPipHandlers(janelaOuGetter: BrowserWindow | (() => BrowserWindow | null)) {
    obterJanelaPrincipal = typeof janelaOuGetter === 'function' ? janelaOuGetter : () => janelaOuGetter;
    /** Janela principal viva, ou null (fechada/destruída). */
    const janelaPrincipalViva = (): BrowserWindow | null => {
        const win = obterJanelaPrincipal();
        return win && !win.isDestroyed() ? win : null;
    };

    // Multi-monitor: list displays + persist which one hosts the PiP window.
    ipcMain.handle('pip:get-display-config', () => ({
        success: true,
        displays: screen.getAllDisplays().map((d, index) => ({
            id: d.id,
            label: d.label || `Monitor ${index + 1}`,
            width: d.size.width,
            height: d.size.height,
            primary: d.id === screen.getPrimaryDisplay().id,
        })),
        selectedId: typeof pipStore.get('pipDisplayId') === 'number' ? pipStore.get('pipDisplayId') : null,
    }));

    ipcMain.handle('pip:set-display', (_event, data: { displayId: number | null }) => {
        if (typeof data?.displayId === 'number') pipStore.set('pipDisplayId', data.displayId);
        else pipStore.delete('pipDisplayId');
        // A live PiP window hops to the new display right away.
        if (pipWindow && !pipWindow.isDestroyed()) {
            const area = pickPipDisplay().workArea;
            pipWindow.setPosition(area.x + area.width - 420, area.y + area.height - 280);
        }
        return { success: true };
    });

    // Open PiP window
    // 🖥️ Item 17: multi-view destacável em janela própria (mosaico independente).
    ipcMain.handle('multiview:open', (_event, raw: unknown) => {
        const { initialChannelId, parentalLiberado } = (raw ?? {}) as { initialChannelId?: string | number; parentalLiberado?: unknown };
        if (multiViewWindow && !multiViewWindow.isDestroyed()) {
            multiViewWindow.focus();
            return { success: true };
        }
        const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL'];
        multiViewWindow = new BrowserWindow({
            width: 1280,
            height: 720,
            minWidth: 640,
            minHeight: 360,
            backgroundColor: '#0f0f1e',
            webPreferences: {
                preload: path.join(__dirname, 'preload.mjs'),
                nodeIntegration: false,
                contextIsolation: true,
                // 🔒 Same-origin ligada, como a principal (main.ts): esta
                // janela carrega o MESMO index.html e o MESMO preload, e nada
                // que roda aqui (hls.js, TMDB) deixa de rodar lá com ela
                // ligada. `false` só desligava a política e ligava
                // allowRunningInsecureContent nesta janela (#D140).
                webSecurity: true,
            },
        });
        multiViewWindow.setMenuBarVisibility(false);
        // `liberado`: a sessão já destravada por PIN na janela principal (o
        // sessionStorage não é compartilhado entre janelas).
        const query = [
            initialChannelId !== undefined ? `initial=${encodeURIComponent(String(initialChannelId))}` : '',
            parentalLiberado === true ? 'liberado=1' : '',
        ].filter(Boolean).join('&');
        const hash = `/multiview${query ? `?${query}` : ''}`;
        if (VITE_DEV_SERVER_URL) {
            void multiViewWindow.loadURL(`${VITE_DEV_SERVER_URL}#${hash}`);
        } else {
            void multiViewWindow.loadFile(path.join(process.env.DIST || '', 'index.html'), { hash });
        }
        multiViewWindow.on('closed', () => { multiViewWindow = null; });
        return { success: true };
    });

    // Fecha o multi-view destacado: a troca para um perfil infantil (ou com
    // parental) não pode deixar essa janela tocando o conteúdo do perfil anterior.
    ipcMain.handle('multiview:close', () => {
        if (multiViewWindow && !multiViewWindow.isDestroyed()) multiViewWindow.close();
        multiViewWindow = null;
        return true;
    });

    ipcMain.handle('pip:open', async (_event, content: PipContent) => {
        // Store current content
        currentPipContent = content;

        // Close existing PiP window if any
        if (pipWindow && !pipWindow.isDestroyed()) {
            pipWindow.close();
        }

        const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL'];

        // 👻 A janela vai numa constante e SÓ DEPOIS na referência do
        // módulo: tudo que é registrado abaixo ('moved', 'closed') precisa
        // falar DESTA janela, e não de "a janela atual do PiP" — que, quando
        // o evento chega, já pode ser outra.
        const janela = new BrowserWindow({
            width: 400,
            height: 250,
            minWidth: 320,
            minHeight: 200,
            maxWidth: 800,
            maxHeight: 500,
            frame: false, // No native window frame
            transparent: true, // Allow transparent/rounded corners
            alwaysOnTop: true, // Stay on top of other windows
            resizable: true,
            skipTaskbar: false, // Show in taskbar
            hasShadow: true,
            focusable: true, // Can receive focus independently
            movable: true, // Can be moved
            parent: undefined, // No parent - completely independent window
            modal: false, // Not a modal
            webPreferences: {
                preload: path.join(__dirname, 'preload.mjs'),
                nodeIntegration: false,
                contextIsolation: true,
                // 🔒 Mesmo motivo do multi-view acima (#D140).
                webSecurity: true,
            },
        });

        pipWindow = janela;
        // Janela nova nasce sem click-through, mesmo que a anterior tivesse.
        clickThroughMode = false;
        registrarAtalhosDoPip();

        // Position in bottom-right corner of the configured display (falls
        // back to the primary when the saved monitor is gone).
        const area = pickPipDisplay().workArea;
        janela.setPosition(area.x + area.width - 420, area.y + area.height - 280);

        // 📐 Reabre onde o usuário deixou: bounds salvos ao mover/redimensionar,
        // desde que o ponto ainda caia num monitor conectado.
        const savedBounds = pipStore.get('pipBounds') as { x: number; y: number; width: number; height: number } | undefined;
        const boundsVisible = savedBounds && boundsVisiveis(savedBounds, screen.getAllDisplays());
        if (savedBounds && boundsVisible) janela.setBounds(savedBounds);
        const persistBounds = () => {
            if (!janela.isDestroyed()) pipStore.set('pipBounds', janela.getBounds());
        };
        janela.on('moved', persistBounds);
        janela.on('resized', persistBounds);

        // Load PiP page with content data encoded in URL
        const encodedContent = encodeURIComponent(JSON.stringify(content));
        if (VITE_DEV_SERVER_URL) {
            janela.loadURL(`${VITE_DEV_SERVER_URL}#/pip?data=${encodedContent}`)
                .catch((error: unknown) => log.error('[pip] loadURL falhou:', error));
        } else {
            janela.loadFile(path.join(process.env.DIST || '', 'index.html'), {
                hash: `/pip?data=${encodedContent}`
            }).catch((error: unknown) => log.error('[pip] loadFile falhou:', error));
        }

        // Forward state updates from PiP to main window
        janela.webContents.on('did-finish-load', () => {
            log.info('PiP window loaded');
        });

        janela.on('closed', () => {
            // 'closed' chega DEPOIS do close() — tempo de sobra pra este mesmo
            // handler ter aberto a janela seguinte (destacar uma segunda
            // célula do multi-view, mandar outro conteúdo pro PiP). Se quem
            // morreu não é mais a janela atual, zerar a referência apagaria o
            // ponteiro pra janela NOVA: ela continuaria na tela, sem moldura,
            // sempre no topo, e 'pip:close' (o ✕ dela), 'pip:expand' e o F9
            // virariam no-ops — um fantasma que só o gerenciador de tarefas
            // fecha. E avisar 'pip:closed' faria o app se achar sem PiP
            // enquanto um toca na cara do usuário.
            if (pipWindow && pipWindow !== janela) return;

            pipWindow = null;
            liberarAtalhosDoPip();
            // Notify main window that PiP was closed
            janelaPrincipalViva()?.webContents.send('pip:closed');
        });

        return true;
    });

    // Close PiP window
    ipcMain.handle('pip:close', async () => {
        if (pipWindow && !pipWindow.isDestroyed()) {
            pipWindow.close();
            pipWindow = null;
        }
        currentPipContent = null;
        return true;
    });

    // Close PiP and return its current state (for resuming in main player)
    ipcMain.handle('pip:close-and-get', async () => {
        let state = { isOpen: false, content: null as PipContent | null };
        if (pipWindow && !pipWindow.isDestroyed() && currentPipContent) {
            state = {
                isOpen: true,
                content: { ...currentPipContent }
            };
            pipWindow.close();
            pipWindow = null;
        }
        currentPipContent = null;
        return state;
    });

    // Forward control commands from main window to PiP
    ipcMain.on('pip:control', (_event, action: string, value?: number) => {
        if (pipWindow && !pipWindow.isDestroyed()) {
            pipWindow.webContents.send('pip:control', action, value);
        }
    });

    // Forward state updates from PiP to main window and keep currentTime synced
    ipcMain.on('pip:state', (_event, state: { playing: boolean; currentTime: number; duration: number }) => {
        // Update currentPipContent with latest time
        if (currentPipContent && state.currentTime) {
            currentPipContent.currentTime = state.currentTime;
        }
        janelaPrincipalViva()?.webContents.send('pip:state', state);
    });

    // Expand PiP to full player in main window
    ipcMain.handle('pip:expand', async (_event, content: PipContent) => {
        const principal = janelaPrincipalViva();
        if (principal) {
            // Bring main window to front
            principal.show();
            principal.focus();
            // Send expand event to main window
            principal.webContents.send('pip:expand', content);
        }
        // Close PiP window
        if (pipWindow && !pipWindow.isDestroyed()) {
            pipWindow.close();
            pipWindow = null;
        }
        return true;
    });

    // Get next episode info for auto-advance in PiP
    ipcMain.handle('pip:getNextEpisode', async (_event, data: { seriesId: string; currentSeason: number; currentEpisode: number }) => {
        log.info('[PiP Main] getNextEpisode request:', data);
        // Forward request to main window and wait for response
        const janelaPrincipal = janelaPrincipalViva();
        if (janelaPrincipal) {
            return new Promise((resolve) => {
                // Contador, não relógio: dois pedidos no mesmo milissegundo
                // não podem dividir o canal de resposta.
                const responseChannel = `pip:nextEpisodeResponse:${++proximoCanalDeResposta}`;
                log.info('[PiP Main] Waiting for response on:', responseChannel);

                const espera: { timer?: ReturnType<typeof setTimeout> } = {};

                const handler = (event: IpcMainEvent, response: unknown) => {
                    // Só a janela principal responde este canal.
                    if (event.sender !== janelaPrincipal.webContents) return;
                    log.info('[PiP Main] Received response:', response);
                    clearTimeout(espera.timer);
                    ipcMain.removeListener(responseChannel, handler);
                    resolve(response);
                };

                ipcMain.on(responseChannel, handler);

                // Timeout after 10 seconds
                espera.timer = setTimeout(() => {
                    log.info('[PiP Main] Timeout waiting for response');
                    ipcMain.removeListener(responseChannel, handler);
                    resolve(null);
                }, 10000);

                // Request next episode from main window
                janelaPrincipal.webContents.send('pip:requestNextEpisode', {
                    ...data,
                    responseChannel
                });
            });
        }
        return null;
    });

    // Toggle click-through mode (mouse passes through PiP window)
    ipcMain.handle('pip:clickThrough', async (_event, enabled: boolean) => {
        clickThroughMode = enabled;
        if (pipWindow && !pipWindow.isDestroyed()) {
            pipWindow.setIgnoreMouseEvents(enabled, { forward: true });
            // Notify PiP window of state change
            pipWindow.webContents.send('pip:clickThroughChanged', enabled);
        }
        return clickThroughMode;
    });
}
