/**
 * Relogio de midia "m:ss" ou "h:mm:ss". Valor ausente, NaN, Infinity ou
 * negativo vira `vazio` (padrao "0:00"). Unica implementacao do app (#N103).
 */
export function formatClock(seconds: number | null | undefined, opcoes: { vazio?: string } = {}): string {
    const vazio = opcoes.vazio ?? '0:00';
    if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return vazio;

    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;

    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
}

export function formatTime(seconds: number): string {
    return formatClock(seconds);
}

export function percentage(current: number, total: number): number {
    if (!total || !isFinite(total)) return 0;
    return (current / total) * 100;
}
