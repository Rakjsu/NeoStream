import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MultiView } from '../components/MultiView';
import { favoritesService } from '../services/favoritesService';
import { isLiveChannelVisible } from '../services/contentGate';
import { estadoDoPortao } from '../services/checagemDoClique';
import { carregarPortaoDeCanais } from '../services/portaoDeCanais';
import { profileService } from '../services/profileService';

/**
 * 🖥️ Item 17: multi-view destacado em janela própria (rota /multiview).
 * Carrega os canais direto do main e fecha a JANELA no ✕ — o mosaico fica
 * independente do app principal (dá pra assistir TV numa tela e navegar na outra).
 */
export default function MultiViewWindow() {
    const location = useLocation();
    const params = new URLSearchParams(location.search);
    const initial = params.get('initial') ?? undefined;
    // Sessão destravada por PIN na janela principal, no momento de destacar.
    const liberado = params.get('liberado') === '1';
    const [channels, setChannels] = useState<{ id: string | number; name: string; logo?: string; favorite?: boolean }[] | null>(null);

    useEffect(() => {
        let cancelled = false;
        // 🔒 Esta janela é uma rota própria: não passa pela grade da TV ao vivo e
        // listava o catálogo cru. O portão carrega junto com os canais; se não
        // carregar (categorias fora do ar), a lista fica VAZIA em vez de abrir
        // tudo. Com o filtro desligado o portão nem consulta o provedor.
        const estado = estadoDoPortao(profileService.getActiveProfile()?.isKids === true);
        const portao = carregarPortaoDeCanais({ ...estado, sessionUnlocked: estado.sessionUnlocked || liberado });
        void Promise.all([window.ipcRenderer.invoke('streams:get-live', {}), portao])
            .then(([res, gate]: [{ success?: boolean; data?: { stream_id: number | string; name: string; stream_icon?: string; category_id?: unknown }[] }, Awaited<typeof portao>]) => {
                if (cancelled) return;
                const favoriteIds = new Set(favoritesService.getAll()
                    .filter(f => (f.type as string) === 'channel').map(f => f.id));
                setChannels((res?.data ?? [])
                    .filter(s => isLiveChannelVisible({ streamId: String(s.stream_id), categoryId: String(s.category_id ?? '') }, gate))
                    .map(s => ({
                    id: s.stream_id,
                    name: s.name,
                    logo: s.stream_icon,
                    favorite: favoriteIds.has(String(s.stream_id))
                })));
            })
            .catch(() => { if (!cancelled) setChannels([]); });
        return () => { cancelled = true; };
    }, [liberado]);

    if (!channels) {
        return <div style={{ position: 'fixed', inset: 0, background: '#0f0f1e' }} />;
    }
    return <MultiView channels={channels} initialChannelId={initial} onClose={() => window.close()} />;
}
