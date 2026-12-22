import { useState, useCallback, useRef } from 'react';
import { isWatchBlockedNow } from '../services/watchGateService';
import type { CastHookBase } from '../types/cast';
import { useDescobertaPeriodica, registrarFalhaDaDescoberta } from './useDescobertaPeriodica';

// Chromecast devices via the main-process castv2 client (castHandlers.ts).
// Mirrors useAirPlay's surface so CastDeviceSelector treats all cast targets
// the same way.

export interface ChromecastDevice {
    id: string;
    name: string;
    type: 'chromecast';
    host: string;
    model: string;
    available: boolean;
}

interface CastDiscoverResult {
    success: boolean;
    devices: { id: string; name: string; host: string; model: string }[];
}

interface CastCommandResult {
    success: boolean;
    error?: string;
}

/** Content identity + start position, so a cast can resume and record history. */
export interface CastContext {
    startPosition?: number;
    contentId?: string;
    contentType?: 'movie' | 'series' | 'live';
    season?: number;
    episode?: number;
}

export function useChromecast(videoUrl: string, videoTitle: string, isLive = false, subtitleVtt?: string | null, castContext?: CastContext) {
    const [devices, setDevices] = useState<ChromecastDevice[]>([]);
    const [isCasting, setIsCasting] = useState(false);
    const jaFalhouRef = useRef(false);

    const discoverDevices = useCallback(async () => {
        try {
            const result = await window.ipcRenderer.invoke('cast:discover') as CastDiscoverResult;
            if (result.success) {
                setDevices(result.devices.map(d => ({
                    id: d.id,
                    name: d.name,
                    type: 'chromecast' as const,
                    host: d.host,
                    model: d.model,
                    available: true
                })));
                jaFalhouRef.current = false;
            }
        } catch (error) {
            jaFalhouRef.current = registrarFalhaDaDescoberta('Chromecast', error, jaFalhouRef.current);
        }
    }, []);

    useDescobertaPeriodica(discoverDevices, 10000);

    const castToDevice = useCallback(async (device: ChromecastDevice): Promise<boolean> => {
        // ⏰ Mandar pra TV é sair do alcance do player: a trava de tempo de
        // tela / janela de horário vale aqui também.
        if (isWatchBlockedNow()) return false;
        try {
            const result = await window.ipcRenderer.invoke('cast:play', {
                deviceId: device.id,
                url: videoUrl,
                title: videoTitle,
                live: isLive,
                subtitleVtt: subtitleVtt || undefined,
                // Resume position + content identity (so the cast records progress).
                startPosition: castContext?.startPosition && castContext.startPosition > 5 ? castContext.startPosition : undefined,
                meta: castContext?.contentId
                    ? {
                        contentId: castContext.contentId,
                        contentType: castContext.contentType,
                        season: castContext.season,
                        episode: castContext.episode,
                        title: videoTitle,
                    }
                    : undefined,
            }) as CastCommandResult;
            setIsCasting(result.success);
            return result.success;
        } catch (error) {
            console.error('❌ Chromecast cast error:', error);
            return false;
        }
    }, [videoUrl, videoTitle, isLive, subtitleVtt, castContext]);

    const stopCasting = useCallback(async () => {
        await window.ipcRenderer.invoke('cast:stop').catch(() => undefined);
        setIsCasting(false);
    }, []);

    // Resume control of a cast still running after the app restarted. Returns
    // the adopted device (for the caller to show the mini-remote), or null.
    const reconnect = useCallback(async (): Promise<{ id: string; name: string } | null> => {
        const result = await window.ipcRenderer.invoke('cast:reconnect').catch(() => null) as
            { success: boolean; active?: boolean; deviceId?: string; deviceName?: string } | null;
        if (result?.success && result.active && result.deviceId) {
            setIsCasting(true);
            return { id: result.deviceId, name: result.deviceName ?? 'Chromecast' };
        }
        return null;
    }, []);

    return { devices, discoverDevices, castToDevice, stopCasting, reconnect, isCasting } satisfies CastHookBase<ChromecastDevice>;
}
