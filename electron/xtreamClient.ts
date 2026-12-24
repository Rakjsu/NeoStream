import axios from 'axios'
import { fetchWithRetry } from './fetchRetry'
import { getInvalidCertificateGuidance, resolveProviderHttpsAgent, isTlsCertificateError } from './certificatePolicy'
import { buildTimeshiftM3u8Url, buildTimeshiftPhpUrl } from './timeshiftProtocol'
import { chaveDaLista, enderecoEmUso, erroDeConexao, trocarParaReservaSePossivel } from './enderecoEmUso'

import log from './logger'
export interface XtreamAccount {
    username: string
    password: string
    url: string
}

export interface XtreamResponse {
    user_info: Record<string, unknown>
    server_info: Record<string, unknown>
}

interface NetworkError extends Error {
    code?: string
    request?: unknown
    response?: unknown
}

const isNetworkError = (error: unknown): error is NetworkError =>
    error instanceof Error

const semBarraFinal = (url: string) => (url.endsWith('/') ? url.slice(0, -1) : url)

/**
 * O endereço responde e aceita este usuário/senha? Usado para confirmar a
 * reserva antes de trocar para ela (e para testar o principal na volta).
 * Não passa por reserva nenhuma, então não pode entrar em laço.
 */
export async function enderecoResponde(endereco: string, username: string, password: string): Promise<boolean> {
    try {
        const base = semBarraFinal(endereco)
        const url = new URL(`${base}/player_api.php`)
        url.searchParams.append('username', username)
        url.searchParams.append('password', password)
        const fullUrl = url.toString()
        const response = await axios.get(fullUrl, {
            timeout: 8000,
            validateStatus: () => true,
            httpsAgent: await resolveProviderHttpsAgent(fullUrl, base)
        })
        const info = response.data?.user_info
        return response.status === 200 && !!info && info.auth !== 0
    } catch {
        return false
    }
}

export interface ContaXtream {
    url: string
    username: string
    password: string
    reserveUrl?: string
}

/** Endereço em uso de uma conta (principal, ou a reserva quando o app já trocou). */
export function enderecoEmUsoDaConta(conta: ContaXtream): string {
    const principal = semBarraFinal(conta.url)
    if (!conta.reserveUrl) return principal
    const reserva = semBarraFinal(conta.reserveUrl)
    return enderecoEmUso(
        chaveDaLista(principal, conta.username),
        principal,
        reserva,
        (e) => enderecoResponde(e, conta.username, conta.password)
    )
}

export class XtreamClient {
    /** Endereço PRINCIPAL (identidade da lista). */
    private baseUrl: string
    private reserveBase?: string
    private username: string
    private password: string

    constructor(url: string, username: string, password: string, reserveUrl?: string) {
        this.baseUrl = semBarraFinal(url)
        this.reserveBase = reserveUrl ? semBarraFinal(reserveUrl) : undefined
        this.username = username
        this.password = password
    }

    /** Endereço para falar com o provedor agora (sem reserva: sempre o principal). */
    private get base(): string {
        return this.reserveBase
            ? enderecoEmUsoDaConta({ url: this.baseUrl, username: this.username, password: this.password, reserveUrl: this.reserveBase })
            : this.baseUrl
    }

    /** Endereço em uso para quem monta outras URLs do provedor (info da série, sonda de catch-up). */
    getBaseEmUso(): string {
        return this.base
    }

    /**
     * Roda `fazer` no endereço em uso. Se o principal falhar por CONEXÃO e há
     * reserva que responde e autentica, repete uma vez pela reserva. Sem reserva
     * cadastrada é só `fazer(principal)`: nada muda.
     */
    private async comReserva<T>(fazer: (base: string) => Promise<T>): Promise<T> {
        const reserva = this.reserveBase
        if (!reserva) return fazer(this.baseUrl)
        const base = this.base
        try {
            return await fazer(base)
        } catch (error) {
            if (base !== this.baseUrl || !erroDeConexao(error)) throw error
            const trocou = await trocarParaReservaSePossivel(
                chaveDaLista(this.baseUrl, this.username),
                this.baseUrl,
                reserva,
                (e) => enderecoResponde(e, this.username, this.password)
            )
            // Reserva fora do ar (ou já tentada nesta janela): erro do principal.
            if (!trocou) throw error
            return fazer(reserva)
        }
    }

    private makeRequest(action: string, params: Record<string, string> = {}): Promise<unknown> {
        return this.comReserva(base => this.requisitar(base, action, params))
    }

    private async requisitar(baseUrl: string, action: string, params: Record<string, string>): Promise<unknown> {
        const url = new URL(`${baseUrl}/player_api.php`)
        url.searchParams.append('username', this.username)
        url.searchParams.append('password', this.password)
        url.searchParams.append('action', action)

        for (const [key, value] of Object.entries(params)) {
            url.searchParams.append(key, value)
        }

        const requestUrl = url.toString()
        let response
        try {
            // One retry for transient failures (network blip / 5xx) so a
            // momentary provider hiccup doesn't blank the catalog.
            response = await fetchWithRetry(async () => axios.get(requestUrl, {
                timeout: 15000,
                validateStatus: () => true,  // Don't throw on any status
                httpsAgent: await resolveProviderHttpsAgent(requestUrl, baseUrl)
            }))
        } catch (error: unknown) {
            if (isTlsCertificateError(error)) {
                throw new Error(getInvalidCertificateGuidance(), { cause: error })
            }

            throw error
        }

        if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`)
        }

        return response.data
    }

    authenticate(): Promise<XtreamResponse> {
        return this.comReserva(base => this.autenticarEm(base))
    }

    private async autenticarEm(baseUrl: string): Promise<XtreamResponse> {
        try {
            const url = new URL(`${baseUrl}/player_api.php`);
            url.searchParams.append('username', this.username);
            url.searchParams.append('password', this.password);

            const fullUrl = url.toString();
            log.info('[XtreamClient] Authenticating to:', fullUrl.replace(this.password, '***'));

            const response = await fetchWithRetry(async () => axios.get(fullUrl, {
                timeout: 15000,
                validateStatus: () => true,  // Don't throw on any status
                httpsAgent: await resolveProviderHttpsAgent(fullUrl, baseUrl)
            }));

            log.info('[XtreamClient] Response status:', response.status, response.statusText);
            // O player_api.php devolve user_info.username/password em texto puro:
            // logamos só os campos de diagnóstico, nunca o objeto inteiro. (A
            // redação do transporte também pegaria, mas o segredo que não é
            // escrito é o que não vaza.)
            const info = response.data?.user_info;
            log.info('[XtreamClient] Response user_info:',
                'auth=', info?.auth, 'status=', info?.status, 'exp_date=', info?.exp_date,
                'max_connections=', info?.max_connections);

            if (response.status !== 200) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            const data = response.data;

            if (data.user_info && data.user_info.auth === 0) {
                throw new Error('Usuário ou senha incorretos');
            }

            if (!data.user_info) {
                throw new Error('Resposta inválida do servidor - sem informações de usuário');
            }

            log.info('[XtreamClient] Authentication successful');
            return data;
        } catch (error: unknown) {
            log.error('[XtreamClient] Authentication error:', error);

            // Mensagens de erro mais específicas
            if (isNetworkError(error) && (error.code === 'ENOTFOUND' || error.message.includes('ENOTFOUND'))) {
                throw new Error(`Servidor não encontrado: ${baseUrl}\n\nVerifique se a URL está correta.`, { cause: error });
            }

            if (isNetworkError(error) && (error.code === 'ECONNREFUSED' || error.message.includes('ECONNREFUSED'))) {
                throw new Error(`Conexão recusada: ${baseUrl}\n\nO servidor pode estar offline.`, { cause: error });
            }

            if (isNetworkError(error) && (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED' || error.message.includes('timeout'))) {
                throw new Error(`Tempo esgotado ao conectar em: ${baseUrl}\n\nO servidor demorou muito para responder.`, { cause: error });
            }

            if (isTlsCertificateError(error)) {
                throw new Error(getInvalidCertificateGuidance(), { cause: error });
            }

            // Erro de rede genérico
            if (isNetworkError(error) && error.request && !error.response) {
                throw new Error(`Falha na conexão com: ${baseUrl}\n\nVerifique sua internet e se o servidor está acessível.`, { cause: error });
            }

            throw error;
        }
    }

    /** get_series_info (axios cru: um status de erro lança, como o handler fazia). */
    getSeriesInfo(seriesId: string): Promise<unknown> {
        return this.comReserva(async (base) => {
            const infoUrl = `${base}/player_api.php?username=${encodeURIComponent(this.username)}&password=${encodeURIComponent(this.password)}&action=get_series_info&series_id=${encodeURIComponent(seriesId)}`
            const response = await axios.get(infoUrl, {
                timeout: 15000,
                httpsAgent: await resolveProviderHttpsAgent(infoUrl, base)
            })
            return response.data
        })
    }

    async getLiveStreams() {
        return this.makeRequest('get_live_streams')
    }

    async getVODStreams() {
        return this.makeRequest('get_vod_streams')
    }

    async getSeries() {
        return this.makeRequest('get_series')
    }

    async getLiveCategories() {
        return this.makeRequest('get_live_categories')
    }

    async getVodCategories() {
        return this.makeRequest('get_vod_categories')
    }

    async getSeriesCategories() {
        return this.makeRequest('get_series_categories')
    }

    // Build VOD stream URL
    getVodStreamUrl(streamId: number, container: string = 'mp4'): string {
        return `${this.base}/movie/${this.username}/${this.password}/${streamId}.${container}`
    }

    // Build live stream URL
    getLiveStreamUrl(streamId: number): string {
        return `${this.base}/live/${this.username}/${this.password}/${streamId}.m3u8`
    }

    // Build series episode URL
    getSeriesStreamUrl(streamId: number, container: string = 'mp4'): string {
        return `${this.base}/series/${this.username}/${this.password}/${streamId}.${container}`
    }

    // Build catch-up/timeshift URL, path form (a):
    // {base}/timeshift/{user}/{pass}/{durationMin}/{start}/{id}.m3u8
    // `start` is "YYYY-MM-DD:HH-MM" in the provider's local time.
    getTimeshiftM3u8Url(streamId: number, start: string, durationMin: number): string {
        return buildTimeshiftM3u8Url(this.base, this.username, this.password, streamId, start, durationMin)
    }

    // Build catch-up/timeshift URL, query form (b):
    // {base}/streaming/timeshift.php?username=..&password=..&stream={id}&start={start}&duration={durationMin}
    getTimeshiftPhpUrl(streamId: number, start: string, durationMin: number): string {
        return buildTimeshiftPhpUrl(this.base, this.username, this.password, streamId, start, durationMin)
    }
}
