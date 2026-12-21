import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Guarda estrutural (#N131): no macOS fechar a janela a destrói e o app segue
 * vivo. O main não pode entregar a janela por valor ao updater e ao PiP, e
 * quem usa `win` depois precisa checar janela destruída.
 */
const ler = (nome: string) =>
    fs.readFileSync(path.join(__dirname, nome), 'utf-8').split(String.fromCharCode(13)).join('')

describe('main.ts e a janela que pode ser destruída', () => {
    const main = ler('main.ts')

    it('updater e PiP recebem a janela por getter, sem exigir janela na hora do start', () => {
        expect(main).toContain('initializeAutoUpdater(() => win)')
        expect(main).toContain('setupPipHandlers(() => win)')
    })

    it('second-instance ignora janela destruída', () => {
        const i = main.indexOf("app.on('second-instance'")
        expect(i).toBeGreaterThan(-1)
        expect(main.slice(i, i + 200)).toContain('win.isDestroyed()')
    })

    it("a janela solta a referencia no 'closed' sem apagar uma janela mais nova", () => {
        expect(main).toMatch(/on\('closed', \(\) => \{ if \(win === janelaCriada\) win = null \}\)/)
    })
})

describe('system:set-config passa pelo filtro', () => {
    it('trayMode filtra o que o renderer manda', () => {
        expect(ler('trayMode.ts')).toContain('setConfig(filtrarConfigDoSistema(partial)')
    })
})
