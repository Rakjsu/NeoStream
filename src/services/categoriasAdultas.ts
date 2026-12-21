import { asList } from '../utils/catalogPayload';
import { isCategoryNameBlocked } from './contentGate';

export type TipoDeCategoria = 'movie' | 'series';

const CANAL_DE_CATEGORIAS: Record<TipoDeCategoria, string> = {
    movie: 'categories:get-vod',
    series: 'categories:get-series',
};

/**
 * Ids (sempre TEXTO) das categorias adultas de um tipo. Unica copia da logica:
 * a Home e as grades de Filmes/Series usam esta mesma funcao.
 *
 * LANCA quando o provedor nao responde direito. Quem chama decide o que fazer;
 * nos portoes parental/infantil o certo e FECHAR (nao saber != liberar).
 */
export async function categoriasAdultas(tipo: TipoDeCategoria): Promise<Set<string>> {
    const resultado = await window.ipcRenderer.invoke(CANAL_DE_CATEGORIAS[tipo]) as {
        success?: boolean;
        data?: unknown;
    };
    if (!resultado?.success) throw new Error(`${CANAL_DE_CATEGORIAS[tipo]} falhou`);
    const bloqueadas = new Set<string>();
    asList<{ category_id: string | number; category_name: string }>(resultado.data).forEach(cat => {
        if (isCategoryNameBlocked(cat.category_name)) bloqueadas.add(String(cat.category_id));
    });
    return bloqueadas;
}
