/**
 * Regras PURAS de visibilidade de conteúdo (controle parental + perfil
 * infantil).
 *
 * Moram num módulo próprio, e não dentro do hook da grade, porque a grade do
 * desktop NÃO é o único consumidor: o controle web (WebRemoteBridge) manda
 * catálogo pro celular e precisa aplicar exatamente o mesmo gate. Enquanto a
 * regra vivia só no hook, o celular — autenticado com um PIN de 4 dígitos que
 * a criança da casa também tem — recebia o catálogo cru que a tela escondia.
 * Regra nova entra AQUI; quem filtra chama daqui.
 */

import { normalizarChaveDeTitulo } from '../utils/textNormalize';

export const BLOCKED_CATEGORY_PATTERNS = ['adult', 'adulto', '+18', '18+', 'xxx', 'terror', 'horror', 'erotic', 'erótico'];

/** Pure rule: does this category name match the blocked keyword list? */
export function isCategoryNameBlocked(categoryName: string | number | null | undefined): boolean {
    // Provedor que manda número/null como nome de categoria não pode estourar o gate.
    const lowerName = String(categoryName ?? '').toLowerCase();
    return BLOCKED_CATEGORY_PATTERNS.some(p => lowerName.includes(p));
}

/**
 * Categorias de TV ao vivo que o PARENTAL bloqueia. Sem "terror/horror", ao
 * contrário de filmes e séries: um canal de filmes de terror não é conteúdo
 * adulto (é a regra que a TV ao vivo e o Guia sempre usaram).
 */
export const LIVE_BLOCKED_CATEGORY_PATTERNS = ['adult', 'adulto', '+18', '18+', 'xxx', 'erotic', 'erótico'];

/** Na TV ao vivo o perfil infantil é WHITELIST: só estas categorias passam. */
export const KIDS_ALLOWED_CATEGORY_PATTERNS = ['infantil', 'infantis', 'kids', 'criança', '24 horas infantis'];

export function isCategoryNameKidsAllowed(categoryName: string | number | null | undefined): boolean {
    const lowerName = String(categoryName ?? '').toLowerCase();
    return KIDS_ALLOWED_CATEGORY_PATTERNS.some(p => lowerName.includes(p));
}

/** Retrato do gate: perfil ativo + config parental + destranca da sessão. */
export interface ContentGateState {
    isKidsProfile: boolean;
    parentalEnabled: boolean;
    blockAdultCategories: boolean;
    sessionUnlocked: boolean;
}

/** Parental valendo agora: ligado e sessão ainda não destravada com o PIN. */
export function isParentalActive(state: ContentGateState): boolean {
    return state.parentalEnabled && !state.sessionUnlocked;
}

/** Vale montar o conjunto de categorias bloqueadas? */
export function shouldBlockAdultCategories(state: ContentGateState): boolean {
    return state.isKidsProfile || (isParentalActive(state) && state.blockAdultCategories);
}

/** Nada a filtrar: sem perfil infantil e sem parental valendo. */
export function isContentGateOff(state: ContentGateState): boolean {
    return !state.isKidsProfile && !isParentalActive(state);
}

/**
 * `category_id` do Xtream chega número (filme), string ou lista (série).
 * Normalizar num lugar só evita o furo silencioso de comparar 66 com '66' —
 * o item passaria pelo gate por diferença de tipo, não por decisão.
 */
export function toCategoryIds(value: unknown): string[] {
    const list = Array.isArray(value) ? value : [value];
    return list.map(id => (id === null || id === undefined ? '' : String(id)));
}

/** Chave de comparação de título usada pelos caches de classificação. */
export function normalizeContentName(name: string | number | null | undefined): string {
    return normalizarChaveDeTitulo(name);
}

/**
 * Chave ANTIGA (ate a v4.52): so a-z e 0-9, sem tirar o acento antes — "Café"
 * virava "caf" e um titulo sem letra latina virava vazio, misturando titulos
 * diferentes (N135). Continua sendo CONSULTADA para ler o que foi gravado
 * antes (ocultos e classificacoes em cache seguem valendo); nunca gravada.
 */
export function legacyContentKey(name: string | number | null | undefined): string {
    return String(name ?? '').toLowerCase().trim().replace(/[^a-z0-9\s]/gi, '').replace(/\s+/g, ' ');
}

/**
 * Chaves sob as quais o titulo pode estar guardado: a nova e, se diferente e
 * nao vazia, a antiga. A antiga vazia (titulo sem letra latina) e lixo
 * misturado de varios titulos, entao nao entra.
 */
export function contentKeysOf(name: string | number | null | undefined): string[] {
    const texto = String(name ?? '');
    const nova = normalizeContentName(texto);
    const antiga = legacyContentKey(texto);
    return antiga !== '' && antiga !== nova ? [nova, antiga] : [nova];
}

export interface ItemVisibilityInput {
    /** Categorias a que o item pertence (série pode ter mais de uma). */
    categoryIds: string[];
    name: string;
    blockedCategoryIds: ReadonlySet<string>;
    /** Nomes normalizados escondidos do perfil infantil. */
    hiddenNames: ReadonlySet<string>;
    /** Classificação do TMDB em cache, por nome normalizado. */
    cachedRatings: ReadonlyMap<string, string | null>;
    /** `parentalService.isContentBlocked` — injetado pra manter isto puro. */
    isRatingBlocked: (rating: string) => boolean;
    state: ContentGateState;
}

/** Filme/série visível sob o gate (categoria, classificação e ocultos). */
export function isItemVisibleUnderGate(input: ItemVisibilityInput): boolean {
    return criarFiltroDeItens(input)(input.name, input.categoryIds);
}

/**
 * nome → chaves de título, entre um filtro e outro. A conta (acentos + regex)
 * só depende do nome, e com filtro valendo o catálogo inteiro passa por ela a
 * cada ficha aberta e a cada classificação nova. Só enche com portão ligado;
 * o teto solta a memória se o provedor trocar de catálogo muitas vezes.
 */
const chavesPorNome = new Map<string, string[]>();
const TETO_DE_CHAVES = 150_000;

/**
 * Mesma regra de `isItemVisibleUnderGate`, pronta para rodar item a item numa
 * grade: o que não depende do item (parental valendo?) é decidido UMA vez aqui,
 * e a normalização do nome — regex + dois replaces — é memorizada por nome
 * (títulos repetidos, como as versões 4K/FHD/HD, não refazem a conta).
 * `name`/`categoryIds` do input são ignorados: vêm em cada chamada.
 */
export function criarFiltroDeItens(
    base: Omit<ItemVisibilityInput, 'name' | 'categoryIds'> & Partial<Pick<ItemVisibilityInput, 'name' | 'categoryIds'>>,
): (name: string, categoryIds: string[]) => boolean {
    const parentalValendo = isParentalActive(base.state);
    const infantil = base.state.isKidsProfile;
    const bloqueadas = base.blockedCategoryIds;
    const normalizar = (nome: string): string[] => {
        let n = chavesPorNome.get(nome);
        if (n === undefined) {
            n = contentKeysOf(nome);
            if (chavesPorNome.size >= TETO_DE_CHAVES) chavesPorNome.clear();
            chavesPorNome.set(nome, n);
        }
        return n;
    };

    return (name, categoryIds) => {
        if (bloqueadas.size > 0 && categoryIds.some(id => bloqueadas.has(id))) return false;
        if (!parentalValendo && !infantil) return true;

        // Chave nova e antiga: o que foi gravado antes da N135 continua valendo.
        const chaves = normalizar(name);

        if (parentalValendo) {
            for (const chave of chaves) {
                const rating = base.cachedRatings.get(chave);
                if (rating && base.isRatingBlocked(rating)) return false;
            }
        }

        if (infantil && chaves.some(chave => base.hiddenNames.has(chave))) return false;

        return true;
    };
}

/**
 * Canal ao vivo: parental é blacklist de categoria, infantil é whitelist.
 * Whitelist VAZIA não filtra nada — mesmo fallback da TV ao vivo, pra conta
 * cujas categorias não usam nenhuma das palavras infantis não ficar sem canal.
 */
export function isLiveCategoryVisible(categoryId: string, gate: {
    blockedCategoryIds: ReadonlySet<string>;
    /** null = sem whitelist (perfil adulto). */
    allowedCategoryIds: ReadonlySet<string> | null;
}): boolean {
    if (gate.blockedCategoryIds.has(categoryId)) return false;
    const allowed = gate.allowedCategoryIds;
    if (allowed && allowed.size > 0 && !allowed.has(categoryId)) return false;
    return true;
}

/**
 * Um canal ao vivo pode aparecer para ESTE perfil?
 *
 * Junta as três guardas que a TV ao vivo aplicava soltas: a blacklist de
 * categoria do parental, a whitelist de categoria do perfil infantil e a
 * whitelist POR CANAL (os marcados com 👶). Existe porque a categoria ⭐
 * Canais favoritos passava por cima das três: o filtro da grade tinha um
 * `return` antecipado para os favoritos, então um canal adulto favoritado
 * antes de ligar o parental continuava aparecendo — e tocava sem pedir PIN.
 * A mesma lista ainda era o que ia para o guia do celular.
 */
export interface CanalDoPortao {
    streamId: string;
    categoryId: string;
}

export interface PortaoDeCanais {
    blockedCategoryIds: ReadonlySet<string>;
    /** null = sem whitelist de categoria (perfil adulto). */
    allowedCategoryIds: ReadonlySet<string> | null;
    /** null ou vazia = sem whitelist por canal. */
    kidsAllowedChannelIds: ReadonlySet<string> | null;
}

export function isLiveChannelVisible(canal: CanalDoPortao, gate: PortaoDeCanais): boolean {
    if (!isLiveCategoryVisible(canal.categoryId, gate)) return false;
    const porCanal = gate.kidsAllowedChannelIds;
    if (porCanal && porCanal.size > 0 && !porCanal.has(canal.streamId)) return false;
    return true;
}

/**
 * O portão dos canais para ESTE perfil, a partir das categorias do provedor.
 *
 * Infantil sem NENHUMA categoria infantil no provedor: a whitelist vazia não
 * filtra (a conta não pode ficar sem canal), mas as adultas saem mesmo assim —
 * o "mostra tudo" desse caso incluía os canais adultos.
 */
export function montarPortaoDeCanais(
    categorias: Iterable<{ category_id?: unknown; category_name?: unknown }>,
    estado: ContentGateState,
    canaisMarcados: ReadonlySet<string>
): PortaoDeCanais {
    const permitidas = new Set<string>();
    const adultas = new Set<string>();
    const doParental = new Set<string>();
    for (const cat of categorias) {
        const id = String(cat.category_id ?? '');
        const nome = String(cat.category_name ?? '').toLowerCase();
        if (isCategoryNameKidsAllowed(nome)) permitidas.add(id);
        if (isCategoryNameBlocked(nome)) adultas.add(id);
        if (LIVE_BLOCKED_CATEGORY_PATTERNS.some(p => nome.includes(p))) doParental.add(id);
    }
    const parentalBloqueia = isParentalActive(estado) && estado.blockAdultCategories;
    if (!estado.isKidsProfile) {
        return {
            blockedCategoryIds: parentalBloqueia ? doParental : new Set(),
            allowedCategoryIds: null,
            kidsAllowedChannelIds: null,
        };
    }
    return {
        blockedCategoryIds: parentalBloqueia || permitidas.size === 0 ? adultas : new Set(),
        allowedCategoryIds: permitidas,
        kidsAllowedChannelIds: canaisMarcados,
    };
}

/**
 * Whitelist por canal (👶) valendo para as VARIANTES de qualidade do card.
 *
 * O responsável marca o CARD, e o card grava só o id do representante (a
 * melhor qualidade). Julgar "Canal HD" pela lista crua tiraria da criança as
 * outras qualidades do canal que o responsável liberou — inclusive a troca
 * automática quando a melhor cai. Então: marcado um do grupo, o grupo todo
 * conta como marcado. Só a marca 👶 se espalha; a CATEGORIA continua julgada
 * variante a variante por `isLiveChannelVisible`.
 *
 * `gruposDeVariantes` são os grupos que a tela mostra como um card só. Com o
 * agrupamento desligado não há grupo, e cada canal responde por si.
 */
export function marcadosComVariantes(
    marcados: ReadonlySet<string>,
    gruposDeVariantes: Iterable<readonly { stream_id: string | number }[]>,
): ReadonlySet<string> {
    if (marcados.size === 0) return marcados;
    const todos = new Set(marcados);
    for (const grupo of gruposDeVariantes) {
        if (!grupo.some(canal => marcados.has(String(canal.stream_id)))) continue;
        for (const canal of grupo) todos.add(String(canal.stream_id));
    }
    return todos;
}
