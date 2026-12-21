import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Guarda da divisao do LiveTV.tsx em hooks e componentes (src/pages/liveTv/).
 * A divisao nao pode mudar comportamento; estas linhas eram o que nenhum outro
 * teste cobria depois que o codigo trocou de arquivo. Le o fonte porque o
 * repositorio nao monta a pagina inteira em jsdom.
 */
const raiz = path.resolve(__dirname, '..')
const ler = (rel: string) => fs.readFileSync(path.join(raiz, rel), 'utf8')

describe('LiveTV dividida: o que mudou de arquivo continua igual', () => {
    it('o guia segue o canal escolhido OU o que toca, e o efeito depende de primitivas', () => {
        const src = ler('src/pages/liveTv/useLiveEpg.ts')
        expect(src).toContain('const epgChannel = selectedChannel ?? playingChannel')
        expect(src).toContain('[epgKey, epgChannelId, epgChannelName, epgStreamId, epgMemo]')
        expect(src).not.toContain('[epgChannel]')
    })

    it('a previa nao roda com o player real aberto e destroi o Hls na saida', () => {
        const src = ler('src/pages/liveTv/usePreviewPlayer.ts')
        expect(src).toContain('!selectedChannel || playingChannel) return')
        expect(src).toContain('hls?.destroy()')
    })

    it('o pedido do celular espera a lista carregar e a saida avisa o guia vazio', () => {
        const src = ler('src/pages/liveTv/useRemoteMediaControl.ts')
        expect(src).toContain('zapStreamsRef.current.length === 0 && !streamsLoadedRef.current')
        expect(src).toContain("'web-remote:guide', { channels: [], playingId: '', epg: null }")
    })

    it('a pagina chama os hooks e so mostra o botao infantil fora de perfil infantil', () => {
        const src = ler('src/pages/LiveTV.tsx')
        expect(src).toContain('useLiveEpg(selectedChannel, playingChannel)')
        expect(src).toContain('usePreviewPlayer({ selectedChannel, playingChannel, previewVideoRef, buildLiveStreamUrl })')
        expect(src).toContain('canToggleKids={!isKidsProfile && hasKidsProfiles}')
    })

    it('o calculo de itens por pagina guarda o minimo de 3 linhas', () => {
        const src = ler('src/pages/liveTv/useItemsPerPage.ts')
        expect(src).toContain('Math.max(3, Math.ceil(availableHeight / (CARD_HEIGHT + GRID_GAP)) + 3)')
    })

    it('buildLiveStreamUrl e funcao de modulo (identidade estavel)', () => {
        const src = ler('src/pages/liveTv/buildLiveStreamUrl.ts')
        expect(src).toContain('export async function buildLiveStreamUrl')
        expect(ler('src/pages/LiveTV.tsx')).not.toMatch(/const buildLiveStreamUrl\s*=/)
    })
})
