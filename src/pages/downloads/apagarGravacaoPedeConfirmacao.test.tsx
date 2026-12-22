// @vitest-environment jsdom
/**
 * A lixeira da gravacao apagava em um clique, mesmo com o cadeado (🔐). Agora:
 * protegida nao apaga (avisa); comum pede confirmacao com o nome; Esc e
 * Cancelar nao apagam; duplo clique em confirmar apaga uma vez; se ela for
 * protegida ou voltar a gravar com o dialogo aberto, nada e apagado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RecordingsPanel } from './RecordingsPanel';
import type { RecordingFile } from './tipos';

const t = (_s: string, k: string) => k;
const REC: RecordingFile = { name: 'Jogo Final.ts', path: 'C:/rec/Jogo Final.ts', sizeBytes: 1, mtimeMs: 1, recording: false };

let host: HTMLDivElement;
let root: Root;
let invoke: ReturnType<typeof vi.fn>;
let avisar: ReturnType<typeof vi.fn>;
let liberar: (() => void) | null;

function render(over: { protegidas?: string[]; recs?: RecordingFile[] } = {}) {
    act(() => root.render(
        <RecordingsPanel t={t} recordings={over.recs ?? [REC]} setPlayingRecording={() => undefined}
            protectedRecs={new Set(over.protegidas ?? [])} setProtectedRecs={() => undefined} activeRecs={[]}
            setActiveRecs={() => undefined} recTick={0} renamingPath={null} setRenamingPath={() => undefined}
            renameValue="" setRenameValue={() => undefined} convertingPath={null} setConvertingPath={() => undefined}
            dvrMsg="" avisarDvr={avisar as never} faxina={null} thumbs={{}}
            loadRecordings={async () => undefined} confirmRename={async () => undefined} />,
    ));
}
const lixeira = () => host.querySelector('button[title="delete"]') as HTMLButtonElement;
const dialogo = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const apagou = () => invoke.mock.calls.filter(([c]) => c === 'dvr:delete-file');
const clicar = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    avisar = vi.fn();
    liberar = null;
    invoke = vi.fn((canal: string) => canal === 'dvr:delete-file'
        ? new Promise(res => { liberar = () => res({ success: true }); })
        : Promise.resolve({ success: true }));
    (window as unknown as { ipcRenderer: unknown }).ipcRenderer = { invoke, send: vi.fn(), on: vi.fn(), off: vi.fn() };
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

describe('lixeira da gravacao', () => {
    it('o clique so abre a confirmacao com o nome: nada e apagado', async () => {
        render();
        await clicar(lixeira());
        expect(dialogo()?.textContent).toContain('deleteRecTitle');
        expect(apagou()).toHaveLength(0);
    });

    it('Cancelar e Esc fecham sem apagar', async () => {
        render();
        await clicar(lixeira());
        await clicar(document.querySelector('.history-confirm-cancel')!);
        expect(dialogo()).toBeNull();
        await clicar(lixeira());
        await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
        expect(dialogo()).toBeNull();
        expect(apagou()).toHaveLength(0);
    });

    it('protegida: avisa para tirar a protecao e nao abre nem apaga', async () => {
        render({ protegidas: [REC.path] });
        await clicar(lixeira());
        expect(avisar).toHaveBeenCalledWith('deleteProtected');
        expect(dialogo()).toBeNull();
        expect(apagou()).toHaveLength(0);
    });

    it('duplo clique em confirmar apaga uma vez so', async () => {
        render();
        await clicar(lixeira());
        const ok = document.querySelector('.history-confirm-danger')!;
        await act(async () => {
            ok.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            ok.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        expect(apagou()).toHaveLength(1);
        expect(apagou()[0][1]).toEqual({ path: REC.path });
        await act(async () => { liberar?.(); });
    });

    it('protegida com o dialogo aberto: o dialogo some e nada e apagado', async () => {
        render();
        await clicar(lixeira());
        expect(dialogo()).not.toBeNull();
        render({ protegidas: [REC.path] });
        expect(dialogo()).toBeNull();
        expect(apagou()).toHaveLength(0);
    });

    it('fechado por protecao, o dialogo nao reabre sozinho quando a protecao sai', async () => {
        render();
        await clicar(lixeira());
        render({ protegidas: [REC.path] });
        render();
        expect(dialogo()).toBeNull();
        expect(apagou()).toHaveLength(0);
    });

    it('voltou a gravar com o dialogo aberto: nada e apagado', async () => {
        render();
        await clicar(lixeira());
        render({ recs: [{ ...REC, recording: true }] });
        expect(dialogo()).toBeNull();
        expect(apagou()).toHaveLength(0);
    });
});
