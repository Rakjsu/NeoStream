import { describe, it, expect } from 'vitest'
import {
    criarFiltroDeItens,
    isCategoryNameBlocked,
    isCategoryNameKidsAllowed,
    isContentGateOff,
    isItemVisibleUnderGate,
    isLiveCategoryVisible,
    isParentalActive,
    normalizeContentName,
    shouldBlockAdultCategories,
    toCategoryIds,
    type ContentGateState,
    isLiveChannelVisible,
    marcadosComVariantes,

    montarPortaoDeCanais,

    type PortaoDeCanais,
} from './contentGate'

const state = (over: Partial<ContentGateState> = {}): ContentGateState => ({
    isKidsProfile: false,
    parentalEnabled: false,
    blockAdultCategories: true,
    sessionUnlocked: false,
    ...over,
})

// O gate do controle web é o MESMO da grade: um filme de categoria adulta que
// o desktop esconde não pode sair no catálogo mandado pro celular.
const visible = (over: Partial<Parameters<typeof isItemVisibleUnderGate>[0]> = {}) =>
    isItemVisibleUnderGate({
        categoryIds: ['7'],
        name: 'Filme Qualquer',
        blockedCategoryIds: new Set<string>(),
        hiddenNames: new Set<string>(),
        cachedRatings: new Map<string, string | null>(),
        isRatingBlocked: () => false,
        state: state(),
        ...over,
    })

describe('shouldBlockAdultCategories', () => {
    it('perfil infantil sempre bloqueia categorias adultas', () => {
        expect(shouldBlockAdultCategories(state({ isKidsProfile: true }))).toBe(true)
    })

    it('parental ligado e sessão trancada bloqueia', () => {
        expect(shouldBlockAdultCategories(state({ parentalEnabled: true }))).toBe(true)
    })

    it('sessão destravada com o PIN parental libera', () => {
        expect(shouldBlockAdultCategories(state({ parentalEnabled: true, sessionUnlocked: true }))).toBe(false)
    })

    it('parental desligado não bloqueia nada', () => {
        expect(shouldBlockAdultCategories(state())).toBe(false)
    })

    it('respeita blockAdultCategories desligado no perfil adulto', () => {
        expect(shouldBlockAdultCategories(state({ parentalEnabled: true, blockAdultCategories: false }))).toBe(false)
    })
})

describe('isParentalActive / isContentGateOff', () => {
    it('parental vale só ligado e trancado', () => {
        expect(isParentalActive(state({ parentalEnabled: true }))).toBe(true)
        expect(isParentalActive(state({ parentalEnabled: true, sessionUnlocked: true }))).toBe(false)
        expect(isParentalActive(state())).toBe(false)
    })

    it('gate desligado só quando não há perfil infantil nem parental valendo', () => {
        expect(isContentGateOff(state())).toBe(true)
        expect(isContentGateOff(state({ isKidsProfile: true }))).toBe(false)
        expect(isContentGateOff(state({ parentalEnabled: true }))).toBe(false)
    })
})

describe('isItemVisibleUnderGate', () => {
    it('esconde item de categoria bloqueada', () => {
        expect(visible({ categoryIds: ['66'], blockedCategoryIds: new Set(['66']) })).toBe(false)
    })

    it('série com várias categorias cai se QUALQUER uma estiver bloqueada', () => {
        expect(visible({ categoryIds: ['1', '66'], blockedCategoryIds: new Set(['66']) })).toBe(false)
    })

    it('deixa passar quando nenhuma categoria está bloqueada', () => {
        expect(visible({ categoryIds: ['1'], blockedCategoryIds: new Set(['66']) })).toBe(true)
    })

    it('esconde por classificação em cache com o parental valendo', () => {
        expect(visible({
            name: 'Filme Pesado',
            cachedRatings: new Map([['filme pesado', '18']]),
            isRatingBlocked: rating => rating === '18',
            state: state({ parentalEnabled: true }),
        })).toBe(false)
    })

    it('ignora a classificação com a sessão parental destravada', () => {
        expect(visible({
            name: 'Filme Pesado',
            cachedRatings: new Map([['filme pesado', '18']]),
            isRatingBlocked: rating => rating === '18',
            state: state({ parentalEnabled: true, sessionUnlocked: true }),
        })).toBe(true)
    })

    it('esconde do perfil infantil o que já foi marcado como oculto', () => {
        expect(visible({
            name: 'Filme: O Retorno!',
            hiddenNames: new Set([normalizeContentName('Filme: O Retorno!')]),
            state: state({ isKidsProfile: true }),
        })).toBe(false)
    })

    it('a lista de ocultos não afeta o perfil adulto', () => {
        expect(visible({
            name: 'Filme: O Retorno!',
            hiddenNames: new Set([normalizeContentName('Filme: O Retorno!')]),
        })).toBe(true)
    })
})

describe('isLiveCategoryVisible', () => {
    it('bloqueia categoria adulta ao vivo', () => {
        expect(isLiveCategoryVisible('66', {
            blockedCategoryIds: new Set(['66']),
            allowedCategoryIds: null,
        })).toBe(false)
    })

    it('perfil infantil só enxerga a whitelist', () => {
        const gate = { blockedCategoryIds: new Set<string>(), allowedCategoryIds: new Set(['9']) }
        expect(isLiveCategoryVisible('9', gate)).toBe(true)
        expect(isLiveCategoryVisible('3', gate)).toBe(false)
    })

    it('whitelist vazia não filtra (mesmo fallback da TV ao vivo)', () => {
        expect(isLiveCategoryVisible('3', {
            blockedCategoryIds: new Set<string>(),
            allowedCategoryIds: new Set<string>(),
        })).toBe(true)
    })
})

describe('regras de nome de categoria', () => {
    it('mantém a lista de bloqueio da grade', () => {
        expect(isCategoryNameBlocked('XXX Premium')).toBe(true)
        expect(isCategoryNameBlocked('Filmes | Ação')).toBe(false)
    })

    it('reconhece as categorias infantis da TV ao vivo', () => {
        expect(isCategoryNameKidsAllowed('CANAIS INFANTIS')).toBe(true)
        expect(isCategoryNameKidsAllowed('Kids')).toBe(true)
        expect(isCategoryNameKidsAllowed('Esportes')).toBe(false)
    })
})

describe('toCategoryIds', () => {
    it('normaliza id numérico do filme (66 nunca pode escapar de "66")', () => {
        expect(toCategoryIds(66)).toEqual(['66'])
    })

    it('normaliza lista de ids da série', () => {
        expect(toCategoryIds(['1', 66])).toEqual(['1', '66'])
    })

    it('trata ausente como categoria vazia', () => {
        expect(toCategoryIds(undefined)).toEqual([''])
        expect(toCategoryIds(null)).toEqual([''])
    })

    it('id numérico casa com o conjunto bloqueado (que é de strings)', () => {
        expect(visible({ categoryIds: toCategoryIds(66), blockedCategoryIds: new Set(['66']) })).toBe(false)
    })
})

describe('isLiveChannelVisible (o portão de um canal ao vivo)', () => {
    const portao = (over: Partial<Parameters<typeof isLiveChannelVisible>[1]> = {}) => ({
        blockedCategoryIds: new Set<string>(),
        allowedCategoryIds: null,
        kidsAllowedChannelIds: null,
        ...over,
    })

    it('canal comum, sem parental nem perfil infantil: aparece', () => {
        expect(isLiveChannelVisible({ streamId: '10', categoryId: '3' }, portao())).toBe(true)
    })

    it('categoria bloqueada pelo parental não aparece — NEM se for favorito', () => {
        // Era o furo: a categoria ⭐ tinha return antecipado e pulava esta guarda,
        // então um canal adulto favoritado antes de ligar o parental tocava sem PIN.
        expect(isLiveChannelVisible(
            { streamId: '10', categoryId: 'adulto' },
            portao({ blockedCategoryIds: new Set(['adulto']) })
        )).toBe(false)
    })

    it('perfil infantil: fora da whitelist de categoria não aparece', () => {
        expect(isLiveChannelVisible(
            { streamId: '10', categoryId: '9' },
            portao({ allowedCategoryIds: new Set(['infantis']) })
        )).toBe(false)
    })

    it('perfil infantil: whitelist POR CANAL manda dentro da categoria liberada', () => {
        const gate = portao({
            allowedCategoryIds: new Set(['infantis']),
            kidsAllowedChannelIds: new Set(['10']),
        })
        expect(isLiveChannelVisible({ streamId: '10', categoryId: 'infantis' }, gate)).toBe(true)
        // O canal que o adulto TIROU do 👶 some, mesmo favoritado pelo perfil kids.
        expect(isLiveChannelVisible({ streamId: '11', categoryId: 'infantis' }, gate)).toBe(false)
    })

    it('whitelist vazia não filtra nada (conta sem categoria infantil fica com canais)', () => {
        const gate = portao({ allowedCategoryIds: new Set(), kidsAllowedChannelIds: new Set() })
        expect(isLiveChannelVisible({ streamId: '10', categoryId: '3' }, gate)).toBe(true)
    })

    it('bloqueio do parental vence a whitelist por canal', () => {
        expect(isLiveChannelVisible(
            { streamId: '10', categoryId: 'adulto' },
            portao({ blockedCategoryIds: new Set(['adulto']), kidsAllowedChannelIds: new Set(['10']) })
        )).toBe(false)
    })
})

describe('criarFiltroDeItens (filtro da grade, N027)', () => {
    const base = {
        blockedCategoryIds: new Set(['7']),
        hiddenNames: new Set(['filme oculto']),
        cachedRatings: new Map<string, string | null>([['filme adulto', '18']]),
        isRatingBlocked: (r: string) => r === '18',
    };
    const estados = [
        { isKidsProfile: false, parentalEnabled: false, blockAdultCategories: false, sessionUnlocked: false },
        { isKidsProfile: true, parentalEnabled: false, blockAdultCategories: false, sessionUnlocked: false },
        { isKidsProfile: false, parentalEnabled: true, blockAdultCategories: true, sessionUnlocked: false },
        { isKidsProfile: false, parentalEnabled: true, blockAdultCategories: true, sessionUnlocked: true },
    ];
    const casos: Array<[string, string[]]> = [
        ['Filme Adulto', ['1']], ['Filme Oculto!', ['1']], ['Qualquer', ['7']], ['Qualquer', ['1']],
    ];

    it('decide igual a isItemVisibleUnderGate em todos os estados', () => {
        for (const state of estados) {
            const filtro = criarFiltroDeItens({ ...base, state });
            for (const [name, categoryIds] of casos) {
                expect(filtro(name, categoryIds))
                    .toBe(isItemVisibleUnderGate({ ...base, state, name, categoryIds }));
            }
        }
    });

    it('lê o estado parental uma vez, na criação, e não por item', () => {
        let leituras = 0;
        const state = {
            isKidsProfile: false, blockAdultCategories: false, sessionUnlocked: false,
            get parentalEnabled() { leituras++; return true; },
        };
        const filtro = criarFiltroDeItens({ ...base, state });
        const antes = leituras;
        for (let i = 0; i < 100; i++) filtro('Filme Adulto', ['1']);
        expect(leituras).toBe(antes);
    });

    it('decide como o esperado (valores absolutos, sem depender de isItemVisibleUnderGate)', () => {
        // [estado, nome, categorias, visível]
        const esperado: Array<[number, string, string[], boolean]> = [
            [0, 'Filme Adulto', ['1'], true], [0, 'Filme Oculto!', ['1'], true], [0, 'Qualquer', ['7'], false],
            [1, 'Filme Adulto', ['1'], true], [1, 'Filme Oculto!', ['1'], false], [1, 'Qualquer', ['1'], true],
            [2, 'Filme Adulto', ['1'], false], [2, 'Filme Oculto!', ['1'], true], [2, 'Qualquer', ['7'], false],
            [3, 'Filme Adulto', ['1'], true], [3, 'Qualquer', ['1'], true],
        ];
        for (const [i, name, categoryIds, visivel] of esperado) {
            expect(criarFiltroDeItens({ ...base, state: estados[i] })(name, categoryIds)).toBe(visivel);
        }
    });

    it('normaliza o mesmo nome uma só vez (memória por nome)', () => {
        let chamadas = 0;
        // normalizeContentName faz String(nome) (N013): conta as conversões do nome.
        const nome = {
            toString() { chamadas++; return 'Filme Adulto'; },
        } as unknown as string;
        const filtro = criarFiltroDeItens({ ...base, state: estados[2] });
        for (let i = 0; i < 50; i++) filtro(nome, ['1']);
        expect(chamadas).toBe(1);
    });
});

describe('N013 - nome de categoria numérico/null', () => {
    it('isCategoryNameBlocked não estoura e não bloqueia o que não casa', () => {
        expect(isCategoryNameBlocked(18)).toBe(false)
        expect(isCategoryNameBlocked(null)).toBe(false)
        expect(isCategoryNameBlocked(undefined)).toBe(false)
    })

    it('isCategoryNameKidsAllowed não estoura e não libera nada', () => {
        expect(isCategoryNameKidsAllowed(24)).toBe(false)
        expect(isCategoryNameKidsAllowed(null)).toBe(false)
    })
})

describe('N013 - normalizeContentName com nome numérico/null', () => {
    it('não estoura e vira texto', () => {
        expect(normalizeContentName(2012)).toBe('2012')
        expect(normalizeContentName(null)).toBe('')
        expect(normalizeContentName(undefined)).toBe('')
    })
})

describe('marcadosComVariantes (👶 no card vale para as qualidades do card)', () => {
    const grupo = [{ stream_id: 1 }, { stream_id: 2 }, { stream_id: '3' }]
    const outro = [{ stream_id: 8 }, { stream_id: 9 }]

    it('marcado um do grupo, o grupo inteiro conta; os outros grupos não', () => {
        expect([...marcadosComVariantes(new Set(['2']), [grupo, outro])].sort()).toEqual(['1', '2', '3'])
    })

    it('canal marcado sem grupo continua só ele', () => {
        expect([...marcadosComVariantes(new Set(['50']), [grupo])]).toEqual(['50'])
    })

    it('lista vazia continua vazia (= sem whitelist por canal)', () => {
        expect(marcadosComVariantes(new Set(), [grupo]).size).toBe(0)
    })

    it('não altera o conjunto recebido', () => {
        const marcados = new Set(['1'])
        marcadosComVariantes(marcados, [grupo])
        expect([...marcados]).toEqual(['1'])
    })
})

describe('montarPortaoDeCanais', () => {
    const cats = [
        { category_id: 1, category_name: 'Infantil' },
        { category_id: '2', category_name: 'Adultos' },
        { category_id: '3', category_name: 'Terror' },
        { category_id: '4', category_name: 'Esportes' },
    ]
    const ve = (portao: PortaoDeCanais, categoryId: string, streamId = '10') => isLiveChannelVisible({ streamId, categoryId }, portao)

    it('adulto sem parental: tudo passa, e a marca 👶 não vale para ele', () => {
        const p = montarPortaoDeCanais(cats, state(), new Set(['99']))
        expect(['1', '2', '3', '4'].map(c => ve(p, c))).toEqual([true, true, true, true])
    })

    it('parental: sai a adulta; terror ao vivo continua (regra da TV ao vivo)', () => {
        const p = montarPortaoDeCanais(cats, state({ parentalEnabled: true, blockAdultCategories: true }), new Set())
        expect(['1', '2', '3', '4'].map(c => ve(p, c))).toEqual([true, false, true, true])
    })

    it('infantil: só a categoria infantil (id numérico vale como texto) e só os marcados', () => {
        const p = montarPortaoDeCanais(cats, state({ isKidsProfile: true }), new Set(['10']))
        expect(['1', '2', '3', '4'].map(c => ve(p, c))).toEqual([true, false, false, false])
        expect(ve(p, '1', '11')).toBe(false)
    })

    it('infantil num provedor sem categoria infantil: mostra os canais, menos os adultos', () => {
        const p = montarPortaoDeCanais(cats.slice(1), state({ isKidsProfile: true }), new Set())
        expect(['2', '3', '4'].map(c => ve(p, c))).toEqual([false, false, true])
    })
})
