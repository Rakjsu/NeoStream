import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { algumaJanelaComSom, updateInstallDecision } from './updateInstallPolicy'

describe('updateInstallDecision', () => {
    const livre = { hasMedia: false, activeRecordings: 0, castActive: false }

    it('instala sozinho quando nada está em uso', () => {
        expect(updateInstallDecision(livre)).toBe('install')
    })
    it('adia com vídeo aberto', () => {
        expect(updateInstallDecision({ ...livre, hasMedia: true })).toBe('defer')
    })
    it('adia com gravação rodando', () => {
        expect(updateInstallDecision({ ...livre, activeRecordings: 1 })).toBe('defer')
    })
    it('adia com cast ativo', () => {
        expect(updateInstallDecision({ ...livre, castActive: true })).toBe('defer')
    })
    it('adia com PiP, multi-view destacado ou mpv vivo (o main enxerga sem media:state)', () => {
        expect(updateInstallDecision({ ...livre, externalPlayback: true })).toBe('defer')
        expect(updateInstallDecision({ ...livre, externalPlayback: false })).toBe('install')
    })
    it('som em qualquer janela conta; janela destruida ou que lanca nao derruba a decisao', () => {
        const janela = (som: boolean, destruida = false) => ({
            isDestroyed: () => destruida,
            webContents: { isCurrentlyAudible: () => { if (destruida) throw new Error('Object has been destroyed'); return som } },
        })
        const lanca = { isDestroyed: () => false, webContents: { isCurrentlyAudible: (): boolean => { throw new Error('destroyed') } } }
        expect(algumaJanelaComSom([])).toBe(false)
        expect(algumaJanelaComSom([janela(false), janela(true, true), lanca])).toBe(false)
        expect(algumaJanelaComSom([janela(false), janela(true)])).toBe(true)
    })
})

describe('autoUpdater consulta a política antes de reiniciar', () => {
    const src = fs.readFileSync(path.join(__dirname, 'autoUpdater.ts'), 'utf-8')
    it('só chama quitAndInstall depois de updateInstallDecision e avisa a tela ao adiar', () => {
        expect(src.indexOf('updateInstallDecision({')).toBeGreaterThan(-1)
        expect(src.indexOf('updateInstallDecision({')).toBeLessThan(src.indexOf('quitAndInstall(true, true)'))
        expect(src).toContain("'update:install-deferred'")
    })
    it('ao adiar, avisa a tela e SAI antes de quitAndInstall', () => {
        const bloco = src.slice(src.indexOf("if (decisao === 'defer')"), src.indexOf('quitAndInstall(true, true)'))
        expect(bloco).toMatch(/update:install-deferred[\s\S]*return;/)
    })
    it('a política lê o estado real do player, das gravações e do cast', () => {
        expect(src).toMatch(/hasMedia:\s*hasMediaOpen\(\)/)
        expect(src).toMatch(/activeRecordings:\s*activeRecordingCount\(\)/)
        expect(src).toMatch(/castActive:\s*isCastSessionActive\(\)/)
        expect(src).toMatch(/externalPlayback:\s*hasDetachedPlaybackWindow\(\)\s*\|\|\s*isMpvRunning\(\)\s*\|\|\s*algumaJanelaComSom\(BrowserWindow\.getAllWindows\(\)\)/)
        const tray = fs.readFileSync(path.join(__dirname, 'trayMode.ts'), 'utf-8')
        expect(tray).toMatch(/hasMediaOpen\(\)[^{]*\{\s*return mediaState\.hasMedia/)
    })
    it('o canal está liberado no preload', () => {
        const pre = fs.readFileSync(path.join(__dirname, 'preload.ts'), 'utf-8')
        expect(pre).toContain("'update:install-deferred'")
    })
})
