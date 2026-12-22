/**
 * runFfmpeg (#N133) com um "ffmpeg" de mentira: o próprio node rodando um
 * script curto. Processo real, sem mock de spawn.
 */
import { describe, it, expect } from 'vitest'
import { runFfmpeg, FfmpegRunError } from './runFfmpeg'

const node = process.execPath
const js = (code: string) => ['-e', code]

describe('runFfmpeg', () => {
    it('código 0 resolve', async () => {
        await expect(runFfmpeg(node, js('process.exit(0)'))).resolves.toBeUndefined()
    })

    it('código != 0 rejeita com o fim do stderr', async () => {
        const e = await runFfmpeg(node, js('console.error("boom: arquivo ruim"); process.exit(3)')).catch(x => x)
        expect(e).toBeInstanceOf(FfmpegRunError)
        expect(e.reason).toBe('exit')
        expect(e.code).toBe(3)
        expect(e.message).toContain('boom: arquivo ruim')
    })

    it('processo que não existe rejeita (reason spawn)', async () => {
        const e = await runFfmpeg('C:/nao/existe/ffmpeg.exe', []).catch(x => x)
        expect(e.reason).toBe('spawn')
    })

    it('sem nenhuma saída por stallMs: mata e rejeita', async () => {
        const t0 = Date.now()
        const e = await runFfmpeg(node, js('setTimeout(()=>{}, 60000)'), { stallMs: 400 }).catch(x => x)
        expect(e.reason).toBe('stall')
        expect(Date.now() - t0).toBeLessThan(10_000)
    })

    it('conversão LONGA que segue avisando progresso NÃO é morta', async () => {
        // ~3 s no total com stallMs de 2,5 s: só sobrevive se o progresso zera o
        // relógio. A folga é do PRIMEIRO aviso, que inclui o node abrir: com 500 ms
        // e a máquina cheia, o relógio estourava antes de o script começar.
        const script = 'let n=0; const i=setInterval(()=>{ console.log("out_time_ms="+(++n)); if(n===12){clearInterval(i)} }, 250)'
        await expect(runFfmpeg(node, js(script), { stallMs: 2500 })).resolves.toBeUndefined()
    })

    it('totalMs corta quem passou do teto', async () => {
        const e = await runFfmpeg(node, js('setInterval(()=>console.log("x"), 50)'), { totalMs: 400 }).catch(x => x)
        expect(e.reason).toBe('timeout')
    })

    it('AbortSignal cancela (e já abortado nem espera)', async () => {
        const ac = new AbortController()
        const p = runFfmpeg(node, js('setTimeout(()=>{}, 60000)'), { signal: ac.signal })
        setTimeout(() => ac.abort(), 200)
        expect((await p.catch(x => x)).reason).toBe('aborted')
        const e = await runFfmpeg(node, js('setTimeout(()=>{}, 60000)'), { signal: AbortSignal.abort() }).catch(x => x)
        expect(e.reason).toBe('aborted')
    })
})
