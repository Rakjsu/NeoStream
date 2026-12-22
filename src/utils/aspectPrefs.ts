/**
 * Remembered aspect-ratio mode per content (channel/movie/series), so a 4:3
 * channel keeps its chosen mode across sessions. Global (not per profile) —
 * aspect is a property of the source material, not of who watches.
 */

import { chaveDeConteudo, lerMapaDePrefs, gravarNoMapaDePrefs } from './mapaDePrefs';

export type AspectMode = 'original' | 'stretch' | 'fill' | 'zoom';

const STORAGE_KEY = 'neostream_aspect_prefs';
const VALID: AspectMode[] = ['original', 'stretch', 'fill', 'zoom'];

export function aspectPrefKey(contentType: string | undefined, contentId: string | undefined): string | null {
    return chaveDeConteudo(contentType, contentId);
}

const ehAspecto = (valor: unknown): valor is AspectMode => VALID.includes(valor as AspectMode);

export const aspectPrefs = {
    get(key: string | null): AspectMode | null {
        if (!key) return null;
        return lerMapaDePrefs(STORAGE_KEY, ehAspecto)[key] ?? null;
    },

    set(key: string | null, mode: AspectMode): void {
        if (!key) return;
        // 'fill' is the default — no need to store it
        gravarNoMapaDePrefs(STORAGE_KEY, ehAspecto, key, mode === 'fill' ? undefined : mode);
    }
};
