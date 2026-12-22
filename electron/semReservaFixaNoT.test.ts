/**
 * N126 — `t('secao', 'chave') || 'texto em portugues'` e codigo morto quando a
 * chave existe nos 3 idiomas (o t() ja cai no portugues sozinho) e ainda
 * esconde chave faltando. Guarda estrutural (le a fonte): nenhum arquivo de
 * src/ tem reserva fixa depois de um t() cuja chave existe em pt, en e es.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const RAIZ = path.join(__dirname, '..', 'src');
const dic = (l: string) => JSON.parse(readFileSync(path.join(RAIZ, 'locales', 'ui', `${l}.json`), 'utf-8')) as Record<string, Record<string, unknown>>;
const DICS = ['pt', 'en', 'es'].map(dic);

function arquivos(dir: string): string[] {
    return readdirSync(dir).flatMap(n => {
        const p = path.join(dir, n);
        if (statSync(p).isDirectory()) return arquivos(p);
        return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
}

describe('N126 — sem texto de reserva fixo depois de t()', () => {
    it('nenhum t(secao, chave) || \'...\' com chave existente nos 3 idiomas', () => {
        const achados: string[] = [];
        const rx = /\bt\('(\w+)',\s*'(\w+)'\)\s*\|\|\s*'/g;
        for (const f of arquivos(RAIZ)) {
            const src = readFileSync(f, 'utf-8');
            for (const m of src.matchAll(rx)) {
                if (DICS.every(d => typeof d[m[1]]?.[m[2]] === 'string')) {
                    achados.push(`${path.relative(RAIZ, f)}: ${m[1]}.${m[2]}`);
                }
            }
        }
        expect(achados).toEqual([]);
    });
});
