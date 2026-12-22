/**
 * 🔒 Carrega o portão da TV ao vivo para quem lista ou toca canal FORA da tela
 * dela (janela de múltiplos canais, busca, celular). As regras são puras e
 * moram no contentGate (`montarPortaoDeCanais`, `isLiveChannelVisible`).
 */
import { asList } from '../utils/catalogPayload';
import { montarPortaoDeCanais, shouldBlockAdultCategories, type ContentGateState, type PortaoDeCanais } from './contentGate';
import { profileService } from './profileService';

/**
 * LANÇA quando o provedor não diz as categorias: sem elas não dá para saber o
 * que é adulto (nem o que é infantil), e quem chama tem de FECHAR.
 */
export async function carregarPortaoDeCanais(estado: ContentGateState): Promise<PortaoDeCanais> {
    // Parental sem bloqueio de categoria não olha categoria de canal: pedir a
    // lista (e fechar se ela falhar) seria esconder canal à toa.
    if (!shouldBlockAdultCategories(estado)) return montarPortaoDeCanais([], estado, new Set());
    const resultado = await window.ipcRenderer.invoke('categories:get-live') as { success?: boolean; data?: unknown } | null;
    if (!resultado?.success) throw new Error('categories:get-live falhou');
    return montarPortaoDeCanais(
        asList<{ category_id?: unknown; category_name?: unknown }>(resultado.data),
        estado,
        profileService.getKidsAllowedChannelIds()
    );
}
