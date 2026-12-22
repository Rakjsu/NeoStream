/**
 * Limita o aviso de progresso: o download de conexão única recebe um pedaço a
 * cada poucos KB e mandava um IPC (e a barra da tarefa) a cada um. O caminho
 * paralelo já avisa no máximo a cada 500 ms; este é o mesmo ritmo.
 *
 * `deveAvisar()` diz se já passou o intervalo desde o último aviso. O aviso
 * FINAL (a barra tem de chegar a 100%) não passa por aqui: quem termina manda
 * o último valor direto.
 */
export const PROGRESSO_INTERVALO_MS = 500

export function criarLimitadorDeProgresso(intervaloMs: number = PROGRESSO_INTERVALO_MS, agora: () => number = Date.now): () => boolean {
    let ultimo = -Infinity
    return () => {
        const t = agora()
        if (t - ultimo < intervaloMs) return false
        ultimo = t
        return true
    }
}
