import { describe, it, expect } from 'vitest'
import { filtrarConfigDeAtualizacao, filtrarConfigDoSistema } from './configFilters'

describe('configFilters', () => {
    it('atualizacao: aceita so valores validos', () => {
        expect(filtrarConfigDeAtualizacao({ checkFrequency: '1-day', autoInstall: false, skippedVersion: '4.1.0', lastCheck: 9 }))
            .toEqual({ checkFrequency: '1-day', autoInstall: false, skippedVersion: '4.1.0' })
        expect(filtrarConfigDeAtualizacao({ checkFrequency: 'x', autoInstall: 1 })).toEqual({})
        expect(filtrarConfigDeAtualizacao(null)).toEqual({})
    })
    it('sistema: aceita so booleanos e hardwareAcceleration', () => {
        expect(filtrarConfigDoSistema({ closeToTray: false, openAtLogin: 'x', outra: 1 })).toEqual({ closeToTray: false })
        expect(filtrarConfigDoSistema(undefined)).toEqual({})
    })
})
