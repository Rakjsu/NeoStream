import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { criarLimitador, recuperarJanela, registrarFilhosCaidos } from './recuperaJanela'

function falso() {
    const em = new EventEmitter()
    let destruida = false
    const wc = {
        on: (e: string, f: (...a: unknown[]) => void) => em.on(e, f),
        reload: vi.fn(),
        isDestroyed: () => destruida,
    }
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    return { em, wc, log, destruir: () => { destruida = true } }
}

describe('recuperarJanela (N033)', () => {
    it('render-process-gone: loga motivo/exitCode e recarrega', () => {
        const { em, wc, log } = falso()
        recuperarJanela(wc, { log })
        em.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 139 })
        expect(wc.reload).toHaveBeenCalledTimes(1)
        expect(log.error.mock.calls[0][0]).toContain('crashed')
        expect(log.error.mock.calls[0][0]).toContain('139')
    })

    it('clean-exit não recarrega', () => {
        const { em, wc, log } = falso()
        recuperarJanela(wc, { log })
        em.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
        expect(wc.reload).not.toHaveBeenCalled()
    })

    it('limita a 3 recargas por minuto e volta a liberar depois', () => {
        let t = 0
        const { em, wc, log } = falso()
        recuperarJanela(wc, { log, podeRecarregar: criarLimitador(3, 60_000, () => t) })
        for (let i = 0; i < 5; i++) em.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 })
        expect(wc.reload).toHaveBeenCalledTimes(3)
        t = 61_000
        em.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 })
        expect(wc.reload).toHaveBeenCalledTimes(4)
    })

    it('não recarrega janela destruída', () => {
        const { em, wc, log, destruir } = falso()
        recuperarJanela(wc, { log })
        destruir()
        em.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
        expect(wc.reload).not.toHaveBeenCalled()
    })

    it('não recarrega enquanto o app está fechando', () => {
        const { em, wc, log } = falso()
        let saindo = false
        recuperarJanela(wc, { log, saindo: () => saindo })
        saindo = true
        em.emit('render-process-gone', {}, { reason: 'killed', exitCode: 1 })
        expect(wc.reload).not.toHaveBeenCalled()
    })

    it('crash durante unresponsive recarrega só uma vez', () => {
        vi.useFakeTimers()
        try {
            const { em, wc, log } = falso()
            recuperarJanela(wc, { log, esperaTravadaMs: 1000 })
            em.emit('unresponsive')
            em.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
            vi.advanceTimersByTime(2000)
            expect(wc.reload).toHaveBeenCalledTimes(1)
        } finally { vi.useRealTimers() }
    })

    it('unresponsive recarrega só se não voltar a responder', () => {
        vi.useFakeTimers()
        try {
            const a = falso()
            recuperarJanela(a.wc, { log: a.log, esperaTravadaMs: 1000 })
            a.em.emit('unresponsive')
            vi.advanceTimersByTime(1000)
            expect(a.wc.reload).toHaveBeenCalledTimes(1)

            const b = falso()
            recuperarJanela(b.wc, { log: b.log, esperaTravadaMs: 1000 })
            b.em.emit('unresponsive')
            vi.advanceTimersByTime(500)
            b.em.emit('responsive')
            vi.advanceTimersByTime(2000)
            expect(b.wc.reload).not.toHaveBeenCalled()
        } finally { vi.useRealTimers() }
    })

    it('child-process-gone é registrado (e clean-exit ignorado)', () => {
        const em = new EventEmitter()
        const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
        registrarFilhosCaidos({ on: (e, f) => em.on(e, f) }, log)
        em.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 5 })
        em.emit('child-process-gone', {}, { type: 'Utility', reason: 'clean-exit', exitCode: 0 })
        expect(log.error).toHaveBeenCalledTimes(1)
        expect(log.error.mock.calls[0][0]).toContain('GPU')
    })

    it('main.ts liga a recuperação na janela e os filhos no app', () => {
        const src = readFileSync(path.join(__dirname, 'main.ts'), 'utf8')
        expect(src).toMatch(/recuperarJanela\(win\.webContents/)
        expect(src).toMatch(/registrarFilhosCaidos\(app/)
        expect(src).toMatch(/saindo: \(\) => appSaindo/)
        expect(src).toMatch(/app\.on\('before-quit', \(\) => \{ appSaindo = true/)
    })
})
