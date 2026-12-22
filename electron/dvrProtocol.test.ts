import { describe, it, expect } from 'vitest'
import { recordingFilename, buildRecordingArgs, parseFfmpegTime, formatRecDuration, buildMp4RemuxArgs, buildThumbnailArgs, mp4PathFor, renameTargetName, isSameRecordingFile, uniqueRecordingFile, isRecordingStalled, RECORDING_STALL_MS, isHttpStreamUrl, isRecordableStreamUrl, buildClipArgs } from './dvrProtocol'

describe('recordingFilename', () => {
    it('keeps the channel name and stamps date/time', () => {
        const name = recordingFilename('Globo HD', new Date(2026, 6, 1, 21, 5))
        expect(name).toBe('Globo HD - 2026-07-01 21h05.ts')
    })

    it('strips characters Windows rejects', () => {
        const name = recordingFilename('ESPN* <BR>: "1"?', new Date(2026, 0, 2, 8, 0))
        expect(name).toBe('ESPN BR 1 - 2026-01-02 08h00.ts')
    })

    it('falls back for empty names and caps length', () => {
        expect(recordingFilename('', new Date(2026, 0, 1, 0, 0))).toMatch(/^canal - /)
        const long = recordingFilename('x'.repeat(200), new Date(2026, 0, 1, 0, 0))
        expect(long.length).toBeLessThan(110)
    })
})

describe('buildRecordingArgs', () => {
    it('copies codecs into mpegts with reconnects', () => {
        const args = buildRecordingArgs('http://host/live/1.m3u8', 'C:/rec/out.ts')
        expect(args).toContain('-i')
        expect(args[args.indexOf('-i') + 1]).toBe('http://host/live/1.m3u8')
        expect(args).toContain('copy')
        expect(args).toContain('mpegts')
        expect(args[args.length - 1]).toBe('C:/rec/out.ts')
        expect(args).toContain('-reconnect')
    })
})

describe('parseFfmpegTime', () => {
    it('parses the time= field from ffmpeg progress lines', () => {
        expect(parseFfmpegTime('frame=  100 fps=25 time=00:01:30.52 bitrate=...')).toBe(90)
        expect(parseFfmpegTime('time=01:00:05.00')).toBe(3605)
    })

    it('returns null when absent', () => {
        expect(parseFfmpegTime('opening stream...')).toBeNull()
    })
})

describe('formatRecDuration', () => {
    it('formats mm:ss and h:mm:ss', () => {
        expect(formatRecDuration(65)).toBe('01:05')
        expect(formatRecDuration(3661)).toBe('1:01:01')
        expect(formatRecDuration(-5)).toBe('00:00')
    })
})

describe('remux e thumbnail (D60)', () => {
    it('buildMp4RemuxArgs copia codecs pra .mp4 com faststart', () => {
        const args = buildMp4RemuxArgs('C:/rec/a.ts', 'C:/rec/a.mp4')
        expect(args).toContain('-c')
        expect(args[args.indexOf('-c') + 1]).toBe('copy')
        expect(args).toContain('+faststart')
        expect(args[args.length - 1]).toBe('C:/rec/a.mp4')
    })

    it('buildThumbnailArgs pega 1 frame no offset pedido (nunca negativo)', () => {
        const args = buildThumbnailArgs('a.ts', 'a.jpg', 45)
        expect(args[args.indexOf('-ss') + 1]).toBe('45')
        expect(args[args.indexOf('-vframes') + 1]).toBe('1')
        const clamped = buildThumbnailArgs('a.ts', 'a.jpg', -5)
        expect(clamped[clamped.indexOf('-ss') + 1]).toBe('0')
    })

    it('mp4PathFor troca só a extensão final .ts', () => {
        expect(mp4PathFor('C:/rec/Globo - 2026.ts')).toBe('C:/rec/Globo - 2026.mp4')
        expect(mp4PathFor('C:/rec/arquivo.ts.ts')).toBe('C:/rec/arquivo.ts.mp4')
    })
})

describe('renameTargetName + isSameRecordingFile', () => {
    it('o nome de volta igual produz o MESMO arquivo', () => {
        expect(renameTargetName('Jogo', 'C:/rec/Jogo.ts')).toBe('Jogo.ts')
        expect(renameTargetName('Jogo', 'C:/rec/Jogo.mp4')).toBe('Jogo.mp4')
    })

    it('espaço nas pontas e espaço duplicado não criam nome novo', () => {
        expect(renameTargetName('  Final  da   Copa  ', 'C:/rec/Final da Copa.ts')).toBe('Final da Copa.ts')
    })

    it('rename de verdade preserva a extensão do arquivo atual', () => {
        expect(renameTargetName('Final', 'C:/rec/Jogo.mp4')).toBe('Final.mp4')
    })

    it('tira o que o Windows não aceita em nome de arquivo', () => {
        expect(renameTargetName('Jogo: Brasil/Itália?', 'C:/rec/x.ts')).toBe('Jogo BrasilItália.ts')
    })

    it('nome que vira vazio devolve vazio (o handler recusa)', () => {
        expect(renameTargetName('   ', 'C:/rec/x.ts')).toBe('')
        expect(renameTargetName('???', 'C:/rec/x.ts')).toBe('')
    })

    it('no Windows, trocar só a caixa é o MESMO arquivo', () => {
        // O CI roda em Linux, então a plataforma entra por parâmetro: sem
        // isto, metade da regra nunca seria exercitada.
        expect(isSameRecordingFile('C:/rec/Jogo.ts', 'C:/rec/jogo.ts', 'win32')).toBe(true)
        expect(isSameRecordingFile('C:/rec/Jogo.ts', 'C:/rec/Final.ts', 'win32')).toBe(false)
    })

    it('em sistema sensível à caixa, são arquivos diferentes', () => {
        // Comparar sem caixa aqui faria o rename passar POR CIMA do vizinho.
        expect(isSameRecordingFile('/rec/Jogo.ts', '/rec/jogo.ts', 'linux')).toBe(false)
        expect(isSameRecordingFile('/rec/Jogo.ts', '/rec/Jogo.ts', 'linux')).toBe(true)
    })
})

describe('rw_timeout e vigia de stream parado', () => {
    it('os args trazem -rw_timeout antes da entrada', () => {
        const args = buildRecordingArgs('http://host/1.m3u8', 'out.ts')
        const i = args.indexOf('-rw_timeout')
        expect(i).toBeGreaterThan(-1)
        expect(i).toBeLessThan(args.indexOf('-i'))
        expect(Number(args[i + 1])).toBeGreaterThan(0)
    })

    it('isRecordingStalled só dispara no limite', () => {
        expect(isRecordingStalled(0, RECORDING_STALL_MS - 1)).toBe(false)
        expect(isRecordingStalled(0, RECORDING_STALL_MS)).toBe(true)
    })
})

describe('uniqueRecordingFile', () => {
    it('devolve o próprio caminho se está livre', () => {
        expect(uniqueRecordingFile('/r/a.ts', () => false)).toBe('/r/a.ts')
    })
    it('acrescenta (2), (3) antes da extensão', () => {
        const taken = new Set(['/r/a.ts', '/r/a (2).ts'])
        expect(uniqueRecordingFile('/r/a.ts', c => taken.has(c))).toBe('/r/a (3).ts')
    })
})

describe('gravação de rtmp, rtsp e udp', () => {
    /** Tudo que vem antes do `-i`, sem o `-hide_banner -loglevel info`. */
    const entrada = (url: string) => {
        const args = buildRecordingArgs(url, 'o.ts')
        return args.slice(args.indexOf('info') + 1, args.indexOf('-i'))
    }
    const lista = (url: string) => {
        const e = entrada(url)
        return e[e.indexOf('-protocol_whitelist') + 1].split(',')
    }

    it('isRecordableStreamUrl aceita os tipos de transmissão e nada que leia o disco', () => {
        for (const u of ['http://h/1.m3u8', 'HTTPS://h/1', 'rtmp://h/a/b', 'rtmps://h/a', 'rtsp://h:554/x', 'RTSPS://h/x', 'udp://@239.0.0.1:1234']) {
            expect(isRecordableStreamUrl(u)).toBe(true)
        }
        for (const u of ['file:///C:/x', 'concat:a|b', 'subfile:,,x', 'data:x', 'rtmp:/h', 'xrtmp://h', 'C:\\x.ts', '', undefined, 5]) {
            expect(isRecordableStreamUrl(u)).toBe(false)
        }
    })

    // O ffmpeg sai na hora com "Option reconnect not found" (e, no rtsp,
    // "Option rw_timeout not found"): conferido com o binário e transmissões locais.
    it.each(['rtmp://h/a', 'rtmps://h/a', 'rtsp://h/a', 'rtsps://h/a', 'udp://1.2.3.4:1'])('%s não leva opção que só existe em http', (url) => {
        expect(entrada(url).some(a => a.startsWith('-reconnect'))).toBe(false)
        expect(entrada(url).includes('-rw_timeout')).toBe(!url.startsWith('rtsp'))
        expect(entrada(url).includes('-timeout')).toBe(url.startsWith('rtsp'))
    })

    it('cada tipo libera só o que usa por baixo, nunca o disco', () => {
        expect(lista('udp://1.2.3.4:1')).toEqual(['udp'])
        expect(lista('rtsp://h/a')).toEqual(expect.arrayContaining(['rtp', 'udp', 'tcp']))
        expect(lista('rtmps://h/a')).toEqual(expect.arrayContaining(['rtmps', 'tls', 'tcp']))
        for (const url of ['http://h/1', 'rtmp://h/a', 'rtsp://h/a', 'udp://1.2.3.4:1']) {
            for (const p of ['file', 'concat', 'subfile', 'data', 'pipe']) expect(lista(url)).not.toContain(p)
        }
    })

    it('http continua com as mesmas opções de sempre', () => {
        expect(entrada('http://h/1.m3u8')).toEqual([
            '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10',
            '-rw_timeout', '30000000', '-protocol_whitelist', 'http,https,tcp,tls,crypto,hls',
        ])
    })
})

describe('só http/https na entrada do ffmpeg (#N066)', () => {
    it('isHttpStreamUrl aceita http/https e recusa o resto', () => {
        expect(isHttpStreamUrl('http://h/1.m3u8')).toBe(true)
        expect(isHttpStreamUrl('HTTPS://h/1.ts')).toBe(true)
        for (const u of ['file:///C:/x', 'concat:a|b', 'rtmp://h/a', 'udp://1.2.3.4:1', 'C:\\x.ts', '', undefined, 5]) {
            expect(isHttpStreamUrl(u)).toBe(false)
        }
    })

    it('gravação e clipe põem o whitelist ANTES do -i', () => {
        for (const args of [buildRecordingArgs('http://h/1', 'o.ts'), buildClipArgs('http://h/1', 1, 5, 'o.mp4')]) {
            const w = args.indexOf('-protocol_whitelist')
            expect(w).toBeGreaterThan(-1)
            expect(w).toBeLessThan(args.indexOf('-i'))
            expect(args[w + 1]).not.toMatch(/file|concat|subfile|data/)
            expect(args[w + 1]).toContain('https')
        }
    })
})
