import { useEffect, useState } from 'react';
import { watchProgressService } from '../../services/watchProgressService';
import { newEpisodesService } from '../../services/newEpisodesService';
import { newEpisodeNotifier } from '../../services/newEpisodeNotifier';
import { favoritesService } from '../../services/favoritesService';
import { descreverItemDaHome } from '../../hooks/useHomeContentGate';
import type { ItemDoPortao } from '../../services/portaoDoCatalogo';
import type { SeriesData, Traduzir } from './types';

/**
 * O portão do perfil para a notificação nativa. `pronto` é false enquanto o
 * portão carrega (e para sempre se a carga falhar): sem ele o `passa` diz "não"
 * para tudo, e notificar/aprender nesse estado ou calaria o perfil ou, depois,
 * soltaria tudo numa rajada.
 */
export interface PortaoDaNotificacao {
    pronto: boolean;
    passa: (item: ItemDoPortao) => boolean;
}

const SEM_PORTAO: PortaoDaNotificacao = { pronto: true, passa: () => true };

/**
 * Followed series with new episodes (provider last_modified bumped since
 * the user last opened them) — feeds the "Novos episódios" row.
 *
 * `updatedSeriesIds` traz TODAS as séries seguidas com episódio novo (a fileira
 * mostra só as 20 mais recentes). É daí que o card do continuar lê o selo
 * "Novo Ep!" — o mesmo cálculo da fileira, sem o corte dela.
 *
 * A fileira e o selo são filtrados no desenho; a notificação NATIVA não passa
 * por ele, então só avisa de série que o perfil pode ver.
 */
export function useNovosEpisodios(allSeries: SeriesData[], refreshTrigger: number, t: Traduzir, portao: PortaoDaNotificacao = SEM_PORTAO) {
    const [updatedSeries, setUpdatedSeries] = useState<SeriesData[]>([]);
    const [updatedSeriesIds, setUpdatedSeriesIds] = useState<Set<string>>(new Set());

    useEffect(() => {
        if (allSeries.length === 0) return;
        queueMicrotask(() => {
            const followed = new Set<string>([
                ...favoritesService.getAll().filter(f => f.type === 'series').map(f => f.id),
                ...watchProgressService.getContinueWatching().keys()
            ]);
            const allUpdated = newEpisodesService.getUpdatedSeries(allSeries, followed);
            const updated = allUpdated.slice(0, 20);
            setUpdatedSeries(updated);
            setUpdatedSeriesIds(new Set(allUpdated.map(u => String(u.series_id))));
            // Opt-in native notification (first computation only primes).
            // Com o portão ainda carregando não prima nem avisa: o efeito roda de
            // novo quando ele chega, e só então a memória da sessão é montada.
            if (!portao.pronto) return;
            newEpisodeNotifier.maybeNotify(
                updated.map(u => ({ id: String(u.series_id), name: u.name })),
                {
                    title: t('home', 'newEpisodes'),
                    one: t('home', 'newEpisodesNotifyOne'),
                    many: t('home', 'newEpisodesNotifyMany')
                },
                id => {
                    const serie = updated.find(u => String(u.series_id) === id);
                    return !!serie && portao.passa(descreverItemDaHome(serie, 'series'));
                }
            );
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- length-only dep, same rationale as the recommendations effect; `portao.pronto` roda de novo quando o portão chega
    }, [allSeries.length, refreshTrigger, portao.pronto]);

    return { updatedSeries, updatedSeriesIds };
}
