import { describe, it, expect } from 'vitest'
import { formatRemaining } from './formatRemaining'
import pt from '../locales/ui/pt.json'
import en from '../locales/ui/en.json'
import es from '../locales/ui/es.json'

/** N088 — o texto de "quanto falta" sai igual ao de antes nos 3 idiomas. */
const tradutor = (home: Record<string, string>) => (_s: string, k: string) => home[k]

describe('formatRemaining', () => {
    it('menos de uma hora mostra so os minutos', () => {
        expect(formatRemaining(tradutor(pt.home), 0, 45 * 60)).toBe('45 min restantes')
        expect(formatRemaining(tradutor(en.home), 0, 45 * 60)).toBe('45 min remaining')
        expect(formatRemaining(tradutor(es.home), 0, 45 * 60)).toBe('45 min restantes')
    })

    it('uma hora ou mais mostra horas e minutos', () => {
        expect(formatRemaining(tradutor(pt.home), 600, 600 + 2 * 3600 + 5 * 60)).toBe('2h 5min restantes')
        expect(formatRemaining(tradutor(en.home), 0, 3600)).toBe('1h 0min remaining')
        expect(formatRemaining(tradutor(es.home), 0, 3 * 3600 + 59 * 60 + 59)).toBe('3h 59min restantes')
    })

    it('tempo ja passado da duracao nao fica negativo', () => {
        expect(formatRemaining(tradutor(pt.home), 500, 100)).toBe('0 min restantes')
    })
})
