import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

// The verifier is a dependency-free CJS build script; load it like helpers do.
const require = createRequire(import.meta.url)
const { conferirTag } = require('../scripts/check-tag-version.cjs') as {
    conferirTag: (refName: string | undefined, pkgVersion: string) => string | null
}
const { parseFeed, parseFeedVersion, conferirVersao, normalizeName, resolveFileName } = require('../build/verify-update-feed.cjs') as {
    parseFeed: (text: string) => { url: string; sha512?: string; size?: number }[]
    parseFeedVersion: (text: string) => string | null
    conferirVersao: (feedVersion: string | null, pkgVersion: string) => string | null
    normalizeName: (s: string) => string
    resolveFileName: (url: string, releaseFiles: string[]) => string | null
}

describe('parseFeed', () => {
    it('lê url/sha512/size de cada entrada de files:', () => {
        const yml = [
            'version: 4.12.0',
            'files:',
            '  - url: NeoStream-IPTV-Setup-4.12.0.exe',
            '    sha512: AAAA==',
            '    size: 12345',
            '  - url: NeoStream-IPTV-Portable-4.12.0.exe',
            '    sha512: BBBB==',
            '    size: 6789',
            'path: NeoStream-IPTV-Setup-4.12.0.exe',
        ].join('\n')
        expect(parseFeed(yml)).toEqual([
            { url: 'NeoStream-IPTV-Setup-4.12.0.exe', sha512: 'AAAA==', size: 12345 },
            { url: 'NeoStream-IPTV-Portable-4.12.0.exe', sha512: 'BBBB==', size: 6789 },
        ])
    })

    it('decodifica %20 na url', () => {
        expect(parseFeed('files:\n  - url: My%20App-1.0.0.dmg\n    sha512: X==\n')[0].url)
            .toBe('My App-1.0.0.dmg')
    })
})

describe('resolveFileName (quirk de nome do mac)', () => {
    it('casa exato quando o nome bate', () => {
        const files = ['NeoStream-IPTV-Setup-4.12.0.exe', 'latest.yml']
        expect(resolveFileName('NeoStream-IPTV-Setup-4.12.0.exe', files)).toBe('NeoStream-IPTV-Setup-4.12.0.exe')
    })

    it('resolve feed-com-traço → arquivo-com-espaço (o bug que quebrou o v4.12.0)', () => {
        const files = ['NeoStream IPTV-4.12.0-arm64-mac.zip', 'latest-mac.yml']
        expect(resolveFileName('NeoStream-IPTV-4.12.0-arm64-mac.zip', files))
            .toBe('NeoStream IPTV-4.12.0-arm64-mac.zip')
    })

    it('resolve feed-com-traço → arquivo-com-ponto', () => {
        const files = ['NeoStream.IPTV-4.12.0-arm64.dmg']
        expect(resolveFileName('NeoStream-IPTV-4.12.0-arm64.dmg', files))
            .toBe('NeoStream.IPTV-4.12.0-arm64.dmg')
    })

    it('devolve null quando não há arquivo correspondente', () => {
        expect(resolveFileName('sumido-9.9.9.exe', ['outro-1.0.0.exe'])).toBeNull()
    })

    it('normalizeName colapsa espaço/ponto/traço', () => {
        expect(normalizeName('NeoStream IPTV-1.0.zip')).toBe(normalizeName('NeoStream-IPTV.1.0.zip'))
    })
})

/**
 * 🏷️ A tag, o package.json e o feed têm que falar da MESMA versão.
 *
 * O bump da versão é um commit manual separado ("chore(release): prepare
 * v4.49.0"). Se a tag `v4.50.0` for empurrada de um commit ainda em 4.49.0, o
 * electron-builder gera os três `latest*.yml` com `version: 4.49.0` — e o
 * updater de quem já está em 4.49.0 compara, conclui "já estou atualizado" e
 * NUNCA oferece a nova versão. Para 100% dos usuários, a release não existe.
 */
describe('conferirVersao (feed ↔ package.json)', () => {
    it('tudo igual: nada a reclamar', () => {
        expect(conferirVersao('4.50.0', '4.50.0')).toBeNull()
    })

    it('feed gerado antes do bump (build velho na pasta release/)', () => {
        expect(conferirVersao('4.49.0', '4.50.0')).toContain('difere da do package.json')
    })

    it('feed sem o campo version: não dá o que comparar', () => {
        expect(conferirVersao(null, '4.50.0')).toContain('não declara')
    })

    it('a tag NAO e mais conferida aqui (N118): so o hash e o par feed/package.json', () => {
        const orig = process.env.GITHUB_REF_NAME
        process.env.GITHUB_REF_NAME = 'v9.9.9'
        try {
            expect(conferirVersao('4.50.0', '4.50.0')).toBeNull()
        } finally {
            if (orig === undefined) delete process.env.GITHUB_REF_NAME
            else process.env.GITHUB_REF_NAME = orig
        }
    })
})

describe('conferirTag (tag ↔ package.json, job verificar)', () => {
    it('tag igual a versao: nada a reclamar', () => {
        expect(conferirTag('v4.50.0', '4.50.0')).toBeNull()
    })

    it('tag empurrada de um commit que ainda não tinha o bump', () => {
        const problema = conferirTag('v4.50.0', '4.49.0')
        expect(problema).toContain('v4.50.0')
        expect(problema).toContain('4.49.0')
    })

    it('fora do CI não há tag — nada a comparar', () => {
        expect(conferirTag(undefined, '4.50.0')).toBeNull()
        expect(conferirTag('', '4.50.0')).toBeNull()
    })

    it('a tag pode vir sem o "v"', () => {
        expect(conferirTag('4.50.0', '4.50.0')).toBeNull()
    })
})

describe('parseFeedVersion', () => {
    it('lê o version: do topo do yml', () => {
        const yml = ['version: 4.12.0', 'files:', '  - url: x.exe'].join('\n')
        expect(parseFeedVersion(yml)).toBe('4.12.0')
    })

    it('não confunde com outros campos que terminam em version', () => {
        // `releaseDate`, `path`… e, principalmente, nada de casar no meio da
        // linha: o `version:` do feed é sempre coluna zero.
        expect(parseFeedVersion(['files:', '  - url: x', '    minVersion: 1.0.0'].join('\n'))).toBeNull()
    })

    it('feed sem version devolve null', () => {
        expect(parseFeedVersion('files:\n  - url: x.exe')).toBeNull()
    })
})
