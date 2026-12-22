// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TelaDeErroDoCatalogo } from './TelaDeErroDoCatalogo';
import { KidsBlockToast } from './KidsBlockToast';

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('TelaDeErroDoCatalogo', () => {
    it('mostra icone, titulo, detalhe e mensagem, e o botao chama o recarregar', () => {
        const recarregar = vi.fn();
        act(() => {
            root.render(
                <TelaDeErroDoCatalogo icone="🎬" titulo="Titulo X" detalhe="Detalhe Y" mensagem="Erro Z"
                    textoDoBotao="Tentar" aoTentarDeNovo={recarregar} />,
            );
        });
        const texto = container.textContent ?? '';
        for (const parte of ['🎬', 'Titulo X', 'Detalhe Y', 'Erro Z', 'Tentar']) expect(texto).toContain(parte);
        const botao = container.querySelector('button')!;
        act(() => { botao.click(); });
        expect(recarregar).toHaveBeenCalledTimes(1);
    });
});

describe('KidsBlockToast', () => {
    it('mostra a frase dentro do aviso com as classes que o CSS espera', () => {
        act(() => { root.render(<KidsBlockToast message="Bloqueado para o perfil infantil" />); });
        const aviso = container.querySelector('.kids-block-toast')!;
        expect(aviso.querySelector('.toast-icon')?.textContent).toBe('🔒');
        expect(aviso.querySelector('.toast-message')?.textContent).toBe('Bloqueado para o perfil infantil');
    });
});
