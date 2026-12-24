import Store from 'electron-store'
import type { PlaylistEntry } from './playlistsModel'

interface StoreSchema {
    // MIRROR of the active playlist's credentials (see playlistsModel.ts).
    // All existing main-process code keeps reading 'auth' unchanged.
    auth: {
        url?: string
        username?: string
        password?: string
        userInfo?: unknown
        /** Espelho do endereço reserva da lista ativa (nunca vira auth.url). */
        reserveUrl?: string
    }
    playlists: PlaylistEntry[]
    activePlaylistId?: string
    /**
     * Ledger de playlists APAGADAS (chave `url|username` → timestamp). Sem ele,
     * o sync de pasta reimporta do arquivo da outra máquina toda vez e a
     * playlist apagada volta pra sempre. Podado por TTL em playlistManager.
     */
    removedPlaylists?: Record<string, number>
    favorites: unknown[]
    history: unknown[]
    settings: {
        theme?: string
        language?: string
        player?: unknown
        allowInvalidProviderCertificates?: boolean
        approvedProviderHosts?: string[]
        /**
         * Domínios em que o dono aceitou EXPLICITAMENTE certificado inválido,
         * depois do aviso do que está em risco (certificatePolicy.ts).
         */
        trustedInvalidCertDomains?: string[]
        // EXPERIMENTAL — user-configured mpv.exe path for the MPV PoC (mpvPlayer.ts)
        mpvPath?: string
    }
}

const store = new Store<StoreSchema>({
    defaults: {
        auth: {},
        playlists: [],
        removedPlaylists: {},
        favorites: [],
        history: [],
        settings: {
            theme: 'dark',
            language: 'en',
            allowInvalidProviderCertificates: true,
            approvedProviderHosts: [],
            trustedInvalidCertDomains: []
        }
    }
})

export default store
