import { describe, it, expect } from 'vitest';
import { abrirArquivoRemoto, chaveDoConteudo, prepararArquivoDaSync } from './syncCipher';
import { collectBackup, isEncryptedBackup } from './backupService';

describe('syncCipher', () => {
    it('com senha o arquivo sai cifrado e abre com a mesma senha', async () => {
        const payload = collectBackup([{ name: 'x', url: 'http://a', username: 'u', passwordB64: 'c2VjcmV0bw==', kind: 'xtream' }] as never);
        const { json } = await prepararArquivoDaSync(payload, 'senha-sync');
        expect(isEncryptedBackup(json)).toBe(true);
        expect(json).not.toContain('c2VjcmV0bw==');
        const aberto = await abrirArquivoRemoto(json, 'senha-sync');
        expect(JSON.parse(aberto as string).playlists[0].passwordB64).toBe('c2VjcmV0bw==');
    });

    it('cifrado com outra senha ou sem senha nossa: null (ignorado)', async () => {
        const { json } = await prepararArquivoDaSync(collectBackup(), 'senha-sync');
        expect(await abrirArquivoRemoto(json, 'outra-senha')).toBeNull();
        expect(await abrirArquivoRemoto(json, null)).toBeNull();
    });

    it('arquivo antigo sem cifra continua abrindo', async () => {
        const claro = JSON.stringify(collectBackup());
        expect(await abrirArquivoRemoto(claro, 'qualquer')).toBe(claro);
        expect(await abrirArquivoRemoto(claro, null)).toBe(claro);
    });

    it('a chave ignora a data de exportação e a ordem das chaves, mas vê mudança real e a troca cifrado/claro', async () => {
        const a = { ...collectBackup(), exportedAt: '2026-01-01T00:00:00Z', data: { b: '2', a: '1' } };
        const b = { ...a, exportedAt: '2026-02-02T00:00:00Z', data: { a: '1', b: '2' } };
        const c = { ...a, data: { a: '1', b: '3' } };
        expect(await chaveDoConteudo(a, false)).toBe(await chaveDoConteudo(b, false));
        expect(await chaveDoConteudo(a, false)).not.toBe(await chaveDoConteudo(c, false));
        expect(await chaveDoConteudo(a, false)).not.toBe(await chaveDoConteudo(a, true));
    });

    it('duas cifragens do mesmo conteúdo diferem no arquivo mas têm a mesma chave', async () => {
        const p = collectBackup();
        const x = await prepararArquivoDaSync(p, 'senha-sync');
        const y = await prepararArquivoDaSync(p, 'senha-sync');
        expect(x.json).not.toBe(y.json);
        expect(x.contentKey).toBe(y.contentKey);
    });
});
