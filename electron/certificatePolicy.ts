import { app, dialog, session, BrowserWindow } from 'electron'
import https from 'https'
import tls from 'tls'
import store from './store'
import { getRegistrableDomain, isIpLiteral, isSameRegistrableDomain, normalizeHostname } from './publicSuffix'

import log from './logger'

/**
 * O modo compatível continua LIGADO por padrão: painel IPTV com certificado
 * próprio ou vencido é a regra, não a exceção, e desligar isso de uma vez
 * deixaria uma multidão de usuários legítimos sem catálogo. O que muda é o
 * que ele significa — antes "aceite qualquer certificado do provedor em
 * silêncio", agora "o app PODE perguntar". Sem um sim explícito do dono, para
 * aquele domínio, o TLS é validado normalmente.
 */
const DEFAULT_ALLOW_INVALID_PROVIDER_CERTIFICATES = true

/** Teto do cache de hosts do provedor: sem ele a lista cresce pra sempre. */
const MAX_APPROVED_HOSTS = 64
/** Handshake do probe: curto, porque ele entra no caminho da 1ª requisição. */
const PROBE_TIMEOUT_MS = 6000
/** Falha de rede não é veredicto — re-testa depois em vez de fixar o erro. */
const UNKNOWN_VERDICT_TTL_MS = 60_000

let certificateHandlerRegistered = false

type CertificateVerdict = 'valid' | 'invalid' | 'unknown'

/** Veredicto por host:porta, válido só para a sessão do app. */
const verdictCache = new Map<string, { verdict: CertificateVerdict; at: number }>()
/**
 * Uma recusa vale por uma JANELA CURTA, não pela sessão inteira.
 *
 * "Cancelar" é o botão padrão do diálogo — e o do Esc e o do Enter. Um clique
 * errado, ou um Enter dado no teclado por reflexo, deixava o provedor sem
 * catálogo até fechar o app: a única saída era desligar e religar o modo
 * compatível em Configurações → Rede, um caminho que ninguém adivinha (a
 * própria mensagem de erro mandava "reativar" um interruptor que já está
 * ligado).
 */
const DENIED_DOMAIN_TTL_MS = 10 * 60_000
/** Domínios recusados pelo dono — quando foi, pra não perguntar de novo agora. */
const deniedDomains = new Map<string, number>()
/** Uma pergunta por domínio de cada vez, mesmo com requisições em paralelo. */
const pendingPrompts = new Map<string, Promise<boolean>>()
/** Idem para o probe: uma tela de capas quebrada dispara dezenas de erros
 *  de certificado ao mesmo tempo e não se abre um handshake para cada um. */
const pendingProbes = new Map<string, Promise<CertificateVerdict>>()

export interface CertificateSettings {
    allowInvalidProviderCertificates: boolean
    approvedProviderHosts: string[]
    /** Domínios em que o dono aceitou EXPLICITAMENTE certificado inválido. */
    trustedInvalidCertDomains: string[]
}

/**
 * Espelho em memória do que a política lê do config.json.
 *
 * `store.get` do electron-store (conf) NÃO tem cache: cada chamada é um
 * `readFileSync` + `JSON.parse` do config.json INTEIRO, na thread do main. O
 * `onHeadersReceived` do fim do arquivo roda em TODA resposta do Chromium —
 * cada capa do catálogo, cada segmento HLS, cada fetch do renderer — e cada
 * uma custava de 2 a 5 dessas leituras só para decidir o CORS.
 *
 * O espelho cai a cada escrita no store: `onDidAnyChange` dispara em qualquer
 * set/delete/reset desta instância, venha ela daqui, do playlistManager
 * trocando o `auth` ou do mpv gravando o caminho dele — então nunca serve um
 * valor velho, e ninguém precisa lembrar de invalidar nada. Só uma escrita
 * FORA desta instância (outro processo, arquivo editado à mão) passaria
 * despercebida — hoje não existe nenhuma; se um dia existir, o store precisa
 * de `watch: true`. Store sem `onDidAnyChange` (os falsos dos testes) fica
 * sem espelho e lê sempre.
 */
let certificateSettingsMirror: CertificateSettings | null = null
let providerHostnameMirror: { hostname: string | null; reserveHostname: string | null } | null = null
/** Um ouvinte só, pela vida do processo: assinar de novo a cada leitura vazaria. */
let storeMirrorWired = false

function canMirrorStore(): boolean {
    if (!storeMirrorWired && typeof store.onDidAnyChange === 'function') {
        store.onDidAnyChange(() => {
            certificateSettingsMirror = null
            providerHostnameMirror = null
        })
        storeMirrorWired = true
    }
    return storeMirrorWired
}

/** Leitura interna: devolve o próprio espelho — quem chama aqui só consulta. */
function readCertificateSettings(): CertificateSettings {
    if (certificateSettingsMirror) return certificateSettingsMirror
    const mirror = canMirrorStore()
    const settings = store.get('settings') || {}
    const fresh: CertificateSettings = {
        allowInvalidProviderCertificates:
            settings.allowInvalidProviderCertificates ?? DEFAULT_ALLOW_INVALID_PROVIDER_CERTIFICATES,
        approvedProviderHosts: settings.approvedProviderHosts || [],
        trustedInvalidCertDomains: settings.trustedInvalidCertDomains || []
    }
    if (mirror) certificateSettingsMirror = fresh
    return fresh
}

/** Cópia: quem está fora do módulo não consegue mexer no espelho. */
export function getCertificateSettings(): CertificateSettings {
    const settings = readCertificateSettings()
    return {
        ...settings,
        approvedProviderHosts: [...settings.approvedProviderHosts],
        trustedInvalidCertDomains: [...settings.trustedInvalidCertDomains]
    }
}

export function setAllowInvalidProviderCertificates(value: boolean): CertificateSettings {
    const settings = store.get('settings') || {}
    store.set('settings', {
        ...settings,
        allowInvalidProviderCertificates: value,
        // Desligar o modo compatível revoga tudo o que ele já concedeu — é o
        // único caminho de revogação, então não pode deixar resíduo.
        ...(value ? {} : { trustedInvalidCertDomains: [], approvedProviderHosts: [] })
    })

    if (!value) {
        verdictCache.clear()
        deniedDomains.clear()
    }

    return getCertificateSettings()
}

/** Esquece as decisões de confiança sem mexer no interruptor principal. */
export function forgetTrustedCertificateDomains(): CertificateSettings {
    const settings = store.get('settings') || {}
    store.set('settings', { ...settings, trustedInvalidCertDomains: [], approvedProviderHosts: [] })
    verdictCache.clear()
    deniedDomains.clear()
    return getCertificateSettings()
}

function setApprovedProviderHosts(hosts: string[]) {
    const settings = store.get('settings') || {}
    store.set('settings', {
        ...settings,
        approvedProviderHosts: Array.from(new Set(hosts)).sort().slice(0, MAX_APPROVED_HOSTS)
    })
}

function trustDomain(domain: string) {
    const settings = store.get('settings') || {}
    const current = settings.trustedInvalidCertDomains || []
    if (current.includes(domain)) return
    store.set('settings', {
        ...settings,
        trustedInvalidCertDomains: Array.from(new Set([...current, domain])).sort()
    })
}

function getHostname(url: string): string | null {
    try {
        const hostname = normalizeHostname(new URL(url).hostname)
        return hostname || null
    } catch {
        return null
    }
}

function getProviderHostname(candidateProviderUrl?: string): string | null {
    if (candidateProviderUrl) {
        return getHostname(candidateProviderUrl)
    }

    return readProviderHostnames().hostname
}

/** Hosts da lista ativa (principal e reserva), com o mesmo espelho: lido do disco uma vez. */
function readProviderHostnames(): { hostname: string | null; reserveHostname: string | null } {
    if (providerHostnameMirror) return providerHostnameMirror
    const mirror = canMirrorStore()
    const auth = store.get('auth')
    const lido = {
        hostname: auth.url ? getHostname(auth.url) : null,
        reserveHostname: auth.url && auth.reserveUrl ? getHostname(auth.reserveUrl) : null
    }
    if (mirror) providerHostnameMirror = lido
    return lido
}

/**
 * A reserva da lista ATIVA é do provedor; a de outra lista não ganha confiança
 * aqui. Com `candidateProviderUrl` explícito, vale se ele for o principal ativo.
 */
function isActiveReserveHost(requestHostname: string, candidateProviderUrl?: string): boolean {
    const { hostname, reserveHostname } = readProviderHostnames()
    if (!reserveHostname || requestHostname !== reserveHostname) return false
    return !candidateProviderUrl || getHostname(candidateProviderUrl) === hostname
}

export function isProviderUrl(url: string, candidateProviderUrl?: string): boolean {
    const requestHostname = getHostname(url)
    const providerHostname = getProviderHostname(candidateProviderUrl)

    if (!requestHostname) return false
    if (isActiveReserveHost(requestHostname, candidateProviderUrl)) return true
    if (!providerHostname) return false
    if (requestHostname === providerHostname) return true

    // Cache de hosts já reconhecidos (suporta multi-playlist: um host aprovado
    // enquanto outra lista estava ativa continua valendo). Ele NÃO desliga TLS
    // sozinho — isso agora exige o consentimento por domínio, abaixo.
    const approvedHosts = readCertificateSettings().approvedProviderHosts
    if (approvedHosts.includes(requestHostname)) return true

    return isSameRegistrableDomain(requestHostname, providerHostname)
}

export function registerApprovedProviderUrl(url: string, candidateProviderUrl?: string): boolean {
    const requestHostname = getHostname(url)
    if (!requestHostname || !isProviderUrl(url, candidateProviderUrl)) return false

    const settings = readCertificateSettings()
    if (!settings.approvedProviderHosts.includes(requestHostname)) {
        setApprovedProviderHosts([...settings.approvedProviderHosts, requestHostname])
    }

    return true
}

/**
 * Escopo de confiança: literal de IP casa só consigo mesmo; nome casa com o
 * domínio registrável (o provedor costuma servir de `cdn1..cdnN.dominio`).
 */
function getTrustScope(hostname: string): string {
    return isIpLiteral(hostname) ? hostname : getRegistrableDomain(hostname)
}

function isTrustedForInvalidCertificate(hostname: string): boolean {
    const scope = getTrustScope(hostname)
    if (!scope) return false
    const trusted = readCertificateSettings().trustedInvalidCertDomains
    return trusted.includes(scope)
}

/**
 * Compatibilidade de CORS: continua valendo pelo interruptor + parentesco de
 * host, sem consentimento. Reescrever cabeçalho de CORS não expõe credencial
 * nenhuma na rede — amarrar isso ao consentimento quebraria capas e players
 * de provedores com certificado PERFEITAMENTE válido, sem ganho de segurança.
 */
function canUseProviderCompatibilityForUrl(url: string, candidateProviderUrl?: string): boolean {
    return readCertificateSettings().allowInvalidProviderCertificates && isProviderUrl(url, candidateProviderUrl)
}

/**
 * Handshake TLS estrito só para classificar o certificado. Sem isto a única
 * forma de saber que o certificado é ruim seria perguntar ANTES de tentar —
 * e aí todo provedor com certificado válido levaria um alerta de segurança
 * sem motivo nenhum.
 */
function probeCertificate(hostname: string, port: number): Promise<CertificateVerdict> {
    return new Promise(resolve => {
        let socket: tls.TLSSocket
        try {
            socket = tls.connect({
                host: hostname,
                port,
                servername: isIpLiteral(hostname) ? undefined : hostname,
                rejectUnauthorized: true,
                timeout: PROBE_TIMEOUT_MS
            })
        } catch {
            // Nada aqui pode derrubar a requisição que originou o probe.
            resolve('unknown')
            return
        }

        let settled = false
        const finish = (verdict: CertificateVerdict) => {
            if (settled) return
            settled = true
            try { socket.destroy() } catch { /* já caiu */ }
            resolve(verdict)
        }

        socket.on('secureConnect', () => finish('valid'))
        socket.on('timeout', () => finish('unknown'))
        socket.on('close', () => finish('unknown'))
        socket.on('error', (error: NodeJS.ErrnoException) => {
            finish(isTlsCertificateError(error) ? 'invalid' : 'unknown')
        })
    })
}

async function classifyCertificate(hostname: string, port: number): Promise<CertificateVerdict> {
    const key = `${hostname}:${port}`
    const cached = verdictCache.get(key)
    if (cached && (cached.verdict !== 'unknown' || Date.now() - cached.at < UNKNOWN_VERDICT_TTL_MS)) {
        return cached.verdict
    }

    const inFlight = pendingProbes.get(key)
    if (inFlight) return inFlight

    const probe = probeCertificate(hostname, port)
        // Nunca rejeita: um probe quebrado não pode derrubar a requisição.
        .catch((): CertificateVerdict => 'unknown')
        .then(verdict => {
            verdictCache.set(key, { verdict, at: Date.now() })
            pendingProbes.delete(key)
            return verdict
        })

    pendingProbes.set(key, probe)
    return probe
}

function promptForCertificateTrust(hostname: string, scope: string): Promise<boolean> {
    const pending = pendingPrompts.get(scope)
    if (pending) return pending

    const question = (async () => {
        const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
        const options = {
            type: 'warning' as const,
            noLink: true,
            buttons: ['Cancelar', 'Confiar neste provedor'],
            defaultId: 0,
            cancelId: 0,
            title: 'Certificado inválido do provedor',
            message: `Não foi possível verificar a identidade de ${hostname}.`,
            detail:
                'Seu usuário e sua senha do IPTV viajam nessa conexão. Sem um certificado válido, ' +
                'qualquer aparelho na mesma rede (Wi-Fi de casa, café ou hotel) pode se passar por esse ' +
                'servidor, ler suas credenciais e trocar o conteúdo que o app recebe.\n\n' +
                'Muitos painéis IPTV usam certificado próprio e caem aqui sem má intenção. Se você ' +
                `reconhece este provedor e confia na rede em que está agora, pode continuar.\n\n` +
                `Confiar vale para ${scope} e seus subdomínios, e fica salvo. Para desfazer, use ` +
                'Configurações → Rede e certificados.'
        }

        const result = parent
            ? await dialog.showMessageBox(parent, options)
            : await dialog.showMessageBox(options)

        return result.response === 1
    })()
        .catch(error => {
            log.warn('[Certificate Policy] Falha ao perguntar sobre o certificado:', error)
            return false
        })
        .finally(() => { pendingPrompts.delete(scope) })

    pendingPrompts.set(scope, question)
    return question
}

/**
 * Decide se o domínio pode usar certificado inválido: já confiado → sim;
 * certificado na verdade válido → não (e nem pergunta); inválido → pergunta
 * uma vez ao dono. Sem janela ou app ainda não pronto, não pergunta nada.
 */
async function ensureCertificateDecision(url: string, candidateProviderUrl?: string): Promise<boolean> {
    let hostname: string
    let port: number
    try {
        const parsed = new URL(url)
        hostname = normalizeHostname(parsed.hostname)
        port = Number(parsed.port) || 443
    } catch {
        return false
    }
    if (!hostname) return false
    if (isTrustedForInvalidCertificate(hostname)) return true

    const scope = getTrustScope(hostname)
    if (!scope) return false
    const deniedAt = deniedDomains.get(scope)
    if (deniedAt !== undefined && Date.now() - deniedAt < DENIED_DOMAIN_TTL_MS) return false
    // Antes do app pronto não há janela para ancorar o diálogo; a próxima
    // requisição (já com janela) faz a pergunta.
    if (typeof app.isReady !== 'function' || !app.isReady()) return false

    const verdict = await classifyCertificate(hostname, port)
    // Certificado válido: valida normalmente, sem alerta e sem exceção salva.
    if (verdict !== 'invalid') return false
    if (isTrustedForInvalidCertificate(hostname)) return true

    const accepted = await promptForCertificateTrust(hostname, scope)
    if (!accepted) {
        deniedDomains.set(scope, Date.now())
        log.warn('[Certificate Policy] Certificado inválido recusado pelo usuário:', scope)
        return false
    }

    trustDomain(scope)
    registerApprovedProviderUrl(url, candidateProviderUrl)
    log.warn('[Certificate Policy] Certificado inválido aceito pelo usuário:', scope)
    return true
}

/**
 * Agent HTTPS para requisições ao provedor. Devolve `undefined` (validação
 * normal) na esmagadora maioria dos casos; só entrega o agent permissivo
 * quando o dono autorizou aquele domínio depois do aviso.
 *
 * É assíncrono de propósito: a decisão precisa acontecer ANTES da requisição
 * sair, senão a primeira tentativa falharia e o provedor pareceria quebrado.
 */
export async function resolveProviderHttpsAgent(
    url: string,
    candidateProviderUrl?: string
): Promise<https.Agent | undefined> {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return undefined
    }
    if (parsed.protocol !== 'https:') return undefined

    // Caminho quente (a maioria esmagadora das requisições): o certificado
    // daquele host já foi verificado como VÁLIDO nesta sessão, então não há
    // nada a decidir e nem configuração a reler — a validação normal resolve.
    const probeKey = `${normalizeHostname(parsed.hostname)}:${Number(parsed.port) || 443}`
    if (verdictCache.get(probeKey)?.verdict === 'valid') return undefined

    if (!canUseProviderCompatibilityForUrl(url, candidateProviderUrl)) return undefined
    if (!await ensureCertificateDecision(url, candidateProviderUrl)) return undefined

    registerApprovedProviderUrl(url, candidateProviderUrl)
    logCertificateCompatibility(url, 'node-request', 'provider HTTPS request')
    return new https.Agent({ rejectUnauthorized: false })
}

export function isTlsCertificateError(error: unknown): boolean {
    const candidate = error as { code?: string; message?: string; cause?: { code?: string; message?: string } }
    const code = candidate?.code || candidate?.cause?.code || ''
    const message = `${candidate?.message || ''} ${candidate?.cause?.message || ''}`.toLowerCase()

    return [
        'CERT_HAS_EXPIRED',
        'DEPTH_ZERO_SELF_SIGNED_CERT',
        'SELF_SIGNED_CERT_IN_CHAIN',
        'UNABLE_TO_GET_ISSUER_CERT',
        'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
        'ERR_TLS_CERT_ALTNAME_INVALID'
    ].includes(code) || message.includes('certificate') || message.includes('self-signed')
}

export function getInvalidCertificateGuidance(): string {
    return 'Certificado invalido do provedor. O app pergunta antes de aceitar e guarda a recusa por alguns minutos; se voce recusou, tente de novo daqui a pouco. Se o modo compativel estiver desligado, ligue em Configuracoes > Rede e certificados.'
}

function logCertificateCompatibility(url: string, error: string, source: string) {
    const host = getHostname(url) || 'unknown-host'
    log.warn('[Certificate Compatibility]', { host, error, source })
}

export function setupCertificateErrorHandler() {
    if (certificateHandlerRegistered) return
    certificateHandlerRegistered = true

    app.on('certificate-error', (event, _webContents, url, error, _certificate, callback) => {
        // O Chromium só chama isto quando o certificado JÁ falhou, então aqui
        // não é preciso sondar nada — basta perguntar (ou usar o sim salvo).
        if (!canUseProviderCompatibilityForUrl(url)) {
            callback(false)
            return
        }

        // preventDefault tem que ser SÍNCRONO, senão o Chromium já derrubou o
        // recurso antes de a resposta do dono chegar; quem decide é o callback.
        event.preventDefault()
        void ensureCertificateDecision(url).then(allowed => {
            if (allowed) logCertificateCompatibility(url, error, 'chromium resource')
            callback(allowed)
        })
    })

    app.whenReady().then(() => {
        session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
            if (!canUseProviderCompatibilityForUrl(details.url)) {
                callback({ responseHeaders: details.responseHeaders })
                return
            }

            registerApprovedProviderUrl(details.url)
            callback({
                responseHeaders: {
                    ...details.responseHeaders,
                    'Access-Control-Allow-Origin': ['*'],
                    'Access-Control-Allow-Methods': ['GET, POST, OPTIONS'],
                    'Access-Control-Allow-Headers': ['Content-Type, Range, Accept, Origin'],
                    'Access-Control-Expose-Headers': ['Content-Length, Content-Range, Accept-Ranges']
                }
            })
        })
    }).catch((error: unknown) => log.error('[cert] falha ao registrar onHeadersReceived:', error))
}
