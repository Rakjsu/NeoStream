/**
 * Multi-playlist manager — store-backed side of playlistsModel.ts.
 *
 * Owns every write to `playlists` / `activePlaylistId` and keeps the legacy
 * `auth` entry mirroring the ACTIVE playlist so auth:check, streams:*,
 * certificatePolicy and providerEpg keep working without changes.
 */
import store from './store'
import log from './logger'
import { arrumarEnderecoDoProvedor } from './enderecoDoProvedor'
import { chaveDaLista, enderecoDeReservaValido, esquecerEndereco } from './enderecoEmUso'
import {
    migrateAuthToPlaylists,
    removePlaylistById,
    renamePlaylist,
    toPublicPlaylist,
    updatePlaylist,
    upsertPlaylist,
} from './playlistsModel'
import type { PlaylistEntry, PlaylistPatch, PublicPlaylist, UpdateReason, UpsertInput } from './playlistsModel'

function getPlaylists(): PlaylistEntry[] {
    const playlists = store.get('playlists')
    return Array.isArray(playlists) ? playlists : []
}

function getActivePlaylistId(): string | undefined {
    return store.get('activePlaylistId')
}

/** Public read of the active playlist id (renderer scopes per-playlist user-state by it). */
export function getActivePlaylistIdPublic(): string | null {
    return getActivePlaylistId() ?? null
}

/** Point the legacy `auth` mirror at one playlist (or clear it). */
function mirrorAuth(entry: PlaylistEntry | null) {
    if (entry) {
        store.set('auth', {
            url: entry.url,
            username: entry.username,
            password: entry.password,
            userInfo: entry.userInfo,
            // A reserva viaja ao lado do principal: nunca no lugar dele.
            ...(entry.reserveUrl ? { reserveUrl: entry.reserveUrl } : {})
        })
    } else {
        store.set('auth', {})
    }
}

/** Run once on startup: legacy single `auth` → playlists[0] (active). */
export function migratePlaylistsOnStartup() {
    const result = migrateAuthToPlaylists(store.get('auth'), getPlaylists(), getActivePlaylistId())
    if (!result.changed) return

    store.set('playlists', result.playlists)
    if (result.activePlaylistId) {
        store.set('activePlaylistId', result.activePlaylistId)
        const active = result.playlists.find(p => p.id === result.activePlaylistId)
        if (active) mirrorAuth(active)
    } else {
        store.delete('activePlaylistId')
    }
    log.info('[Playlists] Migrated store to multi-playlist model:',
        result.playlists.length, 'playlist(s), active:', result.activePlaylistId ?? 'none')
}

export function listPublicPlaylists(): PublicPlaylist[] {
    const activeId = getActivePlaylistId()
    return getPlaylists().map(p => toPublicPlaylist(p, activeId))
}

export function findPlaylist(id: string): PlaylistEntry | undefined {
    return getPlaylists().find(p => p.id === id)
}

/**
 * Save (or update) a playlist with already-validated credentials and make it
 * the active one. Single write path used by auth:login and playlists:add.
 */
export function saveAndActivatePlaylist(input: UpsertInput): PlaylistEntry {
    const { playlists, entry } = upsertPlaylist(getPlaylists(), input)
    // userInfo no cadastro vem de um authenticate recém-feito → carimba a hora
    // (sem o carimbo, o aviso de expiração trataria o retrato como eterno).
    const stamped: PlaylistEntry = input.userInfo !== undefined ? { ...entry, userInfoAt: Date.now() } : entry
    // Re-adicionar à mão é intenção nova: sai do ledger de apagadas, senão a
    // própria playlist ficaria bloqueada pro sync por 30 dias.
    clearRemovedPlaylist(input.url, input.username)
    store.set('playlists', playlists.map(p => (p.id === entry.id ? stamped : p)))
    store.set('activePlaylistId', entry.id)
    mirrorAuth(stamped)
    return stamped
}

/** Make a saved playlist active (credentials already revalidated by caller). */
export function activatePlaylist(id: string, userInfo?: unknown): PlaylistEntry | null {
    const playlists = getPlaylists()
    const entry = playlists.find(p => p.id === id)
    if (!entry) return null

    // userInfo aqui veio de um authenticate recém-feito → carimba a hora.
    const updated: PlaylistEntry = userInfo !== undefined ? { ...entry, userInfo, userInfoAt: Date.now() } : entry
    if (userInfo !== undefined) {
        store.set('playlists', playlists.map(p => (p.id === id ? updated : p)))
    }
    store.set('activePlaylistId', id)
    mirrorAuth(updated)
    return updated
}

/** Active entry with everything (main-only — inclui senha e userInfo). */
export function getActivePlaylist(): PlaylistEntry | null {
    const id = getActivePlaylistId()
    if (!id) return null
    return getPlaylists().find(p => p.id === id) ?? null
}

/**
 * Grava um userInfo recém-confirmado com o provedor na playlist ATIVA (com
 * carimbo de hora) e re-espelha o `auth`. É o que impede o aviso de expiração
 * de decidir por um retrato do dia do cadastro.
 */
export function refreshActiveUserInfo(userInfo: unknown, at: number = Date.now()): boolean {
    const id = getActivePlaylistId()
    const playlists = getPlaylists()
    const entry = playlists.find(p => p.id === id)
    if (!entry) return false
    const updated: PlaylistEntry = { ...entry, userInfo, userInfoAt: at }
    store.set('playlists', playlists.map(p => (p.id === id ? updated : p)))
    mirrorAuth(updated)
    return true
}

export interface RemovePlaylistOutcome {
    removed: boolean
    /** Playlist that became active as fallback, if the active one was removed. */
    newActive: PlaylistEntry | null
    /** True when the removal logged the app out (no playlists remain). */
    loggedOut: boolean
    activeChanged: boolean
}

/** TTL do ledger de playlists apagadas — mesma janela dos tombstones do renderer. */
export const REMOVED_PLAYLIST_TTL_MS = 30 * 24 * 3600_000

/** Chave estável de uma playlist no ledger (credencial identifica a entrada). */
export function removedPlaylistKey(url: string, username: string): string {
    return `${url.trim()}|${username.trim()}`
}

/** Ledger podado (entradas velhas saem para não bloquear re-adição pra sempre). */
export function getRemovedPlaylists(nowMs: number = Date.now()): Record<string, number> {
    const raw = store.get('removedPlaylists') ?? {}
    const alive: Record<string, number> = {}
    for (const [key, at] of Object.entries(raw)) {
        if (typeof at === 'number' && nowMs - at < REMOVED_PLAYLIST_TTL_MS) alive[key] = at
    }
    return alive
}

/** Marca a playlist como apagada de propósito (o sync não pode ressuscitá-la). */
function recordRemovedPlaylist(entry: { url: string; username: string }): void {
    const ledger = getRemovedPlaylists()
    ledger[removedPlaylistKey(entry.url, entry.username)] = Date.now()
    store.set('removedPlaylists', ledger)
}

/** Re-adicionar manualmente limpa o tombstone (intenção nova do usuário). */
export function clearRemovedPlaylist(url: string, username: string): void {
    const ledger = getRemovedPlaylists()
    if (delete ledger[removedPlaylistKey(url, username)]) store.set('removedPlaylists', ledger)
}

export function removePlaylist(id: string): RemovePlaylistOutcome {
    const antes = getPlaylists().find(p => p.id === id)
    const result = removePlaylistById(getPlaylists(), id, getActivePlaylistId())
    if (!result.removed) {
        return { removed: false, newActive: null, loggedOut: false, activeChanged: false }
    }

    if (antes) recordRemovedPlaylist(antes)
    store.set('playlists', result.playlists)

    if (!result.activeChanged) {
        return { removed: true, newActive: null, loggedOut: false, activeChanged: false }
    }

    if (result.activePlaylistId) {
        const newActive = result.playlists.find(p => p.id === result.activePlaylistId) ?? null
        if (newActive) {
            store.set('activePlaylistId', newActive.id)
            mirrorAuth(newActive)
        }
        return { removed: true, newActive, loggedOut: false, activeChanged: true }
    }

    store.delete('activePlaylistId')
    mirrorAuth(null)
    return { removed: true, newActive: null, loggedOut: true, activeChanged: true }
}

export function renameStoredPlaylist(id: string, name: string): boolean {
    const playlists = getPlaylists()
    const updated = renamePlaylist(playlists, id, name)
    if (updated === playlists) return false
    store.set('playlists', updated)
    return true
}

export interface UpdatePlaylistOutcome {
    updated: boolean
    reason?: UpdateReason
    entry: PlaylistEntry | null
    /** A editada é a ativa — o chamador precisa recarregar o renderer. */
    isActive: boolean
    /** url ou username mudaram: a playlist trocou de identidade para o sync. */
    identityChanged: boolean
    /** url, username ou senha mudaram: caches por id apontam pro provedor velho. */
    credentialsChanged: boolean
    /** Só o endereço reserva mudou (não é troca de identidade nem apaga cache). */
    reserveChanged: boolean
}

/**
 * Edita uma playlist salva mantendo o id (credenciais já validadas pelo
 * chamador). Relê o store na hora de gravar: entre a validação no provedor e
 * esta escrita o sync pode ter mexido na lista.
 */
export function updateStoredPlaylist(id: string, patch: PlaylistPatch): UpdatePlaylistOutcome {
    const playlists = getPlaylists()
    const antes = playlists.find(p => p.id === id)
    const result = updatePlaylist(playlists, id, patch)
    if (result.reason || !result.entry || !antes) {
        return {
            updated: false,
            reason: result.reason ?? 'not-found',
            entry: null,
            isActive: false,
            identityChanged: false,
            credentialsChanged: false,
            reserveChanged: false
        }
    }
    const depois = result.entry
    const identityChanged = depois.url !== antes.url || depois.username !== antes.username
    const credentialsChanged = identityChanged || depois.password !== antes.password
    const reserveChanged = depois.reserveUrl !== antes.reserveUrl

    // Para o sync, editar A→B é "remover A + adicionar B": sem o tombstone de A,
    // o backup da outra máquina traria A de volta como duplicata da editada.
    // A chave sai da entrada ANTIGA, antes de gravar. E B sai do ledger, senão
    // uma playlist editada de volta para uma identidade apagada ficaria
    // bloqueada pro sync por 30 dias.
    if (identityChanged) {
        recordRemovedPlaylist(antes)
        clearRemovedPlaylist(depois.url, depois.username)
    }
    store.set('playlists', result.playlists)

    const isActive = getActivePlaylistId() === id
    if (isActive) mirrorAuth(depois)
    // O que estava em uso (reserva ou principal) vale para a configuração velha.
    if (reserveChanged || credentialsChanged) esquecerEndereco(chaveDaLista(antes.url, antes.username))
    return { updated: true, entry: depois, isActive, identityChanged, credentialsChanged, reserveChanged }
}

/** Logout: clear the active playlist + auth mirror, keep saved playlists. */
export function deactivatePlaylists() {
    store.delete('activePlaylistId')
    mirrorAuth(null)
}

// ---- Backup export/import -------------------------------------------------

export interface PlaylistBackupEntry {
    /**
     * Id local na maquina de ORIGEM (ausente em backups anteriores). E ele que
     * permite ao renderer reescrever o escopo `__pl_<id>` dos favoritos e do
     * progresso que vieram no arquivo — sem isso o dado chega MORTO na outra
     * maquina e a tela abre vazia (src/services/playlistIdRemap.ts).
     */
    id?: string
    name: string
    url: string
    username: string
    password: string
    /** Quando a credencial mudou na origem (ausente em backups antigos). */
    credentialsUpdatedAt?: number
    /**
     * Tipo da lista. Sem ele o backup só sabia restaurar Xtream: a entrada
     * renascia SEM type na outra máquina, o `toPublicPlaylist` a mostrava como
     * 'xtream' e todo o roteamento do main (catálogo, switch, ficha, play,
     * download, EPG) caía no XtreamClient — a M3U e o portal Stalker voltavam
     * do backup e nunca mais abriam. Ausente em backups antigos (tratado como
     * 'xtream', que sempre foi o default).
     */
    type?: 'xtream' | 'm3u' | 'stalker'
    /** Endereço reserva (só Xtream). Backup antigo sem o campo NÃO apaga a reserva daqui. */
    reserveUrl?: string
    /** Quando a reserva foi editada na origem (apagar também conta). Ausente = nunca editada. */
    reserveUpdatedAt?: number
}

/**
 * Reserva do arquivo contra a daqui, na lista que já mora aqui (xtream). Com o
 * carimbo, vale a edição mais nova, inclusive apagar. Sem o carimbo (backup
 * antigo) nunca apaga nem troca: só preenche o vazio de quem nunca editou a
 * reserva. Devolve a lista nova, ou null se nada muda.
 *
 * O carimbo do arquivo é guardado COMO VEIO: o arquivo da outra máquina é
 * relido a cada ciclo, e recarimbar com o relógio daqui faria a mesma edição
 * parecer nova de novo (desfazendo a daqui) ou esconder uma mais nova de lá.
 * Relógio adiantado não trava nada: a próxima edição usa `carimboDaReserva`.
 */
export function aplicarReservaDoArquivo(
    playlists: PlaylistEntry[],
    entry: { url: string; username: string; reserveUrl?: unknown; reserveUpdatedAt?: unknown }
): PlaylistEntry[] | null {
    const local = playlists.find(p => p.url === entry.url && p.username === entry.username)
    if (!local || (local.type ?? 'xtream') !== 'xtream') return null
    const doArquivo = reservaDeArquivo(entry.reserveUrl)
    const remotoEm = carimboDeArquivo(entry.reserveUpdatedAt) ?? 0
    const localEm = local.reserveUpdatedAt ?? 0
    let novo: Partial<PlaylistEntry> | null = null
    if (remotoEm) {
        // Texto inválido no arquivo não vale como "apagou".
        if (typeof entry.reserveUrl === 'string' && entry.reserveUrl.trim() && !doArquivo) return null
        // Empate de carimbo com valores diferentes: as duas máquinas escolhem o mesmo.
        if (remotoEm > localEm || (remotoEm === localEm && (doArquivo ?? '') > (local.reserveUrl ?? ''))) {
            novo = { reserveUrl: doArquivo, reserveUpdatedAt: remotoEm }
        }
    } else if (!local.reserveUrl && !localEm && doArquivo) {
        novo = { reserveUrl: doArquivo }
    }
    if (!novo) return null
    if (novo.reserveUrl !== local.reserveUrl) esquecerEndereco(chaveDaLista(local.url, local.username))
    return playlists.map(p => (p.id === local.id ? { ...p, ...novo } : p))
}

/** Carimbo vindo de arquivo, ou undefined se não serve. */
function carimboDeArquivo(valor: unknown): number | undefined {
    return typeof valor === 'number' && Number.isSafeInteger(valor) && valor > 0 && valor < Number.MAX_SAFE_INTEGER ? valor : undefined
}

/** Reserva vinda de arquivo: só http/https e de tamanho razoável; o resto é ignorado. */
export function reservaDeArquivo(valor: unknown): string | undefined {
    if (typeof valor !== 'string') return undefined
    const arrumado = arrumarEnderecoDoProvedor(valor)
    return enderecoDeReservaValido(arrumado) ? arrumado : undefined
}

/** Full playlist entries for the backup file (passwords stay in main until here). */
export function exportPlaylistsForBackup(): PlaylistBackupEntry[] {
    return getPlaylists().map(p => ({
        id: p.id,
        name: p.name,
        url: p.url,
        username: p.username,
        password: p.password,
        ...(p.credentialsUpdatedAt ? { credentialsUpdatedAt: p.credentialsUpdatedAt } : {}),
        ...(p.type ? { type: p.type } : {}),
        ...(p.reserveUrl ? { reserveUrl: p.reserveUrl } : {}),
        ...(p.reserveUpdatedAt ? { reserveUpdatedAt: p.reserveUpdatedAt } : {})
    }))
}

/** Entries with passwords + type for the phone hand-off deep link (main-only). */
export interface SetupExportEntry {
    id: string
    name: string
    url: string
    username: string
    password: string
    type?: 'xtream' | 'm3u' | 'stalker'
}

export function exportPlaylistsForSetup(): SetupExportEntry[] {
    return getPlaylists().map(p => ({
        id: p.id,
        name: p.name,
        url: p.url,
        username: p.username,
        password: p.password,
        type: p.type
    }))
}

/** Accounts from a NeoStream Mobile backup → saved playlists (no provider validation). */
export interface MobileAccountEntry {
    name?: string
    url: string
    username: string
    password: string
    type?: 'xtream' | 'm3u' | 'stalker'
}

/**
 * Lista M3U vinda de FORA (arquivo do celular, backup/sync de outra máquina)
 * só entra por URL. Quem manda o payload escolhe o caminho, e cadastrar um
 * caminho de disco aqui abriria, pelo catálogo, um leitor de arquivo no
 * processo principal: `listaDeDiscoCadastrada` (ipcHandlers.ts) libera a
 * leitura de QUALQUER caminho que já esteja na lista com type 'm3u'.
 * Arquivo local entra só pelo diálogo do sistema (playlists:add-m3u-file).
 */
function m3uDeForaSemUrl(entry: { url: string; type?: string }): boolean {
    return entry.type === 'm3u' && !/^https?:\/\//i.test(entry.url.trim())
}

/**
 * Guarda comum aos dois imports de fora (arquivo do celular e backup de outra
 * máquina). Duas regressões moram aqui:
 *  - sem o ledger, o arquivo reimportava a playlist apagada de propósito em
 *    TODO ciclo, e a ressurreição se propagava de volta (permanente);
 *  - sem comparar o carimbo, o upsert sobrescrevia a senha sempre — a senha
 *    corrigida aqui voltava pra velha a cada ciclo (flip-flop entre as
 *    máquinas), quebrando o switch e exportando credencial errada.
 * Arquivo sem carimbo (legado, e todo backup de celular) nunca vence o local.
 */
function importeBloqueado(
    playlists: PlaylistEntry[],
    removidas: Record<string, number>,
    entry: { url: string; username: string; password: string; credentialsUpdatedAt?: number }
): boolean {
    if (removidas[removedPlaylistKey(entry.url, entry.username)]) return true
    const local = playlists.find(p => p.url === entry.url && p.username === entry.username)
    if (!local) return false
    const remoteAt = entry.credentialsUpdatedAt ?? 0
    const localAt = local.credentialsUpdatedAt ?? 0
    return remoteAt <= localAt || local.password === entry.password
}

export function importMobileAccounts(entries: MobileAccountEntry[]): number {
    let playlists = getPlaylists()
    const removidas = getRemovedPlaylists()
    let imported = 0
    for (const entry of entries) {
        if (!entry?.url?.trim() || typeof entry.username !== 'string' || typeof entry.password !== 'string') continue
        if (m3uDeForaSemUrl(entry)) continue
        if (importeBloqueado(playlists, removidas, entry)) continue
        const result = upsertPlaylist(playlists, {
            name: entry.name,
            url: entry.url,
            username: entry.username,
            password: entry.password,
            type: entry.type === 'm3u' || entry.type === 'stalker' ? entry.type : 'xtream'
        })
        playlists = result.playlists
        imported++
    }
    if (imported > 0) {
        store.set('playlists', playlists)
        log.info('[Playlists] Imported', imported, 'account(s) from a mobile backup')
    }
    return imported
}

export interface BackupImportResult {
    imported: number
    /** idDoArquivo -> idLocal: com que id o escopo `__pl_<id>` fica NESTA maquina. */
    idMap: Record<string, string>
}

export interface BackupImportOptions {
    /**
     * Só o primeiro acesso (card "Restaurar backup" do Welcome) passa isto: se
     * esta máquina não tem playlist ATIVA, a primeira do arquivo que existe
     * aqui vira a ativa. Sem isso o restore gravava as listas e o boot — que
     * decide por `auth:check`, isto é, pelo espelho `auth` da ativa — jogava
     * o usuário no /login como se o backup não tivesse feito nada (D079).
     * O sync e o restore das Configurações NÃO passam: um arquivo de fora não
     * troca a lista de ninguém, nem desfaz um logout.
     * Não revalida no provedor (a máquina pode estar offline, e o boot comum
     * também não revalida): é o estado de quem fechou o app logado.
     */
    activateIfNone?: boolean
}

/**
 * Import playlists from a backup WITHOUT validating against the provider (the
 * machine may be offline during a restore), and WITHOUT activating unless
 * `options.activateIfNone` asks for it. Existing entries
 * (same url+username) keep their password unless the backup is provably newer.
 * Devolve tambem o par {idDoArquivo -> idLocal} de cada playlist RECONHECIDA
 * aqui: e com ele que o renderer reescreve o escopo `__pl_<id>` dos favoritos
 * e do progresso que vieram no arquivo (src/services/playlistIdRemap.ts).
 */
export function importPlaylistsFromBackup(entries: PlaylistBackupEntry[], options: BackupImportOptions = {}): BackupImportResult {
    let playlists = getPlaylists()
    const removidas = getRemovedPlaylists()
    let imported = 0
    const idMap: Record<string, string> = {}
    let reservasPreenchidas = 0
    // Ids LOCAIS na ordem do arquivo: a candidata a ativar é a primeira.
    const presentes: string[] = []
    for (const entry of entries) {
        if (!entry?.url?.trim() || !entry?.username?.trim() || typeof entry.password !== 'string') continue
        // Mesmo portão do import do celular: o backup também vem de fora.
        if (m3uDeForaSemUrl(entry) || importeBloqueado(playlists, removidas, entry)) {
            // Recusar o CADASTRO não quer dizer "sem identidade": se a playlist
            // JÁ mora aqui (o caso comum do sync, e a lista de disco que o
            // usuário abriu pelo diálogo), o escopo dos favoritos do arquivo
            // ainda precisa apontar pro id desta máquina. Este ramo não escreve
            // nada no store. Só a apagada de propósito (tombstone) fica de
            // fora — não há id local pra ela, e remapear o escopo dela seria
            // ressuscitá-la pela porta dos fundos.
            const local = playlists.find(p => p.url === entry.url && p.username === entry.username)
            if (typeof entry.id === 'string' && entry.id && local) idMap[entry.id] = local.id
            if (local) presentes.push(local.id)
            // Reserva não é credencial: pode mudar mesmo quando o resto foi recusado.
            // Com carimbo vale a edição mais nova (apagar inclusive); sem ele,
            // só preenche o vazio (aplicarReservaDoArquivo).
            if (!removidas[removedPlaylistKey(entry.url, entry.username)]) {
                const nova = aplicarReservaDoArquivo(playlists, entry)
                if (nova) {
                    playlists = nova
                    reservasPreenchidas++
                }
            }
            continue
        }
        const existia = playlists.some(p => p.url === entry.url && p.username === entry.username)
        const result = upsertPlaylist(playlists, {
            name: entry.name,
            url: entry.url,
            username: entry.username,
            password: entry.password,
            // Só 'm3u'/'stalker' viajam. 'xtream' já é o default do
            // `toPublicPlaylist`, e deixar undefined faz o upsert PRESERVAR o
            // type local (`input.type ?? existing.type`) quando um backup
            // legado (sem o campo) reencontra uma entrada tipada aqui — sem
            // isso um arquivo antigo rebaixaria um Stalker que funcionava.
            type: entry.type === 'm3u' || entry.type === 'stalker' ? entry.type : undefined,
            // Lista que já mora aqui: a reserva passa pelo carimbo, logo abaixo.
            reserveUrl: existia || entry.type === 'm3u' || entry.type === 'stalker' ? undefined : reservaDeArquivo(entry.reserveUrl),
            reserveUpdatedAt: entry.type === 'm3u' || entry.type === 'stalker' ? undefined : carimboDeArquivo(entry.reserveUpdatedAt)
        })
        playlists = result.playlists
        if (existia) playlists = aplicarReservaDoArquivo(playlists, entry) ?? playlists
        if (typeof entry.id === 'string' && entry.id) idMap[entry.id] = result.entry.id
        presentes.push(result.entry.id)
        imported++
    }
    if (imported > 0 || reservasPreenchidas > 0) {
        store.set('playlists', playlists)
        if (imported > 0) log.info('[Playlists] Imported', imported, 'playlist(s) from backup')
        // A ativa pode ter ganhado a reserva: o espelho `auth` acompanha.
        const ativa = getActivePlaylist()
        if (ativa && store.get('auth').reserveUrl !== ativa.reserveUrl) mirrorAuth(ativa)
    }
    // Só DEPOIS de gravar: `activatePlaylist` relê a lista do store.
    if (options.activateIfNone === true && !getActivePlaylist() && presentes.length > 0) {
        const ativada = activatePlaylist(presentes[0])
        if (ativada) log.info('[Playlists] First-run restore activated playlist', ativada.id)
    }
    return { imported, idMap }
}
