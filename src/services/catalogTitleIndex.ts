/**
 * Índice título→id do catálogo (filmes e séries), em cache de módulo.
 *
 * A ficha usa esse índice só pra saber quais "Parecidos" e quais títulos da
 * filmografia EXISTEM no app. O índice morava em estado do ContentDetailModal,
 * e o modal é montado/desmontado a cada abertura (VOD, Séries, Home, Favoritos
 * e Ver depois montam `<ContentDetailModal>` dentro de um `{selecionado && …}`),
 * então cada ficha com seções TMDB refazia os dois invokes: as duas listas
 * inteiras (dezenas de milhares de itens num provedor real) reserializadas do
 * main pro renderer, só pra montar dois Maps iguais aos da ficha anterior.
 *
 * Mesmo desenho do `sessionCache` do GlobalSearch: uma busca por sessão,
 * invalidada no CATALOG_REFRESH_EVENT. Trocar de playlist não precisa de
 * invalidação — `playlistService.reloadIntoDashboard` recarrega o renderer
 * inteiro, e o módulo morre junto.
 */
import { normalizarTituloDoProvedor } from './personSearchHelpers';
import { CATALOG_REFRESH_EVENT } from './catalogRefreshService';
import type { FiltroDoCatalogo } from './portaoDoCatalogo';

export interface CatalogTitleIndex {
    vod: Map<string, string>;
    series: Map<string, string>;
    /**
     * Só no índice FILTRADO pelo portão: o provedor tem filmes, mesmo que o
     * perfil não possa ver nenhum. Sem isto, "tudo escondido" parecia "provedor
     * fora do ar" e a franquia não marcava as partes como fora do catálogo.
     */
    vodConhecido?: boolean;
}

let sessionCache: CatalogTitleIndex | null = null;
let sessionCachePromise: Promise<CatalogTitleIndex> | null = null;
// Sobe a cada refresh/reset: uma busca que comecou antes nao grava o indice velho.
let geracao = 0;
// Linhas cruas (id, nome, categorias) para o índice FILTRADO. Só são guardadas
// quando alguém pede o filtrado (portão ligado): quem não usa filtro não paga.
let linhasDaSessao: Promise<LinhasDoCatalogo> | null = null;

// Refresh periódico do catálogo (catalogRefreshService): larga o cache pra
// próxima ficha remontar o índice.
if (typeof window !== 'undefined') {
    window.addEventListener(CATALOG_REFRESH_EVENT, () => { geracao++; sessionCache = null; sessionCachePromise = null; linhasDaSessao = null; });
}

/** Só pros testes: zera o cache de módulo entre casos. */
export function resetCatalogTitleIndex(): void { geracao++; sessionCache = null; sessionCachePromise = null; linhasDaSessao = null; }

interface LinhaDoCatalogo {
    stream_id?: number | string;
    series_id?: number | string;
    name?: string;
    category_id?: string | string[] | null;
    /** Título normalizado, já calculado (só nas linhas guardadas para o filtrado). */
    chave?: string;
}
interface LinhasDoCatalogo { vod: LinhaDoCatalogo[]; series: LinhaDoCatalogo[]; }

function montarIndice(linhas: LinhaDoCatalogo[] | undefined, campo: 'stream_id' | 'series_id'): Map<string, string> {
    const index = new Map<string, string>();
    for (const linha of linhas ?? []) {
        const id = linha[campo];
        if (id === undefined || !linha.name) continue;
        const chave = linha.chave ?? normalizarTituloDoProvedor(linha.name);
        // Provedor repete o mesmo filme com sufixos ([DUB], 4K…): o primeiro id
        // vence, que é o que a ficha já fazia.
        if (chave && !index.has(chave)) index.set(chave, String(id));
    }
    return index;
}

/** Índice da sessão; busca o catálogo no máximo uma vez. */
export function getCatalogTitleIndex(): Promise<CatalogTitleIndex> {
    if (sessionCache) return Promise.resolve(sessionCache);
    if (!sessionCachePromise) {
        const minhaGeracao = geracao;
        sessionCachePromise = (async () => {
            const [vodRes, seriesRes] = await Promise.all([
                window.ipcRenderer.invoke('streams:get-vod').catch(() => null),
                window.ipcRenderer.invoke('streams:get-series').catch(() => null),
            ]) as [{ data?: LinhaDoCatalogo[] } | null, { data?: LinhaDoCatalogo[] } | null];
            const index: CatalogTitleIndex = {
                vod: montarIndice(vodRes?.data, 'stream_id'),
                series: montarIndice(seriesRes?.data, 'series_id'),
            };
            // Só vira cache de sessão o que veio com conteúdo: provedor fora do
            // ar devolve `success:false` sem `data`, e cachear esse vazio tirava
            // "Parecidos" do resto da sessão — antes cada ficha tentava de novo.
            // Se o catalogo foi atualizado no meio da busca, o resultado e velho: nao grava.
            if (minhaGeracao === geracao) {
                if (index.vod.size > 0 || index.series.size > 0) sessionCache = index;
                else sessionCachePromise = null;
            }
            return index;
        })().catch(err => {
            // Deixa a próxima ficha tentar em vez de cachear a falha.
            if (minhaGeracao === geracao) sessionCachePromise = null;
            throw err;
        });
    }
    return sessionCachePromise;
}

/**
 * 🔒 Índice só com o que o PORTÃO deixa este perfil ver (infantil/parental).
 *
 * O índice acima conhece título e id, não categoria: a ficha cruzava
 * "Parecidos", filmografia e franquia com ele e desenhava capa e botão para um
 * título que a grade esconde. Aqui o filtro (carregarPortaoDoCatalogo) corta
 * as linhas ANTES de montar o Map, então um título escondido não ocupa a vaga
 * de uma versão visível do mesmo nome. Vale só com portão ligado; sem ele use
 * `getCatalogTitleIndex`, que não guarda linha nenhuma.
 */
export async function getCatalogTitleIndexFiltrado(filtro: FiltroDoCatalogo): Promise<CatalogTitleIndex> {
    if (!linhasDaSessao) {
        const minhaGeracao = geracao;
        const busca: Promise<LinhasDoCatalogo> = (async () => {
            const [vodRes, seriesRes] = await Promise.all([
                window.ipcRenderer.invoke('streams:get-vod').catch(() => null),
                window.ipcRenderer.invoke('streams:get-series').catch(() => null),
            ]) as [{ data?: LinhaDoCatalogo[] } | null, { data?: LinhaDoCatalogo[] } | null];
            // Só o que o índice usa: a linha do provedor inteira ficaria na
            // memória até o próximo refresh. O título já sai normalizado: são
            // ~10 regex por linha, e o índice filtrado é montado a cada ficha.
            const enxugar = (linhas: LinhaDoCatalogo[] | undefined): LinhaDoCatalogo[] =>
                (linhas ?? []).map(({ stream_id, series_id, name, category_id }) => ({
                    stream_id, series_id, name, category_id, chave: name ? normalizarTituloDoProvedor(name) : '',
                }));
            return { vod: enxugar(vodRes?.data), series: enxugar(seriesRes?.data) };
        })();
        linhasDaSessao = busca;
        // Falha (ou catálogo vazio) não vira cache: a próxima ficha tenta de novo.
        void busca.then(l => {
            if (l.vod.length === 0 && l.series.length === 0 && minhaGeracao === geracao && linhasDaSessao === busca) linhasDaSessao = null;
        }, () => { if (linhasDaSessao === busca) linhasDaSessao = null; });
    }
    const linhas = await linhasDaSessao;
    const so = (lista: LinhaDoCatalogo[], kind: 'movie' | 'series') => lista.filter(l => filtro({
        kind,
        name: l.name ?? '',
        categoryIds: Array.isArray(l.category_id) ? l.category_id.map(String) : l.category_id == null ? [] : [String(l.category_id)],
    }));
    return {
        vod: montarIndice(so(linhas.vod, 'movie'), 'stream_id'),
        series: montarIndice(so(linhas.series, 'series'), 'series_id'),
        vodConhecido: linhas.vod.length > 0,
    };
}
