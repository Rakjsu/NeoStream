import { describe, it, expect } from 'vitest'
import { ehSoEnderecoDeServidor } from './enderecoDeServidor'

describe('ehSoEnderecoDeServidor', () => {
    it.each(['http://provedor.example/', ' http://provedor.example ', 'https://provedor.example:8080', 'provedor.example'])('servidor: %s', u => {
        expect(ehSoEnderecoDeServidor(u)).toBe(true)
    })
    it.each(['http://provedor.example/lista.m3u', 'http://provedor.example/get.php?username=u&password=p', 'http://provedor.example/?lista=1', '', 'http://', 'ftp://provedor.example/'])('não é só servidor: "%s"', u => {
        expect(ehSoEnderecoDeServidor(u)).toBe(false)
    })
})
