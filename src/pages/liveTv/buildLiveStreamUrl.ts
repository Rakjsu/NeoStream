import { urlDoCanalAoVivoSemPortal } from '../../services/urlDoCanalAoVivo';
import type { LiveStream } from './types';

// Função de módulo (identidade estável): o efeito de URL do AsyncVideoPlayer lista
// buildStreamUrl nas deps; se ela mudasse a cada render da TV, as recargas rápidas
// cancelariam e reiniciariam o carregamento — no caminho experimental do MPV isso
// montaria e desmontaria o MpvPlayerView (abrir e parar na sequência).
// (Antes: useCallback sem deps dentro da página.)
export async function buildLiveStreamUrl(channel: LiveStream): Promise<string> {
    try {
        const result = await window.ipcRenderer.invoke('auth:get-credentials');

        if (result.success) {
            // M3U carries the play URL on the channel itself; Xtream keeps
            // the classic URL (same rule the favorites probe uses — #D175).
            const semPortal = urlDoCanalAoVivoSemPortal(result.credentials, channel);
            if (semPortal !== null) return semPortal;
            // Stalker portals: direct_source carries the raw cmd; the main
            // process resolves it (create_link) into a playable URL.
            const link = await window.ipcRenderer.invoke('stalker:create-link', {
                cmd: channel.direct_source
            }) as { success: boolean; url?: string; error?: string };
            if (link.success && link.url) return link.url;
            throw new Error(link.error || 'Falha ao resolver o canal Stalker');
        }

        throw new Error('Credenciais não encontradas');
    } catch (error) {
        console.error('❌ Error building live stream URL:', error);
        throw error;
    }
}
