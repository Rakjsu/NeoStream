import { useEffect, useMemo, useRef, useState } from 'react';
import { epgService } from '../../services/epgService';
import { channelEpgKey, needsEpgRefetch } from '../../utils/liveEpgSchedule';
import { createTtlMemo } from '../../utils/ttlMemo';
import type { EPGProgram, LiveStream } from './types';

/** Zapping rápido não busca EPG dos canais de passagem — só de onde o dedo
 *  parou. Curto de propósito: acima disso o mini-guia parece travado. */
const EPG_ZAP_DEBOUNCE_MS = 350;
/** O guia do provedor tem validade de horas; refazer a cadeia a cada zap ou a
 *  cada minuto não traz informação nova. */
const EPG_MEMO_TTL_MS = 5 * 60 * 1000;
/** Teto de canais guardados no memo (zapar a lista inteira não pode reter o
 *  guia de milhares de canais). */
const EPG_MEMO_MAX_CHANNELS = 80;
/** De quanto em quanto tempo se PERGUNTA se o guia ainda cobre o agora. */
const EPG_TICK_MS = 60000;

/**
 * Guia (EPG) do canal escolhido OU do que está tocando: busca com espera no zap, memo curto
 * por canal, "agora/a seguir" girando local a cada 10 s e nova busca só quando o guia em
 * memória deixa de cobrir o agora.
 */
export function useLiveEpg(selectedChannel: LiveStream | null, playingChannel: LiveStream | null) {
    const [epgData, setEpgData] = useState<EPGProgram[]>([]);
    const [currentProgram, setCurrentProgram] = useState<EPGProgram | null>(null);
    const [upcomingPrograms, setUpcomingPrograms] = useState<EPGProgram[]>([]);
    const [progressTick, setProgressTick] = useState(0);

    // Update progress bar every 10 seconds
    useEffect(() => {
        if (!currentProgram) return;
        const interval = setInterval(() => {
            setProgressTick(t => t + 1);
        }, 10000);
        return () => clearInterval(interval);
    }, [currentProgram]);


    // Memo do mini-guia: junta buscas do mesmo canal (zapping rápido dispara
    // várias) e devolve na hora o guia de um canal já visitado.
    const epgMemo = useMemo(
        () => createTtlMemo<EPGProgram[]>({ ttlMs: EPG_MEMO_TTL_MS, maxEntries: EPG_MEMO_MAX_CHANNELS }),
        []
    );
    // Guia em memória do canal ATUAL, pro tick decidir se precisa de rede.
    const epgDataRef = useRef<EPGProgram[]>([]);
    useEffect(() => { epgDataRef.current = epgData; }, [epgData]);

    // The guide follows the selected channel — or the PLAYING one, so the
    // player's mini-EPG survives "Assistir Agora" clearing the side panel.
    const epgChannel = selectedChannel ?? playingChannel;
    // Identidade do canal em PRIMITIVAS: com os objetos nas deps o efeito
    // remontava (e refazia a cadeia inteira) a cada render da página.
    const epgKey = channelEpgKey(epgChannel);
    const epgChannelId = epgChannel?.epg_channel_id || '';
    const epgChannelName = epgChannel?.name || '';
    const epgStreamId = epgChannel?.stream_id;

    // Fetch EPG when channel is selected
    useEffect(() => {
        // Allow EPG fetch if we have any identifier (epg_channel_id OR name)
        if (!epgKey) {
            queueMicrotask(() => {
                setEpgData([]);
                setCurrentProgram(null);
                setUpcomingPrograms([]);
            });
            return;
        }

        // Canal novo: o guia do canal anterior não conta como cobertura.
        epgDataRef.current = [];
        let cancelled = false;

        const fetchEPG = async () => {
            try {
                // Pass both EPG ID and channel name (for Open-EPG Portugal and meuguia.tv fallback)
                const programs = await epgMemo.run(
                    epgKey,
                    () => epgService.fetchChannelEPG(epgChannelId, epgChannelName, epgStreamId)
                );
                // ⛔ O usuário já zapeou: o guia deste canal não entra na tela
                // (antes, cadeias fora de ordem pintavam o canal de passagem).
                if (cancelled) return;
                setEpgData(programs);

                const current = epgService.getCurrentProgram(programs);
                setCurrentProgram(current);

                const upcoming = epgService.getUpcomingPrograms(programs, current, 3);
                setUpcomingPrograms(upcoming);
            } catch (error) {
                // Network hiccup on the EPG source: keep whatever guide data we
                // already have instead of crashing the refresh loop.
                console.warn('[EPG] Fetch failed, keeping previous data:', error);
            }
        };

        // Guia já em memória pinta na hora; canal novo espera o dedo parar.
        const firstFetch = setTimeout(() => { void fetchEPG(); }, epgMemo.peek(epgKey) ? 0 : EPG_ZAP_DEBOUNCE_MS);
        // O tick não refaz a busca por refazer: só quando o guia em memória
        // deixa de cobrir o agora (o "agora/a seguir" sai do array de memória
        // no tick de 10 s do progresso).
        const intervalId = setInterval(() => {
            if (cancelled || !needsEpgRefetch(epgDataRef.current, Date.now())) return;
            void fetchEPG();
        }, EPG_TICK_MS);

        return () => {
            cancelled = true;
            clearTimeout(firstFetch);
            clearInterval(intervalId);
        };
    }, [epgKey, epgChannelId, epgChannelName, epgStreamId, epgMemo]);

    // Turn the current program over locally on the 10s progress tick, from the
    // already-fetched EPG (no network). Without this the "agora/a seguir" — in
    // the mini-EPG and in the phone guide it feeds — only advances on the 60s
    // refetch, so a boundary could sit up to a minute stale. Guarded by program
    // id and deferred (queueMicrotask) so it just converges, never loops.
    useEffect(() => {
        if (epgData.length === 0) return;
        const current = epgService.getCurrentProgram(epgData);
        if ((current?.id ?? '') === (currentProgram?.id ?? '')) return;
        queueMicrotask(() => {
            setCurrentProgram(current);
            setUpcomingPrograms(epgService.getUpcomingPrograms(epgData, current, 3));
        });
    }, [progressTick, epgData, currentProgram]);

    return { epgData, currentProgram, upcomingPrograms, progressTick };
}
