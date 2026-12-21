import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { History } from './History'
import { GLOBAL_SEARCH_OPEN_KEY } from '../components/GlobalSearch'
import { resetStorageJsonCache } from '../services/storageJsonCache'

/**
 * Clicar numa linha do Historico levava so a GRADE de Filmes/Series, e a
 * pessoa tinha que procurar o titulo de novo. Agora grava o pedido de abertura
 * (o mesmo canal da busca global) e a grade abre a ficha do titulo.
 */
const PERFIL = 'p1'
const PLAYLIST = 'pl1'
const CHAVE_FILMES = `movie_watch_progress_${PERFIL}__pl_${PLAYLIST}`
const CHAVE_SERIES = `series_watch_progress_${PERFIL}__pl_${PLAYLIST}`

const AGORA = Date.now()
const H = 60 * 60 * 1000

/** Telas vizinhas de mentira: e por elas que o teste ve se houve navegacao. */
const TELA_FILMES = 'TELA-VOD'
const TELA_SERIES = 'TELA-SERIES'


function semearLocalStorage() {
    localStorage.clear()
    localStorage.setItem('neostream_active_playlist_id', PLAYLIST)
    localStorage.setItem('neostream_profiles', JSON.stringify({
        activeProfileId: PERFIL,
        profiles: [{ id: PERFIL, name: 'Dono', avatar: '🙂', isKids: false, createdAt: 1 }],
    }))
    localStorage.setItem(CHAVE_FILMES, JSON.stringify([
        {
            movieId: '777', movieName: 'Filme Semeado', profileId: PERFIL,
            currentTime: 600, duration: 6000, progress: 10,
            watchedAt: AGORA - 1 * H, completed: false,
        },
        {
            movieId: '888', movieName: 'Filme Vizinho', profileId: PERFIL,
            currentTime: 300, duration: 6000, progress: 5,
            watchedAt: AGORA - 2 * H, completed: false,
        },
    ]))
    localStorage.setItem(CHAVE_SERIES, JSON.stringify([
        {
            seriesId: '42', seasonNumber: 1, episodeNumber: 3, profileId: PERFIL,
            watchedAt: AGORA - 3 * H, completed: true,
        },
        // Mesma serie, episodio vizinho: a testemunha de que o apagar e cirurgico.
        {
            seriesId: '42', seasonNumber: 1, episodeNumber: 4, profileId: PERFIL,
            watchedAt: AGORA - 4 * H, completed: true,
        },
    ]))
    resetStorageJsonCache()
}

/** O preload nao existe no jsdom: as duas listas de metadados voltam vazias. */
function mockIpcVazio() {
    const fake = {
        invoke: vi.fn(() => Promise.resolve({ success: true, data: [] })),
        send: vi.fn(),
        on: vi.fn(),
        off: vi.fn(),
    }
    ;(window as unknown as { ipcRenderer: unknown }).ipcRenderer = fake
}

let root: Root | null = null
let container: HTMLDivElement | null = null

async function montar() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(
            <MemoryRouter initialEntries={['/dashboard/history']}>
                <Routes>
                    <Route path="/dashboard/history" element={<History />} />
                    <Route path="/dashboard/vod" element={<div>{TELA_FILMES}</div>} />
                    <Route path="/dashboard/series" element={<div>{TELA_SERIES}</div>} />
                </Routes>
            </MemoryRouter>
        )
    })
    // O efeito de metadados resolve dois invokes; um tick real da conta.
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}



function linhas() {
    return Array.from(container!.querySelectorAll('.history-row')) as HTMLElement[]
}

/** Os titulos que a tela esta MOSTRANDO agora (nao o que esta no disco). */

/** O X de uma linha, achado pelo rotulo acessivel (nao pela classe). */


async function clicar(el: HTMLElement) {
    await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}




/** O que sobrou NO DISCO, na forma que da pra comparar item a item. */


beforeEach(() => {
    ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    semearLocalStorage()
    mockIpcVazio()
})

afterEach(async () => {
    if (root) await act(async () => { root!.unmount() })
    container?.remove()
    root = null
    container = null
    localStorage.clear()
    resetStorageJsonCache()
    vi.restoreAllMocks()
})

describe('Historico: clicar na linha abre a ficha', () => {
    beforeEach(() => { sessionStorage.clear() })
    afterEach(() => { sessionStorage.clear() })

    function pedido() {
        return JSON.parse(sessionStorage.getItem(GLOBAL_SEARCH_OPEN_KEY) ?? 'null')
    }

    it('filme: grava {vod, id} e vai para a grade de filmes', async () => {
        await montar()
        await clicar(linhas()[0])
        expect(pedido()).toEqual({ kind: 'vod', id: '777' })
        expect(container!.textContent).toContain(TELA_FILMES)
    })

    it('episodio: grava {series, seriesId} e vai para a grade de series', async () => {
        await montar()
        await clicar(linhas()[2])
        expect(pedido()).toEqual({ kind: 'series', id: '42' })
        expect(container!.textContent).toContain(TELA_SERIES)
    })
})
