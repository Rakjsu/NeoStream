import { describe, it, expect } from 'vitest'
import { userAgentDoOpenSubtitles } from './httpHeaders'

describe('httpHeaders', () => {
    it('User-Agent do OpenSubtitles usa a versao informada', () => {
        expect(userAgentDoOpenSubtitles('4.52.0')).toBe('NeoStream v4.52.0')
    })
})
