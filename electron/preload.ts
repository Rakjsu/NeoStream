import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'

type IpcListener = (event: IpcRendererEvent, ...args: unknown[]) => void

const invokeChannels = new Set([
    'airplay:cast',
    'airplay:discover',
    'airplay:seek',
    'airplay:set-playing',
    'airplay:status',
    'airplay:stop',
    'auth:check',
    'auth:get-credentials',
    'auth:refresh-user-info',
    'auth:login',
    'auth:logout',
    'backup:auto-config-get',
    'backup:auto-config-set',
    'backup:auto-save',
    'backup:choose-dir',
    'backup:cloud-dirs',
    'backup:cloud-use',
    'backup:decrypt-mobile',
    'backup:export-playlists',
    'backup:import-playlists',
    'backup:load-file',
    'backup:save-file',
    'cast:discover',
    'cast:play',
    'cast:pause',
    'cast:resume',
    'cast:seek',
    'cast:stop',
    'cast:get-status',
    'cast:play-queue',
    'cast:queue-skip',
    'cast:queue-jump',
    'cast:reconnect',
    'cast:set-subtitle',
    'cast:set-audio-track',
    'web-remote:get-config',
    'web-remote:arm-setup',
    'web-remote:notify-mobile',
    'web-remote:play-on-mobile',
    'web-remote:play-vod-on-mobile',
    'web-remote:set-enabled',
    'web-remote:regen-pin',
    'cast:set-volume',
    'categories:get-live',
    'playlists:add-stalker',
    'stalker:create-link',
    'sync:config-get',
    'sync:config-set',
    'sync:choose-dir',
    'sync:run-now',
    'sync:save',
    'series:get-info',
    'player:save-frame',
    'categories:get-series',
    'categories:get-vod',
    'content:get-counts',
    'diagnostics:export-report',
    'diagnostics:provider-health',
    'diagnostics:probe-urls',
    'diagnostics:export-log',
    'web-remote:clients-list',
    'web-remote:disconnect-client',
    'web-remote:connection-history',
    'diagnostics:open-logs',
    'dlna:add-device',
    'dlna:cast',
    'dlna:discover',
    'dlna:get-devices',
    'dlna:get-status',
    'dlna:pause',
    'dlna:remove-device',
    'dlna:resume',
    'dlna:seek',
    'dlna:set-volume',
    'dlna:stop',
    'clip:export',
    'dvr:active',
    'dvr:disk-free',
    'dvr:convert-mp4',
    'dvr:delete-file',
    'dvr:export-file',
    'dvr:list-files',
    'dvr:open-folder',
    'dvr:rename-file',
    'dvr:show-in-folder',
    'dvr:thumbnail',
    'dvr:start',
    'dvr:stop',
    'download:cache-image',
    'download:cancel',
    'download:delete-file',
    'download:delete-folder',
    'download:get-storage-info',
    'download:open-file',
    'download:open-folder',
    'download:pause',
    'download:start',
    // 📥 Item 12: reconciliação dos recebidos do celular. Sem estes canais um
    // 'transfer:received' perdido num reload deixa o arquivo órfão pra sempre.
    'transfer:pending',
    'transfer:consume',
    'epg:fetch-meuguia',
    'epg:fetch-mitv',
    'epg:get-cached',
    'epg:channel-programs',
    'epg:provider-channel',
    'epg:provider-search',
    'mpv:available',
    'mpv:download-cancel',
    'mpv:download-start',
    'mpv:pause',
    'mpv:play',
    'mpv:resume',
    'mpv:seek',
    'mpv:add-subtitle',
    'mpv:set-aspect',
    'mpv:set-audio-track',
    'mpv:sub-delay',
    'mpv:set-fullscreen',
    'mpv:set-path',
    'mpv:set-subtitle-track',
    'mpv:set-volume',
    'mpv:status',
    'mpv:stop',
    'notify:show',
    'opensubtitles:request',
    'opensubtitles:get-config',
    'opensubtitles:set-config',
    'pip:clickThrough',
    'pip:close',
    'pip:close-and-get',
    'pip:expand',
    'pip:get-display-config',
    'pip:getNextEpisode',
    'pip:open',
    'pip:set-display',
    'playlists:add',
    'playlists:add-m3u',
    'playlists:add-m3u-file',
    'playlists:get-active-id',
    'playlists:import-mobile',
    'playlists:list',
    'playlists:remove',
    'playlists:rename',
    'playlists:switch',
    'playlists:update',
    'security:get-certificate-settings',
    'security:forget-trusted-certificate-domains',
    'shell:open-external',
    'subtitle:open-file',
    'security:set-allow-invalid-provider-certificates',
    'storage:clear-cache',
    'storage:open-area',
    'storage:usage',
    'timeshift:start',
    'timeshift:stop',
    'multiview:open',
    'multiview:close',
    'streams:get-live',
    'system:get-config',
    'system:set-config',
    'streams:get-live-url',
    'streams:get-series',
    'streams:get-series-url',
    'streams:get-timeshift-url',
    'streams:get-vod',
    'streams:get-vod-url',
    'update:auto-install-supported',
    'update:check-now',
    'update:download',
    'update:get-config',
    'update:install',
    'update:set-config',
    'update:skip-version',
    'window:close',
    'window:is-maximized',
    'window:maximize',
    'window:minimize',
])

const sendChannels = new Set([
    'log:renderer',
    'app:language',
    'app:tmdb-key',
    'media:state',
    'pip:control',
    'pip:state',
    'web-remote:guide',
    'web-remote:channel-epg',
    'web-remote:catalog',
    'web-remote:series',
    'web-remote:series-info',
    'web-remote:continue',
    'web-remote:recommended',
    'web-remote:devices',
    'web-remote:cast-result',
    'web-remote:record-result',
    'web-remote:live-results',
    'web-remote:recordings',
    'web-remote:perfil',
    'web-remote:stats',
    'web-remote:schedule-result',
    'web-remote:play-channel-result',
    'web-remote:favorites',
    'web-remote:reminders',
    // 🔄 Item 11: amostra de posição espelhada no celular. Ficou de fora
    // desta lista no #319 — o send lançava dentro do onTimeUpdate do player
    // e derrubava a reprodução (ver preloadChannels.test.ts).
    'web-remote:progress',
    // 🔄 Reconciliação: estado de progresso daqui, pedido pelo celular ao
    // reconectar (o que o PC assistiu enquanto o link estava fora do ar).
    'web-remote:progress-snapshot',
    // ⏺ Contagem de gravações agendadas: sem ela o main nunca segura o app
    // ao fechar a janela com gravação marcada (trayClosePolicy).
    'dvr:schedules-changed',
    // 🎨 Cor de destaque escolhida pelo usuário → página do controle web.
    'app:accent',
])

const receiveChannels = new Set([
    'backup:auto-collect',
    'sync:apply-remote',
    'download:progress',
    'media:control',
    'tray:navigate',
    'transfer:received',
    'window:shown',
    'dvr:progress',
    'dvr:stopped',
    'mpv:download-progress',
    'notify:clicked',
    'pip:clickThroughChanged',
    'pip:closed',
    'pip:control',
    'pip:expand',
    'pip:requestNextEpisode',
    'pip:state',
    'update:available',
    'update:checking',
    'update:download-progress',
    'update:downloaded',
    'update:error',
    'update:install-deferred',
    'update:not-available',
])

const dynamicSendChannels = [/^pip:nextEpisodeResponse:\d+$/]
const listeners = new Map<IpcListener, IpcListener>()

const isAllowed = (channel: string, allowedChannels: Set<string>, dynamicChannels: RegExp[] = []) =>
    allowedChannels.has(channel) || dynamicChannels.some((pattern) => pattern.test(channel))

const assertAllowed = (channel: string, allowedChannels: Set<string>, dynamicChannels: RegExp[] = []) => {
    if (!isAllowed(channel, allowedChannels, dynamicChannels)) {
        throw new Error(`Blocked IPC channel: ${channel}`)
    }
}

contextBridge.exposeInMainWorld('ipcRenderer', {
    on(channel: string, listener: IpcListener) {
        assertAllowed(channel, receiveChannels)
        // Nao repassa o 'event' real: event.sender e o ipcRenderer inteiro e furaria a lista de canais.
        const wrappedListener: IpcListener = (_event, ...args) => listener({} as IpcRendererEvent, ...args)
        listeners.set(listener, wrappedListener)
        ipcRenderer.on(channel, wrappedListener)
    },
    off(channel: string, listener: IpcListener) {
        assertAllowed(channel, receiveChannels)
        const wrappedListener = listeners.get(listener)
        if (wrappedListener) {
            ipcRenderer.off(channel, wrappedListener)
            listeners.delete(listener)
        }
    },
    send(channel: string, ...args: unknown[]) {
        assertAllowed(channel, sendChannels, dynamicSendChannels)
        ipcRenderer.send(channel, ...args)
    },
    invoke(channel: string, data?: unknown) {
        assertAllowed(channel, invokeChannels)
        return ipcRenderer.invoke(channel, data)
    },
})
