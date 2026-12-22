/**
 * dlna-devices.json: leitura do arquivo antigo e gravacao tmp + rename (N063).
 */
import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const estado = vi.hoisted(() => ({
    pasta: '',
    handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
}))

vi.mock('electron', () => ({
    app: { getPath: () => estado.pasta },
    ipcMain: {
        handle: (canal: string, fn: (...args: unknown[]) => Promise<unknown>) => { estado.handlers.set(canal, fn) },
        on: () => undefined,
    },
}))
vi.mock('./logger', () => ({
    default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('./certificatePolicy', () => ({
    resolveProviderHttpsAgent: async () => undefined,
    getCertificateSettings: () => ({ approvedProviderHosts: [] }),
}))
vi.mock('./ffmpegPath', () => ({ resolveFfmpegPath: () => null }))

describe('dlna-devices.json', () => {
    it('le o arquivo antigo e regrava sem deixar .tmp', async () => {
        estado.pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'dlna-dev-'))
        const arquivo = path.join(estado.pasta, 'dlna-devices.json')
        const antigo = [
            { id: 'manual-1.2.3.4-9000', name: 'Sala', host: '1.2.3.4', port: 9000 },
            { id: 'manual-1.2.3.5-9000', name: 'Quarto', host: '1.2.3.5', port: 9000 },
        ]
        fs.writeFileSync(arquivo, JSON.stringify(antigo))

        const dlna = await import('./dlnaHandlers')
        dlna.setupDLNAHandlers()

        const lista = await estado.handlers.get('dlna:get-devices')!({}) as { devices: { id: string }[] }
        expect(lista.devices.map(d => d.id)).toEqual(antigo.map(d => d.id))

        await estado.handlers.get('dlna:remove-device')!({}, { deviceId: 'manual-1.2.3.4-9000' })
        const gravado = JSON.parse(fs.readFileSync(arquivo, 'utf8')) as { id: string }[]
        expect(gravado.map(d => d.id)).toEqual(['manual-1.2.3.5-9000'])
        expect(fs.existsSync(`${arquivo}.tmp`)).toBe(false)

        dlna.teardownDlna()
        fs.rmSync(estado.pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 })
    })

    it('grava via tmp + rename (guarda estrutural)', () => {
        const fonte = fs.readFileSync(path.join(__dirname, 'dlnaHandlers.ts'), 'utf8')
        expect(fonte).not.toMatch(/createRequire|require\('/)
        expect(fonte).toContain('fs.renameSync(tmpPath, savePath)')
    })
})
