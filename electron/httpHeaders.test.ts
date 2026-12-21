import { describe, it, expect } from 'vitest'
import { PROVIDER_USER_AGENT, userAgentDoOpenSubtitles } from './httpHeaders'

describe('httpHeaders', () => {
    it('User-Agent do OpenSubtitles usa a versao informada', () => {
        expect(userAgentDoOpenSubtitles('4.52.0')).toBe('NeoStream v4.52.0')
    })
    it('User-Agent do provedor e de navegador', () => {
        expect(PROVIDER_USER_AGENT).toMatch(/^Mozilla\/5\.0 /)
    })
})
