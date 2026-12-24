import { hasTmdbApiKey, setTmdbOnboardingPending } from './tmdbKey'
import { purgePlaylistScopedData } from './activePlaylistService'

// Playlist Service - thin renderer wrapper over the playlists:* IPC surface.
//
// Data separation: favorites / watch-later / watch progress / hidden channels
// are scoped PER PLAYLIST (`__pl_<id>`, see activePlaylistService.ts) — stream
// ids differ per provider. Provider-derived caches (content fetch timestamp,
// EPG test results) are cleared on switch and the app reloads so every page
// refetches from the new provider.

export interface PlaylistSummary {
    id: string
    name: string
    url: string
    username: string
    active: boolean
    type: 'xtream' | 'm3u' | 'stalker'
    reserveUrl?: string
}

interface IpcResult {
    success: boolean
    error?: string
}

export const playlistService = {
    async list(): Promise<PlaylistSummary[]> {
        const result = await window.ipcRenderer.invoke('playlists:list') as IpcResult & {
            playlists?: PlaylistSummary[]
        }
        return result.success && Array.isArray(result.playlists) ? result.playlists : []
    },

    async add(input: { name?: string; url: string; username: string; password: string; reserveUrl?: string }): Promise<IpcResult & { reserveWarning?: boolean; reserveInvalid?: boolean }> {
        return await window.ipcRenderer.invoke('playlists:add', input) as IpcResult & { reserveWarning?: boolean; reserveInvalid?: boolean }
    },

    async addM3u(input: { name?: string; url: string }): Promise<IpcResult & { channelCount?: number }> {
        return await window.ipcRenderer.invoke('playlists:add-m3u', input) as IpcResult & { channelCount?: number }
    },

    /**
     * Lista M3U de um arquivo do computador. Não recebe caminho: quem abre o
     * diálogo do sistema é o processo principal, e o caminho escolhido nunca
     * passa pelo renderer (`playlists:add-m3u-file`).
     */
    async addM3uFromFile(input: { name?: string } = {}): Promise<IpcResult & { channelCount?: number; canceled?: boolean; fileName?: string }> {
        return await window.ipcRenderer.invoke('playlists:add-m3u-file', input) as IpcResult & { channelCount?: number; canceled?: boolean; fileName?: string }
    },

    async addStalker(input: { name?: string; url: string; mac: string }): Promise<IpcResult & { channelCount?: number }> {
        return await window.ipcRenderer.invoke('playlists:add-stalker', input) as IpcResult & { channelCount?: number }
    },

    async switchTo(id: string): Promise<IpcResult> {
        return await window.ipcRenderer.invoke('playlists:switch', { id }) as IpcResult
    },

    /**
     * Remove a playlist no main e, SÓ se ele confirmar, apaga o estado do
     * usuário escopado nela (`__pl_<id>`) — D088. Mora aqui, e não na tela,
     * para que nenhum caminho de remoção esqueça os dados.
     */
    async remove(id: string): Promise<IpcResult & { loggedOut?: boolean }> {
        const result = await window.ipcRenderer.invoke('playlists:remove', { id }) as IpcResult & { loggedOut?: boolean }
        if (result.success) purgePlaylistScopedData(id)
        return result
    },

    async rename(id: string, name: string): Promise<IpcResult> {
        return await window.ipcRenderer.invoke('playlists:rename', { id, name }) as IpcResult
    },

    /**
     * Editar URL / usuário / senha / MAC mantendo o ID (favoritos e progresso
     * são guardados por id de playlist — re-adicionar os perderia). Senha
     * vazia = manter a atual. `reloadRequired` vem do main: só ele sabe se a
     * playlist editada é a ativa E se a credencial mudou de verdade.
     */
    async update(id: string, input: { name?: string; url?: string; username?: string; password?: string; mac?: string; reserveUrl?: string }): Promise<IpcResult & { changed?: boolean; reloadRequired?: boolean; reserveWarning?: boolean; reserveInvalid?: boolean }> {
        return await window.ipcRenderer.invoke('playlists:update', { id, ...input }) as IpcResult & { changed?: boolean; reloadRequired?: boolean; reserveWarning?: boolean; reserveInvalid?: boolean }
    },

    /** Drop localStorage caches that are derived from the active provider. */
    clearProviderCaches(): void {
        try {
            localStorage.removeItem('contentLastFetch')
            localStorage.removeItem('epg_test_results')
        } catch {
            // localStorage unavailable — reload below still refetches everything
        }
    },

    /**
     * Full restart of the renderer on the dashboard after a provider change.
     * With `promptTmdbOnboarding` (playlist just ADDED) and no TMDB key yet,
     * the dashboard redirects once to Configurações → APIs explaining why and
     * how to create the user's own free key.
     */
    reloadIntoDashboard(promptTmdbOnboarding = false): void {
        if (promptTmdbOnboarding && !hasTmdbApiKey()) setTmdbOnboardingPending()
        this.clearProviderCaches()
        window.location.hash = '#/dashboard'
        window.location.reload()
    }
}
