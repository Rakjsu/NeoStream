import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useNovosEpisodios, type PortaoDaNotificacao } from './useNovosEpisodios';
import { newEpisodesService } from '../../services/newEpisodesService';
import type { SeriesData } from './types';

/**
 * 🔔 Notificação NATIVA de episódio novo respeita o portão do perfil.
 *
 * A fileira e o selo já eram filtrados no desenho; a notificação saía do
 * catálogo cru, com nome de série barrada. O hook é montado de verdade, com o
 * notificador real (a memória da sessão é o que decide "rajada"); só a lista de
 * "atualizadas" e o `Notification` do sistema são dublês.
 */
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const serie = (id: number, name: string) => ({ series_id: id, name, category_id: id < 100 ? 'livre' : 'adulta' }) as unknown as SeriesData;
const LIVRE_A = serie(1, 'Livre A');
const LIVRE_B = serie(2, 'Livre B');
const ADULTA = serie(101, 'Adulta');
const CATALOGO = [LIVRE_A, LIVRE_B, ADULTA];

const t = (_s: string, chave: string) => (chave === 'newEpisodesNotifyOne' ? 'Novo: {name}' : chave === 'newEpisodesNotifyMany' ? '{count} novas: {name}' : chave);
const avisos: Array<{ titulo: string; corpo: string }> = [];
let atualizadas: SeriesData[] = [];

let container: HTMLDivElement;
let root: Root;

function Sonda({ gatilho, portao }: { gatilho: number; portao?: PortaoDaNotificacao }) {
    useNovosEpisodios(CATALOGO, gatilho, t, portao);
    return null;
}
const montar = (gatilho: number, portao?: PortaoDaNotificacao) => act(async () => {
    root.render(<Sonda gatilho={gatilho} portao={portao} />);
    await Promise.resolve();
});
const passaLivre: PortaoDaNotificacao['passa'] = item => item.categoryIds[0] === 'livre';

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('neostream_notify_new_episodes', '1');
    avisos.length = 0;
    vi.stubGlobal('Notification', class {
        constructor(titulo: string, opcoes: { body: string }) { avisos.push({ titulo, corpo: opcoes.body }); }
    });
    vi.spyOn(newEpisodesService, 'getUpdatedSeries').mockImplementation(() => atualizadas as never);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

// A memória do notificador é de módulo (uma por sessão do app): o caso que depende
// dela é UM só, na ordem em que a sessão a viveria.
describe('notificação nativa de episódio novo', () => {
    it('só avisa de série que passa; não prima nem avisa enquanto o portão carrega; barrada não vira rajada depois', async () => {
        const carregando: PortaoDaNotificacao = { pronto: false, passa: () => false };
        const pronto: PortaoDaNotificacao = { pronto: true, passa: passaLivre };

        // 1) Portão carregando, com séries já atualizadas: nada de aviso e nada aprendido.
        atualizadas = [LIVRE_A, ADULTA];
        await montar(0, carregando);
        expect(avisos).toEqual([]);

        // 2) O portão chega: a 1ª passagem só PRIMA a memória (como sempre).
        await montar(0, pronto);
        expect(avisos).toEqual([]);

        // 3) Chegam uma série livre e outra barrada: avisa SÓ a livre.
        atualizadas = [LIVRE_A, LIVRE_B, ADULTA, serie(102, 'Adulta Nova')];
        await montar(1, pronto);
        expect(avisos).toHaveLength(1);
        expect(avisos[0].corpo).toContain('Livre B');
        expect(avisos[0].corpo).not.toContain('Adulta');

        // 4) A barrada foi aprendida: com o filtro mudando, não sai em rajada.
        await montar(2, { pronto: true, passa: () => true });
        expect(avisos).toHaveLength(1);
    });

    it('SEM filtro (portão padrão) avisa como antes', async () => {
        atualizadas = [LIVRE_A, LIVRE_B, ADULTA, serie(103, 'Outra Nova')];
        await montar(3);
        expect(avisos).toHaveLength(1);
        expect(avisos[0].corpo).toContain('Outra Nova');
    });
});
