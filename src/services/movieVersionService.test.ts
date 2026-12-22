import { describe, it, expect } from 'vitest';
import {
    getVersionInfo,
    getVersionLabel,
    getMovieBaseName,
    isSameMovie,
    findMovieVersions,
    isCurrentVersion,
    type MovieLike,
    getVersionTag,
    groupByBaseName,
    escolherVersaoPreferida,
    escolherRepresentantes,
    normalizarPreferenciaDeAudio,
} from './movieVersionService';

describe('getVersionInfo / getVersionLabel', () => {
    it('detecta 4K e [L] (legendado) no nome', () => {
        expect(getVersionInfo('Avatar 4K [L] (2009)')).toEqual({ quality: '4k', audio: 'subtitled' });
        expect(getVersionInfo('Avatar (2009)')).toEqual({ quality: '1080p', audio: 'dubbed' });
        expect(getVersionInfo('Filme [l]')).toEqual({ quality: '1080p', audio: 'subtitled' });
    });

    it('monta o rótulo em português', () => {
        expect(getVersionLabel('4k', 'subtitled')).toBe('4K Legendado');
        expect(getVersionLabel('1080p', 'dubbed')).toBe('1080p Dublado');
    });
});

describe('getMovieBaseName', () => {
    it('remove marcadores de versão, ano e colchetes', () => {
        expect(getMovieBaseName('Avatar 4K [L] (2009)')).toBe('avatar');
        expect(getMovieBaseName('Matrix [DUAL] (1999)')).toBe('matrix');
    });

    it('normaliza espaços e caracteres especiais', () => {
        expect(getMovieBaseName('O  Poderoso   Chefão!')).toBe('o poderoso chefo');
    });
});

describe('isSameMovie', () => {
    it('mesmo filme em versões diferentes → true', () => {
        expect(isSameMovie('Avatar (2009)', 'Avatar 4K [L] (2009)')).toBe(true);
    });

    it('sequências com números diferentes → false', () => {
        expect(isSameMovie('Velozes e Furiosos 9', 'Velozes e Furiosos 8 [4K]')).toBe(false);
        expect(isSameMovie('Matrix 2', 'Matrix 3')).toBe(false);
    });

    it('mesma sequência com o mesmo número → true', () => {
        expect(isSameMovie('Velozes e Furiosos 9', 'Velozes e Furiosos 9 4K [L]')).toBe(true);
    });

    it('numerais romanos contam como número de sequência', () => {
        expect(isSameMovie('Rocky II', 'Rocky III')).toBe(false);
    });

    it('nomes curtos exigem match exato (sem parcial)', () => {
        expect(isSameMovie('Urano', 'Uranopolis')).toBe(false);
    });

    it('nome vazio nunca casa', () => {
        expect(isSameMovie('', 'Avatar')).toBe(false);
        expect(isSameMovie('[L] (2009)', 'Avatar')).toBe(false);
    });
});

describe('findMovieVersions', () => {
    const catalog = [
        { name: 'Avatar (2009)', stream_id: 1 },
        { name: 'Avatar 4K (2009)', stream_id: 2 },
        { name: 'Avatar [L] (2009)', stream_id: 3 },
        { name: 'Avatar 4K [L] (2009)', stream_id: 4 },
        { name: 'Avatar 2 (2022)', stream_id: 5 }, // sequência — fora
        { name: 'Titanic (1997)', stream_id: 6 },  // outro filme
    ];

    it('acha todas as versões e ordena 1080p Dub → 1080p Leg → 4K Dub → 4K Leg', () => {
        const versions = findMovieVersions(catalog[0], catalog);
        expect(versions.map(v => v.label)).toEqual([
            '1080p Dublado',
            '1080p Legendado',
            '4K Dublado',
            '4K Legendado',
        ]);
        expect(versions.map(v => v.movie.stream_id)).toEqual([1, 3, 2, 4]);
    });

    it('deduplica versões iguais (mesma qualidade + áudio)', () => {
        const dupes = [
            { name: 'Filme Longo Demais (2020)', stream_id: 1 },
            { name: 'Filme Longo Demais (2020)', stream_id: 2 },
        ];
        const versions = findMovieVersions(dupes[0], dupes);
        expect(versions).toHaveLength(1);
    });

    it('filme sem nome ou catálogo vazio → []', () => {
        expect(findMovieVersions<MovieLike>({ stream_id: 1 }, catalog)).toEqual([]);
        expect(findMovieVersions(catalog[0], [])).toEqual([]);
    });
});

describe('isCurrentVersion', () => {
    it('compara pelo stream_id', () => {
        const movie = { name: 'Avatar', stream_id: 2 };
        const version = { movie, quality: '4k' as const, audio: 'dubbed' as const, label: '4K Dublado' };
        expect(isCurrentVersion(movie, version)).toBe(true);
        expect(isCurrentVersion({ name: 'Avatar', stream_id: 9 }, version)).toBe(false);
    });
});

describe('getVersionTag (item 45)', () => {
    it('monta o rótulo por marcadores crus', () => {
        expect(getVersionTag('Avatar 4K [L] (2009)')).toBe('4K Legendado');
        expect(getVersionTag('Avatar FHD (2009)')).toBe('FHD Dublado');
        expect(getVersionTag('Avatar HD Legendado')).toBe('HD Legendado');
        expect(getVersionTag('Avatar (2009)')).toBe('Dublado');
    });
});

describe('groupByBaseName (item 45)', () => {
    it('agrupa 4K/FHD/HD/legendado no mesmo card', () => {
        const movies = [
            { name: 'Avatar 4K (2009)', stream_id: 1 },
            { name: 'Avatar FHD (2009)', stream_id: 2 },
            { name: 'Avatar HD [L] (2009)', stream_id: 3 },
            { name: 'Duna (2021)', stream_id: 4 },
        ];
        const groups = groupByBaseName(movies);
        expect(groups.size).toBe(2);
        expect(groups.get('avatar')).toHaveLength(3);
        expect(groups.get('duna')).toHaveLength(1);
    });

    it('mantém a ordem: o primeiro da lista é o representante do grupo', () => {
        const movies = [
            { name: 'Matrix FHD', stream_id: 10 },
            { name: 'Matrix 4K', stream_id: 11 },
        ];
        const group = groupByBaseName(movies).get('matrix');
        expect(group?.[0].stream_id).toBe(10);
    });

    it('sequências diferentes NÃO agrupam', () => {
        const movies = [
            { name: 'Velozes e Furiosos 9 4K', stream_id: 20 },
            { name: 'Velozes e Furiosos 8 4K', stream_id: 21 },
        ];
        expect(groupByBaseName(movies).size).toBe(2);
    });
});

describe('marcador de legendado: getVersionInfo e getVersionTag concordam', () => {
    // Todo marcador que getMovieBaseName tira do nome para AGRUPAR tem que ser
    // reconhecido como legendado, senão a versão legendada passa por dublada.
    it.each(['Filme [L]', 'Filme (LEG)', 'Filme - LEG', 'Filme [LEG]', 'Filme Legendado', 'Filme 4K leg'])(
        '"%s" é legendado nas duas funções e agrupa com o dublado',
        (nome) => {
            expect(getVersionInfo(nome).audio).toBe('subtitled');
            expect(getVersionTag(nome)).toMatch(/Legendado$/);
            expect(getMovieBaseName(nome)).toBe(getMovieBaseName('Filme'));
        }
    );

    it('nome sem marcador, ou com "legend" no título, é dublado', () => {
        expect(getVersionInfo('Filme (2020)').audio).toBe('dubbed');
        expect(getVersionInfo('Legend of Tarzan').audio).toBe('dubbed');
        expect(getVersionTag('Filme Dublado')).toBe('Dublado');
    });
});

describe('escolherVersaoPreferida', () => {
    const grupo = [
        { name: 'Matrix FHD', stream_id: 1 },
        { name: 'Matrix FHD [L]', stream_id: 2 },
        { name: 'Matrix 4K [L]', stream_id: 3 },
        { name: 'Matrix 4K', stream_id: 4 },
    ];
    const nada = () => 0;

    it('sem preferência é sempre o primeiro, mesmo com progresso', () => {
        expect(escolherVersaoPreferida(grupo, 'none', nada).stream_id).toBe(1);
        expect(escolherVersaoPreferida(grupo, 'none', m => (m.stream_id === 3 ? 40 : 0)).stream_id).toBe(1);
    });

    it('com áudio preferido fica com a PRIMEIRA daquele áudio, sem decidir qualidade', () => {
        expect(escolherVersaoPreferida(grupo, 'subtitled', nada).stream_id).toBe(2);
        expect(escolherVersaoPreferida(grupo, 'dubbed', nada).stream_id).toBe(1);
        expect(escolherVersaoPreferida([grupo[1], grupo[3]], 'dubbed', nada).stream_id).toBe(4);
    });

    it('sem versão do áudio preferido cai na primeira do grupo', () => {
        expect(escolherVersaoPreferida([grupo[0], grupo[3]], 'subtitled', nada).stream_id).toBe(1);
    });

    it('versão em andamento ganha; entre várias, a mais adiantada (empate: a primeira)', () => {
        expect(escolherVersaoPreferida(grupo, 'dubbed', m => (m.stream_id === 3 ? 40 : 0)).stream_id).toBe(3);
        expect(escolherVersaoPreferida(grupo, 'dubbed', m => ({ 2: 10, 3: 60, 4: 60 }[m.stream_id] ?? 0)).stream_id).toBe(3);
    });
});

describe('escolherRepresentantes', () => {
    it('devolve um representante por nome-base, só a partir do que foi passado', () => {
        const filtrados = [
            { name: 'Avatar [L]', stream_id: 1 },
            { name: 'Duna', stream_id: 2 },
            { name: 'Avatar 4K [L]', stream_id: 3 },
        ];
        const r = escolherRepresentantes(filtrados, 'dubbed', () => 0);
        // não há Avatar dublado entre os passados: cai no primeiro, não inventa um
        expect(r.get('avatar')?.stream_id).toBe(1);
        expect(r.get('duna')?.stream_id).toBe(2);
        expect(r.size).toBe(2);
    });

    it('custo com ~40 mil itens (~10 mil grupos de 4) cabe folgado num frame de memo', () => {
        const itens = Array.from({ length: 40000 }, (_, i) => ({
            name: `Filme ${Math.floor(i / 4)} ${['FHD', '4K [L]', 'HD', 'FHD [L] (2020)'][i % 4]}`,
            stream_id: i,
        }));
        const t0 = performance.now();
        const r = escolherRepresentantes(itens, 'subtitled', () => 0);
        const ms = performance.now() - t0;
        expect(r.size).toBe(10000);
        expect(r.get('filme 7')?.stream_id).toBe(29); // 4K [L], a primeira legendada do grupo 7
        expect(ms).toBeLessThan(1000);
    });
});

describe('normalizarPreferenciaDeAudio', () => {
    it('aceita os três valores e manda o resto para "none"', () => {
        expect(normalizarPreferenciaDeAudio('dubbed')).toBe('dubbed');
        expect(normalizarPreferenciaDeAudio('subtitled')).toBe('subtitled');
        expect(normalizarPreferenciaDeAudio('none')).toBe('none');
        for (const ruim of ['legendado', '', null, undefined, 3, {}]) {
            expect(normalizarPreferenciaDeAudio(ruim)).toBe('none');
        }
    });
});
