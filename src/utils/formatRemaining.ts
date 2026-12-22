/**
 * "45 min restantes" / "2h 5min restantes": quanto falta de um filme.
 *
 * Funcao pura: recebe o tradutor. Os dois textos vem de home.remainingMinutes
 * e home.remainingHours, com {h}, {min} no lugar dos numeros (a frase inteira
 * e traduzida, sem remendo de string).
 */
export type Tradutor = (secao: string, chave: string) => string;

export function formatRemaining(t: Tradutor, currentTime: number, duration: number): string {
    const remaining = Math.max(0, duration - currentTime);
    const minutes = Math.floor(remaining / 60);
    if (minutes < 60) return t('home', 'remainingMinutes').replace('{min}', String(minutes));
    return t('home', 'remainingHours')
        .replace('{h}', String(Math.floor(minutes / 60)))
        .replace('{min}', String(minutes % 60));
}
