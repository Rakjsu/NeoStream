/**
 * 🔒 A checagem do CLIQUE: este perfil pode abrir (ou tocar) este título?
 *
 * O portão de VISIBILIDADE (contentGate) julga pelo que já se sabe: categoria,
 * ocultos e classificação em cache. Um título que ninguém abriu ainda passa por
 * ele. Quem barra esse é a checagem do clique, que consulta a classificação na
 * hora. Ela morava dentro das grades de Filmes/Séries e, com regras mais
 * frouxas, da Home; todo caminho novo até um título (favoritos, busca, celular)
 * nascia sem ela. Regra ÚNICA, aqui; quem abre ou toca um título chama daqui.
 *
 * Falha FECHADA: com filtro valendo, erro na consulta não abre.
 */
import { indexedDBCache } from './indexedDBCache';
import { parentalService } from './parentalService';
import { searchMovieByName, searchSeriesByName } from './tmdb';
import { infantilPodeAbrir } from './liberacaoInfantil';
import { isContentGateOff, isParentalActive, type ContentGateState } from './contentGate';
import { yearOf } from '../utils/catalogFilter';

export type TipoDeTitulo = 'movie' | 'series';

/** Retrato do portão AGORA (o parental pode ter sido destravado no meio da sessão). */
export function estadoDoPortao(isKidsProfile: boolean): ContentGateState {
    const config = parentalService.getConfig();
    return {
        isKidsProfile,
        parentalEnabled: config.enabled,
        blockAdultCategories: config.blockAdultCategories,
        sessionUnlocked: parentalService.isSessionUnlocked(),
    };
}

/**
 * Classificação do título: cache primeiro; sem cache, TMDB (com o ano do nome)
 * e grava no cache. `daTmdb` só é true quando a TMDB respondeu agora.
 */
export async function resolverClassificacao(
    tipo: TipoDeTitulo,
    nome: string
): Promise<{ certification: string | null; daTmdb: boolean }> {
    const guardado = tipo === 'series'
        ? await indexedDBCache.getCachedSeries(nome)
        : await indexedDBCache.getCachedMovie(nome);
    if (guardado) return { certification: guardado.certification, daTmdb: false };

    const ano = yearOf({ name: nome });
    const buscar = tipo === 'series' ? searchSeriesByName : searchMovieByName;
    const achado = await buscar(nome, ano === null ? undefined : String(ano));
    if (!achado) return { certification: null, daTmdb: false };

    const certification = achado.certification || null;
    const generos = achado.genres?.map(g => g.name) || [];
    if (tipo === 'series') await indexedDBCache.setCacheSeries(nome, certification, generos);
    else await indexedDBCache.setCacheMovie(nome, certification, generos);
    return { certification, daTmdb: true };
}

export interface VeredictoDoClique {
    pode: boolean;
    /** Por que não: perfil infantil, parental, ou a consulta falhou. */
    motivo: 'infantil' | 'parental' | 'erro' | null;
    certification: string | null;
    /** A TMDB respondeu agora: quem tem mapa de classificações na tela atualiza. */
    daTmdb: boolean;
    /** O título está (ou acaba de entrar) na lista de ocultos do perfil infantil. */
    escondeu: boolean;
}

/**
 * Pode abrir? Com o portão desligado responde sim sem consultar nada.
 *
 * Infantil: só com classificação infantil ou liberado pelo responsável. Sem
 * classificação bloqueia AGORA e não esconde: esconder é permanente, e sem a
 * chave da TMDB apagaria o catálogo da criança clique a clique.
 * Parental: barra a classificação acima do limite; sem classificação, abre.
 */
export async function checarClique(
    tipo: TipoDeTitulo,
    nome: string,
    estado: ContentGateState
): Promise<VeredictoDoClique> {
    const base = { certification: null, daTmdb: false, escondeu: false };
    if (isContentGateOff(estado)) return { ...base, pode: true, motivo: null };
    try {
        if (estado.isKidsProfile && await indexedDBCache.isItemHidden(tipo, nome)) {
            return { ...base, pode: false, motivo: 'infantil', escondeu: true };
        }
        const { certification, daTmdb } = await resolverClassificacao(tipo, nome);
        if (estado.isKidsProfile) {
            if (await infantilPodeAbrir(tipo, nome, certification)) {
                return { pode: true, motivo: null, certification, daTmdb, escondeu: false };
            }
            if (certification) await indexedDBCache.hideItem(tipo, nome);
            return { pode: false, motivo: 'infantil', certification, daTmdb, escondeu: certification !== null };
        }
        if (isParentalActive(estado) && certification && parentalService.isContentBlocked(certification)) {
            return { pode: false, motivo: 'parental', certification, daTmdb, escondeu: false };
        }
        return { pode: true, motivo: null, certification, daTmdb, escondeu: false };
    } catch (erro) {
        console.error(`[portão] falha ao checar "${tipo}":`, erro);
        return { ...base, pode: false, motivo: 'erro' };
    }
}

/** Frase do aviso de bloqueio, no idioma da tela. */
export function avisoDeBloqueio(
    t: (secao: string, chave: string) => string,
    nome: string,
    veredicto: Pick<VeredictoDoClique, 'motivo' | 'certification'>
): string {
    if (veredicto.motivo === 'parental') {
        return t('home', 'blockedByParental')
            .replace('{name}', () => nome)
            .replace('{rating}', () => veredicto.certification ?? '');
    }
    return `"${nome}" ${t('home', 'notAvailableForProfile')}`;
}
