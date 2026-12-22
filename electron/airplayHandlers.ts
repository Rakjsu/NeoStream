// AirPlay IPC Handlers for Electron Main Process
//
// Discovery: bonjour-service (mDNS browse of _airplay._tcp / _raop._tcp).
// Playback: the AirPlay video HTTP protocol is a tiny plain-HTTP API on
// port 7000 (POST /play with Content-Location, POST /stop), so we talk to
// it directly with node:http instead of pulling in the abandoned
// airplay-protocol package (whose dependency chain carried unfixable
// lodash/xmldom CVEs — and whose v2 API didn't even match the
// createBrowser/createDevice calls the previous code made).

import { ipcMain } from 'electron';
import http from 'http';
import { Bonjour, type Browser, type Service } from 'bonjour-service';

import log from './logger'
import { planAirplayCommand, parseScrub, type AirplayStatusRaw } from './airplayRemoteRouting';
import { isLoopbackUrl, createLanProxyUrlFor, revokeProxyTokensFor } from './dlnaHandlers'
import { getErrorMessage } from './errorMessage';

interface AirPlayDevice {
    id: string
    name?: string
    host: string
    port?: number
    model?: string
    features?: unknown
}

const AIRPLAY_DEFAULT_PORT = 7000;

/** Prazo do /stop de cortesia na sessao ANTERIOR: TV velha pode estar desligada. */
const AIRPLAY_PREVIOUS_STOP_TIMEOUT_MS = 1500;

/**
 * A URL vai CRUA dentro do corpo `text/parameters` (uma linha por campo): um
 * CR/LF nela injetaria campos do protocolo. So http/https, sem caracteres de
 * controle (espaco no caminho segue valido). Confere a string original (new URL() engole quebras).
 */
export function isSafeAirplayUrl(url: unknown): url is string {
    if (typeof url !== 'string' || url.length === 0 || url.length > 4096) return false;
    for (let i = 0; i < url.length; i++) {
        const code = url.charCodeAt(i);
        if (code < 0x20 || code === 0x7f) return false;
    }
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

let bonjour: Bonjour | null = null;
let airplayBrowser: Browser | null = null;
const discoveredDevices: Map<string, AirPlayDevice> = new Map();

function serviceToDevice(service: Service): AirPlayDevice | null {
    const host = service.addresses?.find(addr => addr.includes('.')) // prefer IPv4
        || service.addresses?.[0]
        || service.host;
    if (!host) return null;

    const txt = (service.txt || {}) as Record<string, string>;
    return {
        id: service.fqdn || `${host}:${service.port}`,
        name: service.name,
        host,
        port: service.port || AIRPLAY_DEFAULT_PORT,
        model: txt.model || txt.am || 'Unknown',
        features: txt.features
    };
}

// Minimal AirPlay video client: plain HTTP POST against the device.
function airplayRequest(
    device: AirPlayDevice,
    path: string,
    body?: string,
    contentType = 'text/parameters',
    timeoutMs = 10000
): Promise<void> {
    return new Promise((resolve, reject) => {
        const request = http.request({
            host: device.host,
            port: device.port || AIRPLAY_DEFAULT_PORT,
            method: 'POST',
            path,
            timeout: timeoutMs,
            headers: {
                'User-Agent': 'MediaControl/1.0',
                'Content-Type': contentType,
                'Content-Length': Buffer.byteLength(body || '')
            }
        }, (response) => {
            // Drain so the socket can close cleanly.
            response.resume();
            if (response.statusCode && response.statusCode < 300) {
                resolve();
            } else {
                reject(new Error(`AirPlay device responded ${response.statusCode} for ${path}`));
            }
        });

        request.on('error', reject);
        request.on('timeout', () => {
            request.destroy();
            reject(new Error('AirPlay request timeout'));
        });
        request.end(body || '');
    });
}

export function setupAirPlayHandlers() {
    try {
        bonjour = new Bonjour();
        airplayBrowser = bonjour.find({ type: 'airplay', protocol: 'tcp' });

        airplayBrowser.on('up', (service: Service) => {
            const device = serviceToDevice(service);
            if (device) {
                log.info('[AirPlay] Device found:', device.name, device.host);
                discoveredDevices.set(device.id, device);
            }
        });

        airplayBrowser.on('down', (service: Service) => {
            const device = serviceToDevice(service);
            if (device) {
                log.info('[AirPlay] Device offline:', device.name);
                discoveredDevices.delete(device.id);
            }
        });

        log.info('[AirPlay] mDNS discovery started (bonjour-service)');
    } catch (error) {
        log.error('[AirPlay] Failed to start mDNS discovery:', error);
    }

    // Discover AirPlay devices
    ipcMain.handle('airplay:discover', async () => {
        try {
            log.info('[AirPlay] Discovery requested');

            if (!airplayBrowser) {
                log.warn('[AirPlay] AirPlay not available');
                return { success: true, devices: [] };
            }

            // Nudge mDNS and give responses a moment to arrive.
            airplayBrowser.update();
            await new Promise(resolve => setTimeout(resolve, 2000));

            const devices = Array.from(discoveredDevices.values()).map((device) => ({
                id: device.id,
                name: device.name || 'AirPlay Device',
                host: device.host,
                port: device.port || AIRPLAY_DEFAULT_PORT,
                model: device.model || 'Unknown',
                features: device.features
            }));

            log.info(`[AirPlay] Found ${devices.length} devices`);

            return { success: true, devices };
        } catch (error: unknown) {
            log.error('[AirPlay] Discovery error:', error);
            return { success: false, error: getErrorMessage(error), devices: [] };
        }
    });

    // Cast media to AirPlay device
    ipcMain.handle('airplay:cast', async (_, { deviceId, url, title }) => {
        try {
            log.info('[AirPlay] Cast requested:', { deviceId, title });

            const device = discoveredDevices.get(deviceId);
            if (!device) {
                throw new Error('Device not found');
            }

            // Pedido invalido volta aqui, sem derrubar o que ja estava tocando.
            if (!isSafeAirplayUrl(url)) {
                throw new Error('URL inválida');
            }

            // Cast novo = sessao anterior encerrada ANTES dos tokens do novo
            // (a revogacao e por host: com a mesma TV, depois apagaria os links
            // que vem logo abaixo). Stop curto e tolerante; com a MESMA TV o
            // /play seguinte ja troca o que toca.
            const anterior = airplaySession;
            if (anterior) {
                if (anterior.device.id !== device.id) {
                    try {
                        await airplayRequest(anterior.device, '/stop', undefined, undefined, AIRPLAY_PREVIOUS_STOP_TIMEOUT_MS);
                    } catch (error: unknown) {
                        log.warn('[AirPlay] Stop da sessão anterior falhou (TV desligada?):', getErrorMessage(error));
                    }
                }
                revokeProxyTokensFor(anterior.device.host);
                endAirplaySession('substituída por outro cast');
            }

            // Loopback sources (rescue transcode) ride the DLNA LAN proxy.
            if (isLoopbackUrl(url)) {
                url = await createLanProxyUrlFor(url, device.host);
            }

            await airplayRequest(
                device,
                '/play',
                `Content-Location: ${url}\nStart-Position: 0\n`
            );
            log.info('[AirPlay] Playing on device');
            // Track the session so the phone remote can drive this device.
            airplaySession = { device, title: String(title ?? ''), playing: true };
            airplayFirstSilenceAt = 0;

            return { success: true };
        } catch (error: unknown) {
            log.error('[AirPlay] Cast error:', error);
            return { success: false, error: getErrorMessage(error) };
        }
    });

    // Stop AirPlay casting
    ipcMain.handle('airplay:stop', async (_, { deviceId }) => {
        try {
            log.info('[AirPlay] Stop requested:', deviceId);

            // Fallback to the tracked session device: a cast can outlive the
            // mDNS record (TV briefly offline in discovery but still playing).
            const device = discoveredDevices.get(deviceId)
                ?? (airplaySession && airplaySession.device.id === deviceId ? airplaySession.device : undefined);
            if (!device) {
                throw new Error('Device not found');
            }

            try {
                await airplayRequest(device, '/stop');
            } finally {
                // Os links do proxy da LAN que este aparelho recebeu morrem
                // mesmo com o /stop falhando (Apple TV desligada): a interface
                // fecha o controle de qualquer jeito, igual ao dlna:stop (D201).
                revokeProxyTokensFor(device.host);
            }
            log.info('[AirPlay] Stopped successfully');
            if (airplaySession?.device.id === deviceId) endAirplaySession('parado pelo app');

            return { success: true };
        } catch (error: unknown) {
            log.error('[AirPlay] Stop error:', error);
            return { success: false, error: getErrorMessage(error) };
        }
    });

    // ===== Desktop transport for the tracked session (global mini-remote) ====
    // The phone remote already drives AirPlay via airplayRemoteControl; these
    // three handlers give the renderer's own CastControls the same reach.

    ipcMain.handle('airplay:status', async () => {
        const session = airplaySession;
        if (!session) return { success: true, active: false };
        const snapshot = await getAirplayStatusSnapshot();
        // O snapshot pode ter DERRUBADO a sessão (o filme acabou na TV, ou a
        // Apple TV ficou muda tempo demais). Sem esta reconferida o handler
        // responderia active:true pra sempre e a barrinha do mini-remoto
        // ficaria presa na tela até reiniciar o app.
        if (!airplaySession) return { success: true, active: false };
        return {
            success: true,
            active: true,
            // Scrub can transiently fail mid-seek — fall back to the tracked
            // transport state instead of dropping the session.
            playing: snapshot?.playing ?? session.playing,
            position: snapshot?.position ?? 0,
            duration: snapshot?.duration ?? 0,
            title: session.title,
            deviceId: session.device.id,
            deviceName: session.device.name || 'AirPlay',
        };
    });

    // Explicit target state (not a toggle) so a stale renderer poll can't
    // invert the command.
    ipcMain.handle('airplay:set-playing', async (_, { playing }) => {
        const session = airplaySession;
        if (!session) return { success: false, error: 'No active cast session' };
        try {
            await airplayRequest(session.device, `/rate?value=${playing ? '1.000000' : '0.000000'}`);
            session.playing = !!playing;
            return { success: true };
        } catch (error: unknown) {
            return { success: false, error: getErrorMessage(error) };
        }
    });

    // Absolute seek — the mini-remote slider sends seconds from zero, unlike
    // the phone remote's relative jumps.
    ipcMain.handle('airplay:seek', async (_, { seconds }) => {
        const session = airplaySession;
        if (!session) return { success: false, error: 'No active cast session' };
        const target = Math.max(0, Number(seconds) || 0);
        try {
            await airplayRequest(session.device, `/scrub?position=${target.toFixed(3)}`);
            return { success: true };
        } catch (error: unknown) {
            return { success: false, error: getErrorMessage(error) };
        }
    });

    log.info('[AirPlay] IPC Handlers initialized');
}

// ===== Phone-remote transport for the active AirPlay session =================
// Third routing layer after Chromecast and DLNA. The protocol has no volume
// control (RAOP-only), so those actions fall through untouched.

let airplaySession: { device: AirPlayDevice; title: string; playing: boolean } | null = null;

// Quanto tempo o GET /scrub pode ficar mudo antes de darmos a sessão por
// encerrada. Falha isolada é rotina (seek, Wi-Fi, TV ocupada); ~12 s de
// silêncio é a Apple TV de volta na tela inicial. Medido em RELÓGIO e não em
// número de polls porque o mini-remoto do desktop e o controle do celular
// consultam o MESMO snapshot — contar chamadas cortaria a tolerância pela
// metade quando os dois estão abertos.
const AIRPLAY_SILENCE_TO_END_MS = 12000;
// A Apple TV encerra um tiquinho antes do fim exato (e o /scrub arredonda),
// então o último segundo já conta como "acabou".
const AIRPLAY_END_EPSILON_S = 1;

/** Instante da primeira falha da rajada atual de /scrub (0 = sem rajada). */
let airplayFirstSilenceAt = 0;

/**
 * O /scrub disse que o filme chegou ao fim? PURA — duration 0 é conteúdo ao
 * vivo/ainda carregando e nunca termina por aqui.
 */
function airplayPlaybackEnded(scrub: { duration: number; position: number }): boolean {
    return scrub.duration > 0 && scrub.position >= scrub.duration - AIRPLAY_END_EPSILON_S;
}

/** Zera a sessão rastreada (e o relógio do silêncio) registrando o motivo. */
function endAirplaySession(motivo: string): void {
    if (!airplaySession) return;
    log.info('[AirPlay] sessão encerrada:', motivo);
    airplaySession = null;
    airplayFirstSilenceAt = 0;
}

/** Fim do app: para a busca mDNS e derruba o socket do bonjour. Idempotente. */
export function teardownAirplay(): void {
    try { airplayBrowser?.stop() } catch { /* ja parado */ }
    try { bonjour?.destroy() } catch { /* ja destruido */ }
    airplayBrowser = null
    bonjour = null
    discoveredDevices.clear()
}

export function isAirplaySessionActive(): boolean {
    return airplaySession !== null;
}

/**
 * Snapshot for the phone remote's state broadcast — position/duration come
 * from GET /scrub; null when no session or the device stopped answering.
 */
export async function getAirplayStatusSnapshot(): Promise<AirplayStatusRaw | null> {
    const session = airplaySession;
    if (!session) return null;

    let scrub: { duration: number; position: number };
    try {
        scrub = parseScrub(await airplayGet(session.device, '/scrub'));
    } catch {
        // Ninguém mais atende no aparelho. Tolera a rajada curta (seek em
        // andamento) e desiste depois de AIRPLAY_SILENCE_TO_END_MS.
        if (airplaySession === session) {
            const agora = Date.now();
            if (airplayFirstSilenceAt === 0) airplayFirstSilenceAt = agora;
            else if (agora - airplayFirstSilenceAt >= AIRPLAY_SILENCE_TO_END_MS) {
                endAirplaySession('a TV parou de responder o /scrub');
            }
        }
        return null;
    }

    if (airplaySession !== session) return null;
    // A TV voltou a falar: a rajada de silêncio acabou sem matar a sessão.
    airplayFirstSilenceAt = 0;

    if (airplayPlaybackEnded(scrub)) {
        // O filme acabou NA TV (ou alguém parou pelo controle dela): daqui em
        // diante não há sessão nenhuma pra controlar.
        endAirplaySession('o filme chegou ao fim na TV');
        return null;
    }

    return {
        position: scrub.position,
        duration: scrub.duration,
        playing: session.playing,
        title: session.title,
        deviceName: session.device.name || '',
    };
}

/** GET on the AirPlay control port, returning the response body. */
function airplayGet(device: AirPlayDevice, path: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const request = http.request({
            host: device.host,
            port: device.port || AIRPLAY_DEFAULT_PORT,
            method: 'GET',
            path,
            timeout: 10000,
            headers: { 'User-Agent': 'MediaControl/1.0' },
        }, (response) => {
            let body = '';
            response.on('data', (chunk) => { body += chunk; });
            response.on('end', () => {
                if (response.statusCode && response.statusCode < 300) resolve(body);
                else reject(new Error(`AirPlay device responded ${response.statusCode} for ${path}`));
            });
        });
        request.on('error', reject);
        request.on('timeout', () => { request.destroy(); reject(new Error('AirPlay request timeout')); });
        request.end();
    });
}

/**
 * Route a phone-remote transport command to the active AirPlay session.
 * Returns true when consumed (HTTP runs in the background); false falls
 * through to the renderer.
 */
export function airplayRemoteControl(action: string, value?: number): boolean {
    const session = airplaySession;
    if (!session) return false;
    const plan = planAirplayCommand(action, value, session.playing);
    if (!plan) return false;

    const run = async () => {
        switch (plan.kind) {
            case 'rate':
                await airplayRequest(session.device, `/rate?value=${plan.value.toFixed(6)}`);
                session.playing = plan.value === 1;
                return;
            case 'seekRelative': {
                const scrub = parseScrub(await airplayGet(session.device, '/scrub'));
                const target = Math.max(0, scrub.position + plan.seconds);
                await airplayRequest(session.device, `/scrub?position=${target.toFixed(3)}`);
                return;
            }
            case 'stop':
                try {
                    await airplayRequest(session.device, '/stop');
                } finally {
                    // Mesmo encerramento local do airplay:stop (D201).
                    revokeProxyTokensFor(session.device.host);
                }
                endAirplaySession('parado pelo controle do celular');
                return;
            case 'noop':
                return;
        }
    };
    void run().catch((error: unknown) => log.warn('[AirPlay] comando do controle web falhou:', getErrorMessage(error)));
    return true;
}
