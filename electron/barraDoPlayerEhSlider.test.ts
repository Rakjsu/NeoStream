/**
 * N144 — a barra de progresso do player era so um <div> com clique. Guarda
 * estrutural (le a fonte; src/ nao tem tipos do Node): a barra vira
 * role="slider" so quando ha duracao, as setas na barra nao vazam para o
 * atalho global (busca dupla) e o rotulo do slider do mpv vem do dicionario.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ler = (p: string) => readFileSync(path.join(__dirname, '..', p), 'utf-8');

describe('N144 — barra de progresso acessivel', () => {
    it('VideoPlayer: slider condicionado a duracao, com aria e sem busca dupla', () => {
        const src = ler('src/components/VideoPlayer/VideoPlayer.tsx');
        expect(src).toContain("role: 'slider'");
        expect(src).toContain('barraEhSlider');
        for (const a of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext']) expect(src).toContain(a);
        const i = src.indexOf('const handleProgressKeyDown');
        expect(i).toBeGreaterThan(0);
        expect(src.slice(i, i + 700)).toContain('e.stopPropagation()');
        const corpo = src.slice(i, i + 700);
        expect(corpo).toContain('tempoPorTeclaNaBarra(e.key');
        expect(corpo).toContain('e.preventDefault()');
        expect(corpo).toContain('controls.seek(alvo)');
        expect(src).toContain('onKeyDown: handleProgressKeyDown');
        // Shift+seta (30 s) e do atalho global: a barra sai ANTES de segurar a tecla.
        const saida = corpo.indexOf('if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;');
        expect(saida).toBeGreaterThan(0);
        expect(saida).toBeLessThan(corpo.indexOf('e.preventDefault()'));
    });

    it('MpvPlayerView: rotulo traduzido e sem aria-label fixo', () => {
        const src = ler('src/components/MpvPlayerView.tsx');
        expect(src).toContain("aria-label={t('player', 'seekLabel')}");
        expect(src).not.toContain('aria-label="seek"');
    });
});
