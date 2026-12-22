import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { lerArquivo } from './testHelpers/fonte'

/**
 * A ficha (`ContentDetailModal`) tinha ~1900 linhas, 23 estados e dezenas de
 * efeitos no mesmo corpo. Foi dividida em subcomponentes e hooks em
 * `components/ficha/`. Este guarda impede a volta do arquivo gigante: o modal
 * fica só com a casca e monta as peças.
 *
 * Estrutural (lê fonte) porque o contrato é de organização, não de tela — a
 * tela é coberta pelos testes de montagem da ficha e pelo e2e.
 */
const COMPONENTES = path.join(__dirname, '..', 'src', 'components')
const lerFonte = (...partes: string[]) =>
    lerArquivo(path.join(COMPONENTES, ...partes))

const PECAS = [
    'TrailerDaFicha',
    'ListaDeEpisodios',
    'CabecalhoDaFicha',
    'BotoesDaFicha',
    'MinhaNotaETags',
    'SeletorDeDownloadDaFicha',
    'FaixasTmdbDaFicha',
    'useDadosTmdbDaFicha',
    'useTemporadasDaFicha',
    'useCastDaTemporada',
    'useDownloadsDaFicha',
    'useAvisoDaFicha',
]

/** O botão "Baixar" é montado por `BotoesDaFicha`, não pelo modal. */
const PECAS_DE_APOIO = ['BotaoBaixarDaFicha']

describe('ficha dividida em peças', () => {
    it('o modal fica abaixo de 900 linhas', () => {
        const linhas = lerFonte('ContentDetailModal.tsx').split('\n').length
        expect(linhas).toBeLessThan(900)
    })

    it.each(PECAS)('o modal monta %s', (peca) => {
        expect(lerFonte('ContentDetailModal.tsx')).toContain(`./ficha/${peca}`)
    })

    it.each([...PECAS, ...PECAS_DE_APOIO])('%s existe em components/ficha', (peca) => {
        const existe = ['.tsx', '.ts'].some((ext) => fs.existsSync(path.join(COMPONENTES, 'ficha', peca + ext)))
        expect(existe).toBe(true)
    })

    it('o modal não carrega mais o estado de download nem de temporada', () => {
        const modal = lerFonte('ContentDetailModal.tsx')
        expect(modal).not.toContain('setDownloadStatus')
        expect(modal).not.toContain("invoke('series:get-info'")
        expect(modal).not.toContain('episodiosACaminho')
    })
})
