import { useCallback, useEffect, useMemo, useState } from 'react';
import { contentKeysOf, isContentGateOff, toCategoryIds, type ContentGateState } from '../services/contentGate';
import { avisoDeBloqueio, checarClique, estadoDoPortao, type TipoDeTitulo } from '../services/checagemDoClique';
import { carregarPortaoDoCatalogo, type FiltroDoCatalogo } from '../services/portaoDoCatalogo';
import { profileService } from '../services/profileService';
import { useLanguage } from '../services/languageService';
import { asList } from '../utils/catalogPayload';
import { useFlashMessage } from './useFlashMessage';

/**
 * 🔒 O portão parental/infantil das listas SALVAS (Favoritos, Ver depois, Fila,
 * Histórico).
 *
 * Essas listas guardam só id, nome e capa: a categoria — que é o que diz se o
 * título é adulto — está no catálogo. Sem consultá-lo, o que entrou na lista
 * antes de o filtro ligar continuava visível e tocando. Título que não está
 * mais no catálogo não tem como ser julgado (nem tocado): fica de fora.
 *
 * Com o portão desligado nada é carregado e tudo passa.
 */

interface Entrada { name: string; categoryIds: string[] }

export interface PortaoDasListas {
    /** false só enquanto o portão carrega: a tela espera em vez de dizer "lista vazia". */
    pronto: boolean;
    /**
     * Há filtro valendo? Quem apaga em massa ("limpar tudo") só apaga o que a
     * pessoa está vendo: o que o filtro esconde não é dela para limpar.
     */
    filtrando: boolean;
    /** O perfil pode VER este título na lista? */
    podeVer: (tipo: TipoDeTitulo, id: string | number, nome: string) => boolean;
    /**
     * Clique para abrir/tocar: a mesma checagem das grades (consulta a
     * classificação na hora). Liberado, chama `aoLiberar` (na hora, com o
     * portão desligado); barrado, avisa e tira o título da lista.
     */
    aoClicar: (tipo: TipoDeTitulo, nome: string, aoLiberar: () => void) => void;
    /** Aviso de bloqueio para o `KidsBlockToast`, ou null. */
    aviso: string | null;
}

const CATALOGO: Record<TipoDeTitulo, { canal: string; id: 'stream_id' | 'series_id' }> = {
    movie: { canal: 'streams:get-vod', id: 'stream_id' },
    series: { canal: 'streams:get-series', id: 'series_id' },
};

async function indexarCatalogo(tipo: TipoDeTitulo): Promise<Map<string, Entrada>> {
    const { canal, id } = CATALOGO[tipo];
    const res = await window.ipcRenderer.invoke(canal) as { success?: boolean; data?: unknown } | null;
    if (!res?.success) throw new Error(`${canal} falhou`);
    return new Map(asList<Record<string, unknown>>(res.data).map(item => [
        String(item[id] ?? ''),
        { name: String(item.name ?? ''), categoryIds: toCategoryIds(item.category_id) },
    ]));
}

export function usePortaoDasListas(): PortaoDasListas {
    const { t } = useLanguage();
    const isKidsProfile = profileService.getActiveProfile()?.isKids || false;
    const estado = useMemo<ContentGateState>(() => estadoDoPortao(isKidsProfile), [isKidsProfile]);
    const desligado = isContentGateOff(estado);

    const [carga, setCarga] = useState<{ filtro: FiltroDoCatalogo; catalogo: Record<TipoDeTitulo, Map<string, Entrada>> } | 'falhou' | null>(null);
    // Barrados no clique desta visita: a classificação acabou de chegar.
    const [barrados, setBarrados] = useState<ReadonlySet<string>>(new Set());
    const { message: aviso, show: avisar } = useFlashMessage(3000);

    useEffect(() => {
        if (desligado) return;
        let cancelado = false;
        Promise.all([carregarPortaoDoCatalogo(estado), indexarCatalogo('movie'), indexarCatalogo('series')])
            .then(([filtro, movie, series]) => { if (!cancelado) setCarga({ filtro, catalogo: { movie, series } }); })
            // Falha FECHADA: não saber o que é adulto não é liberar.
            .catch(() => { if (!cancelado) setCarga('falhou'); });
        return () => { cancelado = true; };
    }, [desligado, estado]);

    const podeVer = useCallback((tipo: TipoDeTitulo, id: string | number, nome: string): boolean => {
        if (desligado) return true;
        if (!carga || carga === 'falhou') return false;
        const entrada = carga.catalogo[tipo].get(String(id));
        if (!entrada) return false;
        if (contentKeysOf(entrada.name).some(chave => barrados.has(`${tipo}_${chave}`))) return false;
        // Julga pelo nome do catálogo E pelo que ficou salvo na lista.
        return carga.filtro({ kind: tipo, name: entrada.name, categoryIds: entrada.categoryIds })
            && (nome === '' || nome === entrada.name || carga.filtro({ kind: tipo, name: nome, categoryIds: entrada.categoryIds }));
    }, [desligado, carga, barrados]);

    const aoClicar = useCallback((tipo: TipoDeTitulo, nome: string, aoLiberar: () => void): void => {
        // Relido no clique: o parental pode ter sido destravado depois de montar.
        const agora = estadoDoPortao(isKidsProfile);
        if (isContentGateOff(agora)) { aoLiberar(); return; }
        void checarClique(tipo, nome, agora).then(veredicto => {
            if (veredicto.pode) { aoLiberar(); return; }
            avisar(avisoDeBloqueio(t, nome, veredicto));
            // Só sai da lista o que foi JULGADO impróprio; sem classificação
            // (ou com a consulta falhando) barra agora e continua lá.
            if (veredicto.certification || veredicto.escondeu) {
                setBarrados(antes => new Set([...antes, ...contentKeysOf(nome).map(chave => `${tipo}_${chave}`)]));
            }
        });
    }, [isKidsProfile, avisar, t]);

    return { pronto: desligado || carga !== null, filtrando: !desligado, podeVer, aoClicar, aviso };
}
