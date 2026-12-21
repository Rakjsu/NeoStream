// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ModalBase } from './ModalBase';

/**
 * N019/N039: o seletor de TV abre POR CIMA da ficha. Os dois ouviam o Esc no
 * mesmo `document` (captura), e o da ficha, registrado antes, fechava a ficha
 * junto. Aqui o que se afirma e o que o teclado faz com dois dialogos
 * empilhados, montados de verdade.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const esc = () => act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
});
const tab = (shiftKey = false) => act(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
});

function Empilhado({ fichaAberta, seletorAberto, aoFecharFicha, aoFecharSeletor }: {
    fichaAberta: boolean; seletorAberto: boolean; aoFecharFicha: () => void; aoFecharSeletor: () => void;
}) {
    return (
        <div>
            {fichaAberta && (
                <ModalBase rotulo="Ficha" aoFechar={aoFecharFicha}>
                    <button>da ficha</button>
                    {seletorAberto && (
                        <ModalBase rotulo="Seletor" aoFechar={aoFecharSeletor}>
                            <button>um</button>
                            <button>dois</button>
                        </ModalBase>
                    )}
                </ModalBase>
            )}
        </div>
    );
}

describe('ModalBase — dialogos empilhados', () => {
    it('Esc fecha so o de cima (o seletor), nao a ficha por baixo', () => {
        const fecharFicha = vi.fn();
        const fecharSeletor = vi.fn();
        act(() => root.render(<Empilhado fichaAberta seletorAberto aoFecharFicha={fecharFicha} aoFecharSeletor={fecharSeletor} />));

        esc();
        expect(fecharSeletor).toHaveBeenCalledTimes(1);
        expect(fecharFicha).not.toHaveBeenCalled();
    });

    it('com o seletor fechado, o Esc volta a fechar a ficha', () => {
        const fecharFicha = vi.fn();
        const fecharSeletor = vi.fn();
        act(() => root.render(<Empilhado fichaAberta seletorAberto aoFecharFicha={fecharFicha} aoFecharSeletor={fecharSeletor} />));
        act(() => root.render(<Empilhado fichaAberta seletorAberto={false} aoFecharFicha={fecharFicha} aoFecharSeletor={fecharSeletor} />));

        esc();
        expect(fecharFicha).toHaveBeenCalledTimes(1);
        expect(fecharSeletor).not.toHaveBeenCalled();
    });

    it('seletor aberto DEPOIS da ficha e fechado: o Esc volta para a ficha (pilha sem resto)', () => {
        const fecharFicha = vi.fn();
        const fecharSeletor = vi.fn();
        act(() => root.render(<Empilhado fichaAberta seletorAberto={false} aoFecharFicha={fecharFicha} aoFecharSeletor={fecharSeletor} />));
        act(() => root.render(<Empilhado fichaAberta seletorAberto aoFecharFicha={fecharFicha} aoFecharSeletor={fecharSeletor} />));
        act(() => root.render(<Empilhado fichaAberta seletorAberto={false} aoFecharFicha={fecharFicha} aoFecharSeletor={fecharSeletor} />));

        esc();
        expect(fecharFicha).toHaveBeenCalledTimes(1);
        expect(fecharSeletor).not.toHaveBeenCalled();
    });

    it('declara role=dialog, aria-modal e o rotulo', () => {
        act(() => root.render(<ModalBase rotulo="Meu titulo" aoFechar={() => { }}><button>ok</button></ModalBase>));
        const dialogo = container.querySelector('[role="dialog"]')!;
        expect(dialogo.getAttribute('aria-modal')).toBe('true');
        expect(dialogo.getAttribute('aria-label')).toBe('Meu titulo');
        expect(dialogo.getAttribute('data-overlay')).toBe('modal');
    });

    it('o Tab circula dentro do dialogo em vez de andar pela pagina de tras', () => {
        const fora = document.createElement('button');
        document.body.appendChild(fora);
        act(() => root.render(<ModalBase aoFechar={() => { }}><button id="a">a</button><button id="b">b</button></ModalBase>));

        expect(document.activeElement?.id).toBe('a');
        act(() => (container.querySelector('#b') as HTMLElement).focus());
        tab();
        expect(document.activeElement?.id).toBe('a');
        tab(true);
        expect(document.activeElement?.id).toBe('b');
        fora.remove();
    });

    it('clicar no fundo chama aoClicarFora; clicar no painel nao', () => {
        const fora = vi.fn();
        act(() => root.render(
            <ModalBase aoFechar={() => { }} aoClicarFora={fora}><div id="painel"><button>x</button></div></ModalBase>
        ));
        act(() => (container.querySelector('#painel') as HTMLElement).click());
        expect(fora).not.toHaveBeenCalled();
        act(() => (container.querySelector('[role="dialog"]') as HTMLElement).click());
        expect(fora).toHaveBeenCalledTimes(1);
    });

    it('aberto=false (player por cima) nao intercepta o Esc', () => {
        const fechar = vi.fn();
        act(() => root.render(<ModalBase aberto={false} aoFechar={fechar}><button>x</button></ModalBase>));
        esc();
        expect(fechar).not.toHaveBeenCalled();
    });
});
