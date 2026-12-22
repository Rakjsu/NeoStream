import { useState, useCallback, useRef } from 'react';
import type { CastHookBase } from '../types/cast';
import { isWatchBlockedNow } from '../services/watchGateService';
import { useDescobertaPeriodica, registrarFalhaDaDescoberta } from './useDescobertaPeriodica';

export interface AirPlayDevice {
    id: string;
    name: string;
    type: 'airplay';
    host: string;
    port: number;
    model: string;
    available: boolean;
}

interface AirPlayDeviceResult {
    id: string;
    name: string;
    host: string;
    port?: number;
    model?: string;
}

interface AirPlayDiscoverResult {
    success: boolean;
    devices: AirPlayDeviceResult[];
}

export function useAirPlay(videoUrl: string, videoTitle: string) {
    const [devices, setDevices] = useState<AirPlayDevice[]>([]);
    const [isCasting, setIsCasting] = useState(false);
    const [currentDevice, setCurrentDevice] = useState<AirPlayDevice | null>(null);
    const jaFalhouRef = useRef(false);

    // Discover AirPlay devices via IPC
    const discoverDevices = useCallback(async () => {
        try {
            const result = await window.ipcRenderer.invoke('airplay:discover') as AirPlayDiscoverResult;
            if (result.success) {
                const airplayDevices: AirPlayDevice[] = result.devices.map((d) => ({
                    id: d.id,
                    name: d.name,
                    type: 'airplay' as const,
                    host: d.host,
                    port: d.port || 7000,
                    model: d.model || 'Unknown',
                    available: true
                }));
                setDevices(airplayDevices);
                jaFalhouRef.current = false;
            }
        } catch (error) {
            jaFalhouRef.current = registrarFalhaDaDescoberta('AirPlay', error, jaFalhouRef.current);
        }
    }, []);

    // Descobre ao montar e a cada 30 s (pausa com a janela oculta, #N106).
    useDescobertaPeriodica(discoverDevices, 30000);

    // Devolve o sucesso ao chamador, como `useChromecast.castToDevice`. O
    // `airplay:cast` NUNCA rejeita (o handler do main devolve
    // `{ success: false }`), entao sem este retorno a falha era silencio
    // absoluto: quem chamava nao tinha como saber que nada aconteceu.
    const castToDevice = useCallback(async (device: AirPlayDevice): Promise<boolean> => {
        // ⏰ Trava de tempo de tela / janela de horário (mesma do player).
        if (isWatchBlockedNow()) return false;
        try {
            const result = await window.ipcRenderer.invoke('airplay:cast', {
                deviceId: device.id,
                url: videoUrl,
                title: videoTitle
            });

            if (result.success) {
                setIsCasting(true);
                setCurrentDevice(device);
            }
            return !!result.success;
        } catch (error) {
            console.error('❌ AirPlay cast error:', error);
            return false;
        }
    }, [videoUrl, videoTitle]);

    const stopCasting = useCallback(async () => {
        if (!currentDevice) return;

        try {
            await window.ipcRenderer.invoke('airplay:stop', {
                deviceId: currentDevice.id
            });
            setIsCasting(false);
            setCurrentDevice(null);
        } catch (error) {
            console.error('❌ AirPlay stop error:', error);
        }
    }, [currentDevice]);

    return {
        devices,
        isCasting,
        currentDevice,
        discoverDevices,
        castToDevice,
        stopCasting
    } satisfies CastHookBase<AirPlayDevice> & { currentDevice: AirPlayDevice | null };
}
