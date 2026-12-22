/**
 * N129 — a mensagem de bloqueio parental do useContentFiltering estava fixa em
 * portugues. Guarda estrutural (le a fonte; src/ nao tem tipos do Node): o hook
 * pega o texto do dicionario e as 3 linguas tem a chave com {name} e {rating}.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ler = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf-8');

describe('N129 — mensagens dos hooks no idioma da tela', () => {
    it('useContentFiltering nao tem a frase de bloqueio parental fixa', () => {
        // A frase é montada na checagem única do clique (services/checagemDoClique).
        const src = ler('src/hooks/useContentFiltering.ts') + ler('src/services/checagemDoClique.ts');
        expect(src).not.toContain('bloqueado pelo controle parental');
        expect(src).toContain("'blockedByParental'");
    });

    it.each(['pt', 'en', 'es'])('%s tem as chaves novas', (lang) => {
        const d = JSON.parse(ler(`src/locales/ui/${lang}.json`));
        expect(d.home.blockedByParental).toContain('{name}');
        expect(d.home.blockedByParental).toContain('{rating}');
        expect(typeof d.player.episodeWord).toBe('string');
    });
});
