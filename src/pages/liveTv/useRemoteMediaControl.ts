import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { epgService } from '../../services/epgService';
import { scheduledRecordingService } from '../../services/scheduledRecordingService';
import type { LiveStream } from './types';

/** Prazo pro pedido do celular esperar a lista de canais carregar. */
const REMOTE_TUNE_WAIT_MS = 15000;

interface RemoteMediaControlArgs {
    zapStreamsRef: MutableRefObject<LiveStream[]>;
    streamsLoadedRef: MutableRefObject<boolean>;
    pendingRemoteTuneRef: MutableRefObject<{ id: string; name: string } | null>;
    tuneFromRemote: (id: string, name: string) => void;
    setShowMultiView: Dispatch<SetStateAction<boolean>>;
}

/**
 * Comandos do celular (controle web) que chegam pelo canal `media:control`: trocar canal,
 * abrir o multiview, agendar o próximo programa e pedir o guia de um canal. Também avisa o
 * celular quando a TV ao vivo sai da tela.
 */
export function useRemoteMediaControl({ zapStreamsRef, streamsLoadedRef, pendingRemoteTuneRef, tuneFromRemote, setShowMultiView }: RemoteMediaControlArgs) {
    // Phone web-remote → "trocar canal": the server forwards a playChannel
    // command over the shared media:control channel. Look the id up in the
    // gated list (same filter the phone sees) and zap to it. Subscribed once;
    // the current channel list lives in a ref to keep this handler stable.
    useEffect(() => {
        const handler = (_e: unknown, action: string, arg?: unknown, arg2?: unknown) => {
            if (action === 'openMultiview') {
                // 🎛️ Pedido do celular: abre o mosaico por cima da TV ao vivo.
                setShowMultiView(true);
                return;
            }
            if (action === 'playChannel') {
                const id = String(arg ?? '');
                const name = typeof arg2 === 'string' ? arg2 : '';
                if (zapStreamsRef.current.length === 0 && !streamsLoadedRef.current) {
                    pendingRemoteTuneRef.current = { id, name };
                    // A lista pode nunca carregar (erro de rede/provedor): sem
                    // este prazo o celular ficaria esperando pra sempre.
                    window.setTimeout(() => {
                        if (pendingRemoteTuneRef.current?.id !== id) return;
                        pendingRemoteTuneRef.current = null;
                        window.ipcRenderer.send('web-remote:play-channel-result', { status: 'notFound', channelId: id });
                    }, REMOTE_TUNE_WAIT_MS);
                    return;
                }
                tuneFromRemote(id, name);
                return;
            }
            if (action === 'scheduleNext') {
                // Phone asked to record this channel's NEXT program: resolve it
                // from the EPG and hand it to the scheduler (runs on this PC).
                const id = String(arg ?? '');
                const channel = zapStreamsRef.current.find(s => String(s.stream_id) === id);
                if (!channel) return;
                void (async () => {
                    try {
                        const programs = await epgService.fetchChannelEPG(
                            channel.epg_channel_id || '', channel.name, channel.stream_id);
                        const current = epgService.getCurrentProgram(programs);
                        const next = epgService.getUpcomingPrograms(programs, current, 1)[0] || null;
                        if (!next) {
                            window.ipcRenderer.send('web-remote:schedule-result', { status: 'error', title: '' });
                            return;
                        }
                        scheduledRecordingService.add({
                            channelName: channel.name,
                            streamId: channel.stream_id,
                            title: next.title,
                            startIso: next.start,
                            endIso: next.end,
                        });
                        window.ipcRenderer.send('web-remote:schedule-result', { status: 'ok', title: next.title });
                    } catch {
                        window.ipcRenderer.send('web-remote:schedule-result', { status: 'error', title: '' });
                    }
                })();
                return;
            }
            if (action === 'requestEpg') {
                // Phone tapped a channel's ⓘ: fetch its now/next on demand and
                // push it back to the guide. Best-effort — silent on failure.
                const id = String(arg ?? '');
                const channel = zapStreamsRef.current.find(s => String(s.stream_id) === id);
                if (!channel) return;
                void (async () => {
                    try {
                        const programs = await epgService.fetchChannelEPG(
                            channel.epg_channel_id || '', channel.name, channel.stream_id);
                        const current = epgService.getCurrentProgram(programs);
                        const next = epgService.getUpcomingPrograms(programs, current, 1)[0] || null;
                        window.ipcRenderer.send('web-remote:channel-epg', {
                            channelId: id,
                            now: current?.title || '',
                            nowStart: current ? epgService.formatTime(current.start) : '',
                            nowEnd: current ? epgService.formatTime(current.end) : '',
                            next: next?.title || '',
                        });
                    } catch { /* keep quiet; phone shows "sem info" */ }
                })();
            }
        };
        window.ipcRenderer.on('media:control', handler);
        return () => window.ipcRenderer.off('media:control', handler);
    }, [tuneFromRemote, zapStreamsRef, streamsLoadedRef, pendingRemoteTuneRef, setShowMultiView]);

    // Tell the phone guide the page is gone (shows the "open TV ao vivo" hint)
    // when LiveTV unmounts.
    useEffect(() => {
        return () => {
            window.ipcRenderer.send('web-remote:guide', { channels: [], playingId: '', epg: null });
        };
    }, []);
}
