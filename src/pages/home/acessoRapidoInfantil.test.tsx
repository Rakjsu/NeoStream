import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AcessoRapido } from './AcessoRapido';

/** O atalho "Baixados" some no perfil infantil, junto com a página Downloads. */
describe('acesso rápido da Início', () => {
    const t = (_s: string, chave: string) => chave;

    it('infantil não tem o atalho de Downloads; o adulto continua com ele', () => {
        expect(renderToStaticMarkup(<AcessoRapido t={t} infantil />)).not.toContain('/dashboard/downloads');
        const adulto = renderToStaticMarkup(<AcessoRapido t={t} infantil={false} />);
        expect(adulto).toContain('/dashboard/downloads');
        expect(adulto).toContain('repeat(7, 1fr)');
    });
});
