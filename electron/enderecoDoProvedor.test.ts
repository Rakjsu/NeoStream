import { describe, it, expect } from 'vitest'
import { apararCredencial, arrumarEnderecoDoProvedor } from './enderecoDoProvedor'

describe('arrumarEnderecoDoProvedor', () => {
    it.each([
        ['espaço no fim', 'http://provedor.example/ ', 'http://provedor.example/'],
        ['quebra de linha e espaço no começo', ' \n http://provedor.example:8080\r\n', 'http://provedor.example:8080'],
        ['caractere invisível da cópia', '\u200Bhttp://provedor.example/\uFEFF', 'http://provedor.example/'],
        ['sem http://', 'provedor.example', 'http://provedor.example'],
        ['sem http://, com porta', 'provedor.example:8080', 'http://provedor.example:8080'],
        ['link da lista M3U inteiro', 'http://provedor.example:80/get.php?username=u&password=p&type=m3u_plus', 'http://provedor.example:80'],
        ['player_api.php colado', 'https://provedor.example/player_api.php', 'https://provedor.example'],
        ['pasta antes do arquivo é mantida', 'http://provedor.example/painel/get.php?username=u', 'http://provedor.example/painel'],
        ['barras repetidas no fim', 'http://provedor.example//', 'http://provedor.example/'],
    ])('%s', (_caso, colado, esperado) => {
        expect(arrumarEnderecoDoProvedor(colado)).toBe(esperado)
    })

    it.each(['http://provedor.example/', 'http://provedor.example:8080', 'https://provedor.example/pasta/', 'HTTP://provedor.example'])(
        'endereço que já estava certo não muda: %s (a lista salva é achada pelo texto exato)', url => {
            expect(arrumarEnderecoDoProvedor(url)).toBe(url)
        })

    it('vazio ou ausente continua vazio', () => {
        expect(arrumarEnderecoDoProvedor('   ')).toBe('')
        expect(arrumarEnderecoDoProvedor(undefined)).toBe('')
    })

    it('o resultado sempre monta um pedido válido', () => {
        const base = arrumarEnderecoDoProvedor(' provedor.example/ ').replace(/\/$/, '')
        expect(new URL(`${base}/player_api.php`).href).toBe('http://provedor.example/player_api.php')
    })
})

describe('apararCredencial', () => {
    it('tira só o que veio nas pontas da cópia', () => {
        expect(apararCredencial(' usuario123\n')).toBe('usuario123')
        expect(apararCredencial('\u200Bse nha ')).toBe('se nha')
        expect(apararCredencial(undefined)).toBe('')
    })
})
