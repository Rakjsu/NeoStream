// Limite de tentativas de PIN (perfil e parental).
//
// Um PIN de 4 digitos tem 10 mil combinacoes; sem freio, dava para tentar todas
// em minutos. Depois de 5 erros seguidos a verificacao fica bloqueada por tempo
// crescente (30 s, 1 min, 5 min). O contador e o "bloqueado ate" ficam no
// localStorage, entao fechar e abrir o app NAO zera. Acertar o PIN zera tudo.
//
// Relogio mexido: o bloqueio guarda tambem a duracao da espera. Se o relogio do
// PC voltar para tras, o que falta e limitado a essa duracao, entao nunca trava
// por mais que 5 minutos. (Adiantar o relogio libera antes; num app local isso
// nao da para impedir.)
//
// A chave nao comeca com `neostream_` de proposito: estado de bloqueio nao entra
// em backup nem em sync (restaurar um backup nao pode trancar nem destrancar).

const CHAVE = 'pinLockState';
export const PIN_FALHAS_ATE_BLOQUEAR = 5;
export const PIN_ESPERAS_MS = [30_000, 60_000, 300_000] as const;

interface EstadoPorEscopo { falhas: number; ate: number; espera: number }

function ler(): Record<string, EstadoPorEscopo> {
    try {
        const bruto = localStorage.getItem(CHAVE);
        const dados = bruto ? JSON.parse(bruto) as unknown : null;
        return dados && typeof dados === 'object' && !Array.isArray(dados) ? dados as Record<string, EstadoPorEscopo> : {};
    } catch {
        return {};
    }
}

function gravar(estado: Record<string, EstadoPorEscopo>): void {
    try {
        if (Object.keys(estado).length === 0) localStorage.removeItem(CHAVE);
        else localStorage.setItem(CHAVE, JSON.stringify(estado));
    } catch {
        // Sem espaco: o contador some, mas a verificacao continua funcionando.
    }
}

/** Escopos usados: `perfil:<id>` e `parental`. */
export const escopoPinPerfil = (profileId: string): string => `perfil:${profileId}`;
export const ESCOPO_PIN_PARENTAL = 'parental';

/** Quantos ms faltam para poder tentar de novo (0 = liberado). */
export function bloqueioRestanteMs(escopo: string, agora: number = Date.now()): number {
    const e = ler()[escopo];
    if (!e || !Number.isFinite(e.ate) || !Number.isFinite(e.espera)) return 0;
    const falta = e.ate - agora;
    if (falta <= 0) return 0;
    return Math.min(falta, e.espera);
}

export function registrarFalhaPin(escopo: string, agora: number = Date.now()): void {
    const estado = ler();
    const atual = estado[escopo];
    const falhas = (Number.isFinite(atual?.falhas) ? atual.falhas : 0) + 1;
    if (falhas >= PIN_FALHAS_ATE_BLOQUEAR) {
        const espera = PIN_ESPERAS_MS[Math.min(falhas - PIN_FALHAS_ATE_BLOQUEAR, PIN_ESPERAS_MS.length - 1)];
        estado[escopo] = { falhas, ate: agora + espera, espera };
    } else {
        estado[escopo] = { falhas, ate: 0, espera: 0 };
    }
    gravar(estado);
}

export function registrarAcertoPin(escopo: string): void {
    const estado = ler();
    if (!(escopo in estado)) return;
    delete estado[escopo];
    gravar(estado);
}

/**
 * Texto de erro da tela: o aviso de bloqueio quando ha bloqueio, senao o texto de
 * "PIN incorreto" que a tela ja usava. `modelo` e a frase traduzida com `{tempo}`.
 */
export function textoErroPin(escopo: string, modelo: string, textoPadrao: string, agora: number = Date.now()): string {
    const ms = bloqueioRestanteMs(escopo, agora);
    if (ms <= 0) return textoPadrao;
    const seg = Math.ceil(ms / 1000);
    const tempo = seg < 60 ? `${seg} s` : `${Math.ceil(seg / 60)} min`;
    return modelo.replace('{tempo}', tempo);
}
