import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * N019/N039: guarda estrutural. O Esc da ficha e do seletor de TV era um
 * ouvinte de `window` em cada um (fechavam juntos). Agora quem ouve e o
 * `useDialogA11y`, via `ModalBase`, e so o dialogo do topo reage.
 */
const ler = (rel: string) => readFileSync(join(__dirname, '..', 'src', rel), 'utf8');

describe('modais usam ModalBase (Esc so no topo, trava de foco, role=dialog)', () => {
    const modais = [
        'components/ContentDetailModal.tsx',
        'components/CastDeviceSelector.tsx',
        'components/ProfileManager.tsx',
        'components/Sidebar.tsx',
    ];
    for (const arquivo of modais) {
        it(`${arquivo} usa ModalBase`, () => {
            expect(ler(arquivo)).toContain('<ModalBase');
        });
    }

    it('ficha e seletor de TV nao tem mais ouvinte proprio de Esc em window', () => {
        for (const arquivo of ['components/ContentDetailModal.tsx', 'components/CastDeviceSelector.tsx']) {
            expect(ler(arquivo)).not.toMatch(/key === 'Escape'/);
        }
    });

    it('a ficha so segura Esc/Tab enquanto nao ha player por cima (suspended)', () => {
        expect(ler('components/ContentDetailModal.tsx')).toContain('aberto={!suspended}');
    });

    it('os 6 modais do ProfileManager e o PIN da barra lateral nao voltaram a ser div solto', () => {
        const gerenciador = ler('components/ProfileManager.tsx');
        expect((gerenciador.match(/<ModalBase/g) ?? []).length).toBeGreaterThanOrEqual(6);
        expect(gerenciador).not.toMatch(/<div className="pm-(modal|pin)-overlay"/);
        expect(ler('components/Sidebar.tsx')).not.toMatch(/<div className="sidebar-pin-overlay"/);
    });

    it('useDialogA11y so deixa o dialogo do topo da pilha reagir', () => {
        expect(ler('hooks/useDialogA11y.ts')).toContain('topoDaPilha');
    });
});
