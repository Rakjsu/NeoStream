import { useCallback, useState } from 'react';
import { watchProgressService } from '../services/watchProgressService';
import { movieProgressService } from '../services/movieProgressService';

/** Acima disso o episódio conta como "já visto": toca do início sem perguntar. */
export const LIMIAR_EPISODIO_VISTO = 95;
/** Abaixo disso (segundos) não vale perguntar se quer retomar. */
export const MINIMO_PARA_RETOMAR = 10;

export interface PlayTarget {
    id: string;
    type: 'series' | 'movie';
    name: string;
    season?: number;
    episode?: number;
    resumeTime?: number;
}

export interface PendingPlay {
    id: string;
    type: 'series' | 'movie';
    name: string;
    season?: number;
    episode?: number;
    currentTime: number;
    duration: number;
}

export type DecisaoDeReproducao =
    | { acao: 'perguntar'; pendente: PendingPlay }
    | { acao: 'tocar'; conteudo: PlayTarget };

interface Selecionado {
    id: string;
    type: 'series' | 'movie';
    name: string;
}

/**
 * Regra única de "retomar ou tocar" da ficha (Favoritos, Ver depois e Home):
 * - série com progresso entre 10 s e 95 % -> pergunta se quer retomar;
 * - série sem progresso (ou quase no fim) -> toca do início;
 * - filme -> toca direto, já na posição salva.
 */
export function decidirReproducao(selecionado: Selecionado, season?: number, episode?: number): DecisaoDeReproducao {
    if (selecionado.type === 'series') {
        const progress = watchProgressService.getEpisodeProgress(selecionado.id, season || 1, episode || 1);
        const percent = progress ? Math.round((progress.currentTime / progress.duration) * 100) : 0;

        if (progress && progress.currentTime > MINIMO_PARA_RETOMAR && percent < LIMIAR_EPISODIO_VISTO) {
            return {
                acao: 'perguntar',
                pendente: {
                    id: selecionado.id,
                    type: 'series',
                    name: selecionado.name,
                    season,
                    episode,
                    currentTime: progress.currentTime,
                    duration: progress.duration,
                },
            };
        }
        return {
            acao: 'tocar',
            conteudo: { id: selecionado.id, type: 'series', name: selecionado.name, season, episode },
        };
    }

    const movieProgress = movieProgressService.getMoviePositionById(selecionado.id);
    return {
        acao: 'tocar',
        conteudo: {
            id: selecionado.id,
            type: 'movie',
            name: selecionado.name,
            resumeTime: movieProgress?.currentTime || 0,
        },
    };
}

/** Estado e ações do fluxo "ficha -> (pergunta de retomada) -> player". */
export function usePlayFlow<T extends PlayTarget = PlayTarget>() {
    const [playingContent, setPlayingContent] = useState<T | null>(null);
    const [pendingPlay, setPendingPlay] = useState<PendingPlay | null>(null);

    /** Abre a pergunta de retomada ou já toca; quem chama fecha a ficha. */
    const aoTocar = useCallback((selecionado: Selecionado, season?: number, episode?: number) => {
        const decisao = decidirReproducao(selecionado, season, episode);
        if (decisao.acao === 'perguntar') setPendingPlay(decisao.pendente);
        else setPlayingContent(decisao.conteudo as T);
    }, []);

    const iniciarPendente = useCallback((resumeTime: number) => {
        if (!pendingPlay) return;
        setPlayingContent({
            id: pendingPlay.id, type: pendingPlay.type, name: pendingPlay.name,
            season: pendingPlay.season, episode: pendingPlay.episode, resumeTime,
        } as T);
        setPendingPlay(null);
    }, [pendingPlay]);

    const retomar = useCallback(() => iniciarPendente(pendingPlay?.currentTime ?? 0), [iniciarPendente, pendingPlay]);
    const recomecar = useCallback(() => iniciarPendente(0), [iniciarPendente]);
    const cancelar = useCallback(() => setPendingPlay(null), []);

    return { playingContent, setPlayingContent, pendingPlay, aoTocar, retomar, recomecar, cancelar };
}
