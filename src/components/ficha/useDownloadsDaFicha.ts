import { useState, useEffect, useRef } from 'react';
import { downloadService } from '../../services/downloadService';
import { useLanguage } from '../../services/languageService';
import type { TMDBSeriesDetails, TMDBMovieDetails } from '../../services/tmdb';
import type { DadosDoConteudo, SeriesInfo, TmdbDetails, DownloadProgressItem, EstadoDoBotaoBaixar } from './fichaCompartilhado';

/**
 * 📂 Episódios já pedidos que ainda não chegaram à fila do downloadService
 * (a URL ainda está sendo resolvida, ou o "Baixar temporada" ainda não chegou
 * neles). Sem isto o seletor reaberto no meio da temporada oferecia de novo o
 * que já estava a caminho — e o segundo clique enfileirava o mesmo episódio
 * duas vezes (D190). Fica no MÓDULO, não num ref: o pedido da temporada
 * sobrevive a fechar e reabrir a ficha, e a ficha reaberta é outra instância.
 */
const episodiosACaminho = new Set<string>();
const chaveDoEpisodio = (serie: string, temporada: number, episodio: number) =>
    JSON.stringify([serie, temporada, episodio]);
/**
 * Folga entre um episódio e o próximo no "Baixar temporada". Não tirar sem
 * antes consertar o `generateId` do downloadService (nome + Date.now(), sem
 * temporada/episódio): dois episódios no mesmo milissegundo colidem e o
 * segundo é descartado calado.
 */
const INTERVALO_DA_TEMPORADA_MS = 2000;

interface Parametros {
    isOpen: boolean;
    contentId: string;
    contentType: 'series' | 'movie';
    contentData: DadosDoConteudo;
    tmdbData: TMDBSeriesDetails | TMDBMovieDetails | null;
    seriesInfo: SeriesInfo | null;
    avisar: (msg: string) => void;
}

/** Botão "Baixar" do filme, seletor de episódios e "Baixar temporada" da ficha. */
export function useDownloadsDaFicha({ isOpen, contentId, contentType, contentData, tmdbData, seriesInfo, avisar }: Parametros) {
    const { t } = useLanguage();
    const [downloadStatus, setDownloadStatus] = useState<EstadoDoBotaoBaixar>('idle');
    const [downloadProgress, setDownloadProgress] = useState(0);
    const [showDownloadModal, setShowDownloadModal] = useState(false);
    // 🧹 Quem solta os ouvintes de cada download que o botão "Baixar" está
    // acompanhando. Eles viviam pra sempre: cada clique somava ouvintes no
    // emitter do serviço, e ninguém dava off. Multiplicava o trabalho de TODO
    // evento de progresso do app, não só o deste modal.
    const soltaresDoDownloadRef = useRef<Array<() => void>>([]);

    // Estado inicial do botão "Baixar". `isMovieInQueue` também é verdade
    // para pendente/pausado/baixando — só `isDownloaded` vira "Baixado" (D188).
    useEffect(() => {
        if (!isOpen) return;
        const status: EstadoDoBotaoBaixar = contentType !== 'movie'
            ? 'idle'
            : downloadService.isDownloaded(contentData.name, 'movie')
                ? 'completed'
                : downloadService.isMovieInQueue(contentData.name) ? 'queued' : 'idle';
        queueMicrotask(() => setDownloadStatus(status));
        // O download acompanhado é DESTE título. Trocar de versão na mesma
        // ficha (onSelectVersion) ou fechá-la solta os ouvintes — senão o fim
        // do download de uma versão pintava "Baixado" no botão da outra.
        return () => {
            [...soltaresDoDownloadRef.current].forEach(soltar => soltar());
        };
    }, [isOpen, contentData.name, contentType]);

    /**
     * 📥 Acompanha no botão "Baixar" o download de filme que ele acabou de
     * pedir (D188). O progresso vira "⏳ X%" e TODO fim tira o botão do
     * percentual e solta os ouvintes: concluído → "Baixado"; falhou → "Baixar"
     * de novo, com aviso; pausado → "Na fila"; cancelado ou excluído na tela
     * de Downloads → "Baixar". Antes só 'progress' e 'completed' eram ouvidos,
     * e o botão ficava parado no último percentual para sempre.
     */
    const acompanharDownload = (downloadId: string) => {
        const ouvintes: Array<[string, (item: DownloadProgressItem) => void]> = [];
        const soltar = () => {
            ouvintes.forEach(([evento, ouvinte]) => downloadService.off(evento, ouvinte));
            soltaresDoDownloadRef.current = soltaresDoDownloadRef.current.filter(s => s !== soltar);
        };
        const ouvir = (evento: string, reagir: (item: DownloadProgressItem) => void) => {
            const ouvinte = (item: DownloadProgressItem) => { if (item.id === downloadId) reagir(item); };
            downloadService.on(evento, ouvinte);
            ouvintes.push([evento, ouvinte]);
        };
        const terminar = (status: EstadoDoBotaoBaixar) => { setDownloadStatus(status); soltar(); };
        ouvir('progress', item => setDownloadProgress(item.progress));
        ouvir('completed', () => terminar('completed'));
        ouvir('error', () => { terminar('idle'); avisar(t('contentModal', 'downloadFailed')); });
        ouvir('paused', () => terminar('queued'));
        ouvir('cancelled', () => terminar('idle'));
        ouvir('deleted', () => terminar('idle'));
        soltaresDoDownloadRef.current.push(soltar);
    };

    /** Na fila do serviço OU já pedido e a caminho dela (D190). */
    const episodioJaPedido = (seasonNum: number, episodeNum: number) =>
        downloadService.isEpisodeInQueue(contentData.name, seasonNum, episodeNum)
        || episodiosACaminho.has(chaveDoEpisodio(contentData.name, seasonNum, episodeNum));

    /**
     * Resolve a URL e põe UM episódio na fila. Não mexe na tela: o "Baixar
     * temporada" chama isto de episódio em episódio, inclusive depois de a
     * ficha fechar. Devolve se o episódio entrou na fila; nunca rejeita.
     */
    const enfileirarEpisodio = async (seasonNum: number, episodeNum: number): Promise<boolean> => {
        const episodeData = seriesInfo?.episodes?.[seasonNum]?.find(
            (ep) => Number(ep.episode_num) === episodeNum
        );
        if (!episodeData) return false;
        try {
            const result = await window.ipcRenderer.invoke('streams:get-series-url', {
                streamId: episodeData.id,
                container: episodeData.container_extension || 'mp4'
            }) as { success?: boolean; url?: string; error?: string } | undefined;

            // `success:false` não cai no catch: sem este ramo o pedido sumia calado.
            if (!result?.success || !result.url) {
                console.warn('Download: URL do episódio não resolveu:', result?.error);
                return false;
            }

            await downloadService.addDownload(
                contentData.name,
                'episode',
                result.url,
                contentData.cover,
                {
                    seriesName: contentData.name,
                    season: seasonNum,
                    episode: episodeNum
                },
                {
                    plot: (tmdbData as TmdbDetails | null)?.overview || contentData.plot,
                    rating: contentData.rating || (tmdbData as TmdbDetails | null)?.vote_average?.toFixed(1),
                    year: (contentData.release_date != null ? String(contentData.release_date).split('-')[0] : undefined),
                    genres: (tmdbData as TmdbDetails | null)?.genres?.map((g) => g.name)
                }
            );
            return true;
        } catch (err) {
            console.error('Download error:', err);
            return false;
        }
    };

    const downloadSingleEpisode = async (seasonNum: number, episodeNum: number) => {
        // O botão "Baixar" da série NÃO muda de estado aqui (D188): ele é só a
        // porta do seletor. Preso no primeiro episódio ("baixando" desabilitava,
        // "concluído" fazia o clique voltar sem abrir), obrigava a fechar e
        // reabrir a ficha para pedir o segundo. O seletor já mostra o que está
        // na fila e o que está a caminho dela (episodioJaPedido).
        setShowDownloadModal(false);
        if (episodioJaPedido(seasonNum, episodeNum)) return;

        const chave = chaveDoEpisodio(contentData.name, seasonNum, episodeNum);
        episodiosACaminho.add(chave);
        const entrou = await enfileirarEpisodio(seasonNum, episodeNum);
        episodiosACaminho.delete(chave);
        avisar(t('contentModal', entrou ? 'downloadQueued' : 'downloadFailed'));
    };

    /**
     * 📂 "Baixar temporada": põe os episódios na fila um depois do outro, com
     * folga entre eles (D190). É UM laço, não uma cascata de setTimeout que
     * chamava o clique avulso: cada volta dela fechava o seletor (quem o
     * reabria via-o sumir de 2 em 2 s) e trocava o aviso. Todos os episódios
     * pedidos ficam "a caminho" desde o clique, então o seletor reaberto não
     * os oferece de novo; o que falha sai na hora e volta a ser oferecido.
     * Fechar a ficha NÃO cancela: a pessoa pediu a temporada inteira.
     * `pedidos` vem do seletor, já sem o que está na fila ou a caminho.
     */
    const baixarTemporada = async (seasonNum: number, pedidos: number[]) => {
        setShowDownloadModal(false);
        const nome = contentData.name;
        const chaves = pedidos.map((ep) => chaveDoEpisodio(nome, seasonNum, ep));
        chaves.forEach((chave) => episodiosACaminho.add(chave));
        let entraram = 0;
        let falharam = 0;
        for (let i = 0; i < pedidos.length; i++) {
            if (i > 0) await new Promise<void>((resolve) => setTimeout(resolve, INTERVALO_DA_TEMPORADA_MS));
            // Pode ter entrado na fila por outro caminho enquanto esperava
            // (ex.: retomado na tela de Downloads com a ficha já fechada).
            const entrou = downloadService.isEpisodeInQueue(nome, seasonNum, pedidos[i])
                || await enfileirarEpisodio(seasonNum, pedidos[i]);
            episodiosACaminho.delete(chaves[i]);
            if (!entrou) falharam++;
            else if (++entraram === 1) avisar(t('contentModal', 'downloadQueued'));
        }
        if (falharam > 0) avisar(t('contentModal', 'downloadFailed'));
    };

    /** Clique do botão "Baixar": série abre o seletor; filme pede a URL e acompanha. */
    const aoClicarEmBaixar = async () => {
        const tmdbDetails = tmdbData as TmdbDetails | null;
        // Série: o botão é a porta do seletor de
        // episódios e SEMPRE abre (D188).
        if (contentType === 'series') {
            setShowDownloadModal(true);
            return;
        }
        // Filme baixado, na fila ou baixando: nada a pedir.
        if (downloadStatus !== 'idle') return;

        setDownloadStatus('downloading');
        setDownloadProgress(0);
        try {
            const result = await window.ipcRenderer.invoke('streams:get-vod-url', {
                streamId: contentId,
                container: contentData.container_extension || 'mp4'
            }) as { success?: boolean; url?: string; error?: string } | undefined;

            // `success:false` (sem login, filme fora da lista,
            // portal recusando) não cai no catch: sem este ramo
            // o botão ficava em "⏳ 0%", desabilitado, para sempre.
            if (!result?.success || !result.url) {
                console.warn('Download: URL do filme não resolveu:', result?.error);
                setDownloadStatus('idle');
                avisar(t('contentModal', 'downloadFailed'));
                return;
            }

            const download = await downloadService.addDownload(
                contentData.name,
                'movie',
                result.url,
                contentData.cover,
                undefined,
                {
                    plot: tmdbDetails?.overview || contentData.plot,
                    rating: contentData.rating || tmdbDetails?.vote_average?.toFixed(1),
                    year: (contentData.release_date != null ? String(contentData.release_date).split('-')[0] : undefined) || tmdbDetails?.release_date?.split('-')[0],
                    genres: tmdbDetails?.genres?.map((g) => g.name)
                }
            );
            acompanharDownload(download.id);
        } catch (err) {
            console.error('Download error:', err);
            setDownloadStatus('idle');
            avisar(t('contentModal', 'downloadFailed'));
        }
    };

    return {
        downloadStatus,
        downloadProgress,
        showDownloadModal,
        setShowDownloadModal,
        episodioJaPedido,
        downloadSingleEpisode,
        baixarTemporada,
        aoClicarEmBaixar,
    };
}
