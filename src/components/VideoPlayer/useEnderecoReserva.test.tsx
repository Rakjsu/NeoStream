import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useEnderecoReserva } from './useEnderecoReserva';

/** Vídeo aberto e o principal caiu: o player pede a mesma URL na reserva, uma vez por fonte. */

const A = 'http://principal/live/u/p/1.m3u8';
const B = 'http://principal/live/u/p/2.m3u8';
const A_NA_RESERVA = 'http://reserva/live/u/p/1.m3u8';

let hook: ReturnType<typeof useEnderecoReserva>;
const aoTrocar = vi.fn();
function Player({ src }: { src: string }) {
    const atual = useEnderecoReserva(src, aoTrocar);
    useEffect(() => { hook = atual; });
    return null;
}

describe('useEnderecoReserva', () => {
    let container: HTMLDivElement;
    let root: Root;
    let responder: (r: unknown) => void;
    let respostas: Array<(r: unknown) => void>;
    let temReserva: boolean;
    const invoke = vi.fn((canal: string) => canal === 'provider:reserva-cadastrada'
        ? Promise.resolve(temReserva)
        : new Promise(ok => { responder = ok; respostas.push(ok); }));

    const abrir = (src: string) => act(async () => { root.render(<Player src={src} />); await Promise.resolve(); });
    const chegou = (r: unknown) => act(async () => { responder(r); await Promise.resolve(); await Promise.resolve(); });

    beforeEach(() => {
        (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        temReserva = true;
        respostas = [];
        (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke };
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => { root.unmount(); });
        container.remove();
    });

    it('sem reserva cadastrada não pergunta nada na hora do erro', async () => {
        temReserva = false;
        await abrir(A);
        expect(hook.tentarEnderecoReserva(vi.fn())).toBe(false);
        expect(invoke).toHaveBeenCalledTimes(1);
        expect(hook.srcEmUso).toBe(A);
    });

    it('troca a fonte pela reserva e só tenta uma vez', async () => {
        const seguir = vi.fn();
        await abrir(A);
        expect(hook.tentarEnderecoReserva(seguir)).toBe(true);
        await chegou({ success: true, url: A_NA_RESERVA });
        expect(hook.srcEmUso).toBe(A_NA_RESERVA);
        expect(aoTrocar).toHaveBeenCalledTimes(1);
        expect(seguir).not.toHaveBeenCalled();
        expect(hook.tentarEnderecoReserva(seguir)).toBe(false);
    });

    it('a reserva não serve: segue o fluxo de erro de sempre', async () => {
        const seguir = vi.fn();
        await abrir(A);
        hook.tentarEnderecoReserva(seguir);
        await chegou({ success: false });
        expect(seguir).toHaveBeenCalledTimes(1);

        // Sozinho não pergunta de novo; "Tentar novamente" pergunta, e a reserva já voltou.
        expect(hook.tentarEnderecoReserva(seguir)).toBe(false);
        expect(hook.tentarEnderecoReserva(seguir, true)).toBe(true);
        await chegou({ success: true, url: A_NA_RESERVA });
        expect(hook.srcEmUso).toBe(A_NA_RESERVA);
        expect(seguir).toHaveBeenCalledTimes(1);
    });

    it('sair e voltar ao canal: a resposta velha não vale, e a tentativa automática volta', async () => {
        const velho = vi.fn();
        const novo = vi.fn();
        await abrir(A);
        hook.tentarEnderecoReserva(velho);
        await abrir(B);
        await abrir(A);
        await act(async () => { respostas[0]({ success: true, url: A_NA_RESERVA }); await Promise.resolve(); await Promise.resolve(); });
        expect(hook.srcEmUso).toBe(A);
        expect(velho).not.toHaveBeenCalled();

        expect(hook.tentarEnderecoReserva(novo)).toBe(true);
        await chegou({ success: false });
        expect(novo).toHaveBeenCalledTimes(1);
    });

    it('"Tentar novamente" com a pergunta automática em voo: só o clique segue', async () => {
        const automatico = vi.fn();
        const clique = vi.fn();
        await abrir(A);
        hook.tentarEnderecoReserva(automatico);
        hook.tentarEnderecoReserva(clique, true);
        await act(async () => { respostas.forEach(r => r({ success: false })); await Promise.resolve(); await Promise.resolve(); });
        expect(automatico).not.toHaveBeenCalled();
        expect(clique).toHaveBeenCalledTimes(1);
    });

    it('resposta que chega depois de trocar de canal ou de fechar não mexe em nada', async () => {
        const seguir = vi.fn();
        await abrir(A);
        hook.tentarEnderecoReserva(seguir);
        await abrir(B);
        await chegou({ success: false });
        expect(seguir).not.toHaveBeenCalled();
        expect(hook.srcEmUso).toBe(B);

        hook.tentarEnderecoReserva(seguir);
        await act(async () => { root.render(null); await Promise.resolve(); });
        await chegou({ success: false });
        expect(seguir).not.toHaveBeenCalled();
    });
});
