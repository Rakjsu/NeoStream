import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Endereço reserva na lista: identidade, edição, backup e sync.
 * A reserva viaja ao lado do principal; nunca no lugar dele.
 */

vi.mock('./store', () => {
    const data = new Map<string, unknown>()
    return {
        default: {
            get: (key: string) => data.get(key),
            set: (key: string, value: unknown) => { data.set(key, value) },
            delete: (key: string) => { data.delete(key) },
        },
    }
})
vi.mock('./logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import store from './store'
import {
    exportPlaylistsForBackup,
    getRemovedPlaylists,
    importPlaylistsFromBackup,
    listPublicPlaylists,
    saveAndActivatePlaylist,
    updateStoredPlaylist,
} from './playlistManager'
import { collectBackup, applyBackup, sanitizeBackupPlaylists, toBackupPlaylist, toPlaylistImport, encodePlaylistPassword } from '../src/services/backupService'
import { diffPlaylistPatch, updatePlaylist } from './playlistsModel'
import type { PlaylistEntry } from './playlistsModel'

const P = 'http://principal.exemplo:8080'
const R = 'http://reserva.exemplo:8080'

function maquinaLimpa(): void {
    store.set('auth', {})
    store.set('playlists', [])
    store.set('removedPlaylists', {})
    store.delete('activePlaylistId')
}
const lista = () => (store.get('playlists') as PlaylistEntry[])[0]

beforeEach(maquinaLimpa)

describe('identidade e espelho', () => {
    it('cadastrar com reserva: id, url e auth.url ficam no principal; a reserva vai ao lado', () => {
        const entry = saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        expect(entry.url).toBe(P)
        expect(entry.reserveUrl).toBe(R)
        const auth = store.get('auth') as { url: string; reserveUrl?: string }
        expect(auth.url).toBe(P)
        expect(auth.reserveUrl).toBe(R)
        expect(listPublicPlaylists()[0].reserveUrl).toBe(R)
    })

    it('sem reserva: nada de campo novo no espelho nem na lista pública', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p' })
        expect('reserveUrl' in (store.get('auth') as object)).toBe(false)
        expect('reserveUrl' in listPublicPlaylists()[0]).toBe(false)
    })

    it('re-login sem reserva (mesma url+usuário) não apaga a reserva existente', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p' })
        expect(lista().reserveUrl).toBe(R)
    })
})

describe('editar só a reserva', () => {
    it('não é troca de identidade: mesmo id, sem ledger, sem mexer no carimbo da credencial, sem invalidar caches', () => {
        const antes = saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p' })
        const r = updateStoredPlaylist(antes.id, { reserveUrl: R })
        expect(r.updated).toBe(true)
        expect(r.reserveChanged).toBe(true)
        expect(r.identityChanged).toBe(false)
        expect(r.credentialsChanged).toBe(false)
        expect(r.isActive).toBe(true)
        expect(getRemovedPlaylists()).toEqual({})
        expect(lista().id).toBe(antes.id)
        expect(lista().url).toBe(P)
        expect(lista().credentialsUpdatedAt).toBe(antes.credentialsUpdatedAt)
        expect((store.get('auth') as { url: string; reserveUrl?: string })).toMatchObject({ url: P, reserveUrl: R })
    })

    it('reserva vazia apaga; patch sem o campo mantém', () => {
        const e = saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        expect(updatePlaylist([e], e.id, { name: 'B' }).entry?.reserveUrl).toBe(R)
        const apagada = updateStoredPlaylist(e.id, { reserveUrl: '' })
        expect(apagada.reserveChanged).toBe(true)
        expect(lista().reserveUrl).toBeUndefined()
        expect('reserveUrl' in (store.get('auth') as object)).toBe(false)
    })

    it('patch igual ao que existe não é mudança', () => {
        const e = saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        expect(diffPlaylistPatch(e, { reserveUrl: R }).reserveChanged).toBe(false)
        expect(updatePlaylist([e], e.id, { reserveUrl: R }).reason).toBe('unchanged')
    })
})

describe('backup e sync', () => {
    function viaArquivo() {
        const arquivo = JSON.stringify(collectBackup(exportPlaylistsForBackup().map(toBackupPlaylist)))
        return applyBackup(JSON.parse(arquivo)).playlists.map(toPlaylistImport)
    }

    it('a reserva atravessa export → arquivo → import numa máquina limpa', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        const noArquivo = viaArquivo()
        maquinaLimpa()
        importPlaylistsFromBackup(noArquivo)
        expect(lista().reserveUrl).toBe(R)
        expect(lista().url).toBe(P)
    })

    it('arquivo antigo, sem o campo, NÃO apaga a reserva que já existe aqui', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        const antigo = [{ name: 'A', url: P, username: 'u', password: 'p' }]
        importPlaylistsFromBackup(antigo)
        expect(lista().reserveUrl).toBe(R)
        // E também quando o arquivo traz credencial mais nova (caminho do upsert).
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'nova', credentialsUpdatedAt: Date.now() + 10_000 }])
        expect(lista().password).toBe('nova')
        expect(lista().reserveUrl).toBe(R)
    })

    it('lista que já existe aqui sem reserva recebe a do arquivo (preenche o vazio, não troca)', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p' })
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R }])
        expect(lista().reserveUrl).toBe(R)
        expect((store.get('auth') as { reserveUrl?: string }).reserveUrl).toBe(R)
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://outra.exemplo' }])
        expect(lista().reserveUrl).toBe(R)
    })

    it('valor vindo de arquivo é validado: só http/https e tamanho razoável', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p' })
        for (const ruim of ['ftp://x.com', 'file:///etc/passwd', 'javascript:alert(1)', `http://x.com/${'a'.repeat(3000)}`]) {
            importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: ruim }])
            expect(lista().reserveUrl).toBeUndefined()
        }
        // E já na entrada do renderer, antes de chegar ao main.
        const limpo = sanitizeBackupPlaylists([
            { name: 'A', url: P, username: 'u', passwordB64: encodePlaylistPassword('p'), reserveUrl: 'ftp://x.com' },
            { name: 'B', url: P + '2', username: 'u', passwordB64: encodePlaylistPassword('p'), reserveUrl: R },
        ])
        expect(limpo[0].reserveUrl).toBeUndefined()
        expect(limpo[1].reserveUrl).toBe(R)
    })

    it('M3U e Stalker não levam reserva', () => {
        const limpo = sanitizeBackupPlaylists([
            { name: 'M', url: 'http://m.com/a.m3u', username: 'x', passwordB64: encodePlaylistPassword('p'), type: 'm3u', reserveUrl: R },
        ])
        expect(limpo[0].reserveUrl).toBeUndefined()
    })

    it('editar a reserva carimba reserveUpdatedAt; o export leva o carimbo', () => {
        const e = saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p' })
        expect(lista().reserveUpdatedAt).toBeUndefined()
        updateStoredPlaylist(e.id, { reserveUrl: R })
        expect(lista().reserveUpdatedAt).toBeGreaterThan(0)
        expect(exportPlaylistsForBackup()[0].reserveUpdatedAt).toBe(lista().reserveUpdatedAt)
    })

    it('reserva trocada ou apagada na outra máquina chega aqui (a edição mais nova vale)', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        const antes = lista().reserveUpdatedAt as number
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://nova.exemplo', reserveUpdatedAt: antes + 5000 }])
        expect(lista().reserveUrl).toBe('http://nova.exemplo')
        expect((store.get('auth') as { reserveUrl?: string }).reserveUrl).toBe('http://nova.exemplo')
        // Apagada lá: arquivo com carimbo mais novo e sem reserva.
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUpdatedAt: Date.now() + 60_000 }])
        expect(lista().reserveUrl).toBeUndefined()
    })

    it('carimbo mais velho não vence a edição de cá; arquivo sem carimbo nunca apaga nem troca', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        const aqui = lista().reserveUpdatedAt as number
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://velha.exemplo', reserveUpdatedAt: aqui - 1000 }])
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUpdatedAt: aqui - 1000 }])
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p' }])
        expect(lista().reserveUrl).toBe(R)
    })

    it('relógio adiantado de outra máquina não trava as edições daqui', () => {
        const e = saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        const futuro = Date.now() + 10 * 86_400_000
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://futuro.exemplo', reserveUpdatedAt: futuro }])
        expect(lista().reserveUrl).toBe('http://futuro.exemplo')
        updateStoredPlaylist(e.id, { reserveUrl: R })
        expect(lista().reserveUrl).toBe(R)
        // O arquivo de lá é relido a cada ciclo: não pode desfazer a edição daqui.
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://futuro.exemplo', reserveUpdatedAt: futuro }])
        expect(lista().reserveUrl).toBe(R)
        // E a daqui chega lá: o carimbo dela é maior que o do futuro.
        expect(exportPlaylistsForBackup()[0].reserveUpdatedAt as number).toBeGreaterThan(futuro)
    })

    it('importar um arquivo velho não esconde a edição mais nova de lá', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p' })
        const t = Date.now() - 60_000
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://um.exemplo', reserveUpdatedAt: t }])
        expect(lista().reserveUrl).toBe('http://um.exemplo')
        // Editada lá 10 s depois do arquivo que já lemos, mas antes de agora.
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://dois.exemplo', reserveUpdatedAt: t + 10_000 }])
        expect(lista().reserveUrl).toBe('http://dois.exemplo')
        // Apagada lá: o arquivo antigo, relido, não a traz de volta.
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUpdatedAt: t + 20_000 }])
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://dois.exemplo', reserveUpdatedAt: t + 10_000 }])
        expect(lista().reserveUrl).toBeUndefined()
    })

    it('lista nova importada de quem APAGOU a reserva: um arquivo mais velho não a traz de volta', () => {
        const t = Date.now() - 60_000
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUpdatedAt: t }])
        importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://velha.exemplo', reserveUpdatedAt: t - 5000 }])
        expect(lista().reserveUrl).toBeUndefined()
    })

    it('carimbo absurdo no arquivo é ignorado', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        for (const ruim of [Number.MAX_VALUE, Number.MAX_SAFE_INTEGER, -1, 1.5, Number.NaN]) {
            importPlaylistsFromBackup([{ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: 'http://x.exemplo', reserveUpdatedAt: ruim }])
        }
        expect(lista().reserveUrl).toBe(R)
    })

    it('o carimbo atravessa o renderer (arquivo de backup)', () => {
        saveAndActivatePlaylist({ name: 'A', url: P, username: 'u', password: 'p', reserveUrl: R })
        const stamp = lista().reserveUpdatedAt
        const noArquivo = [toBackupPlaylist(exportPlaylistsForBackup()[0])]
        expect(noArquivo[0].reserveUpdatedAt).toBe(stamp)
        expect(sanitizeBackupPlaylists(JSON.parse(JSON.stringify(noArquivo)))[0].reserveUpdatedAt).toBe(stamp)
        expect(toPlaylistImport(noArquivo[0]).reserveUpdatedAt).toBe(stamp)
    })
})
