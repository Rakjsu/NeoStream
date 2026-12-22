// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { History } from './History'
import { indexarSoOsDoHistorico } from './historicoMetadados'
import { resetStorageJsonCache } from '../services/storageJsonCache'

/**
 * N142 — o Historico guardava o catalogo inteiro em Maps so para achar nome e
 * capa de poucas entradas, e pedia as duas listas uma depois da outra.
 */

describe('indexarSoOsDoHistorico', () => {
    const catalogo = [{ id: 1, n: 'a' }, { id: '2', n: 'b' }, { id: 3, n: 'c' }]

    it('guarda so os ids que estao no historico (numero e texto casam)', () => {
        const mapa = indexarSoOsDoHistorico(catalogo, x => x.id, new Set(['2', '3']))
        expect([...mapa.keys()]).toEqual(['2', '3'])
        expect(mapa.get('3')?.n).toBe('c')
    })

    it('historico vazio nao guarda nada', () => {
        expect(indexarSoOsDoHistorico(catalogo, x => x.id, new Set()).size).toBe(0)
    })
})

const PERFIL = 'p1'
const PLAYLIST = 'pl1'

function semear() {
    localStorage.clear()
    localStorage.setItem('neostream_active_playlist_id', PLAYLIST)
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: PERFIL,
        profiles: [{ id: PERFIL, name: 'Dono', avatar: '🙂', isKids: false, createdAt: 1 }],
    }))
    localStorage.setItem(`movie_watch_progress_${PERFIL}__pl_${PLAYLIST}`, JSON.stringify([
        { movieId: '777', movieName: 'Nome Antigo', profileId: PERFIL, currentTime: 600, duration: 6000, progress: 10, watchedAt: Date.now(), completed: false },
    ]))
    resetStorageJsonCache()
}

let root: Root | null = null
let container: HTMLDivElement | null = null

beforeEach(() => {
    ; (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    semear()
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    localStorage.clear()
    resetStorageJsonCache()
})

describe('Historico: metadados', () => {
    it('pede series e filmes ao mesmo tempo e usa o nome do catalogo', async () => {
        const pendentes = new Map<string, (v: unknown) => void>()
        const invoke = vi.fn((canal: string) => new Promise(res => { pendentes.set(canal, res) }))
            ; (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn() }

        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => { root!.render(<MemoryRouter><History /></MemoryRouter>) })

        // As duas chamadas saem antes de qualquer resposta chegar.
        expect([...pendentes.keys()].sort()).toEqual(['streams:get-series', 'streams:get-vod'])

        await act(async () => {
            pendentes.get('streams:get-series')!({ success: true, data: [] })
            pendentes.get('streams:get-vod')!({
                success: true,
                data: [
                    { stream_id: 1, name: 'Outro Filme' },
                    { stream_id: 777, name: 'Nome do Catalogo' },
                ],
            })
        })
        expect(container.textContent).toContain('Nome do Catalogo')
        expect(container.textContent).not.toContain('Nome Antigo')
    })
})
