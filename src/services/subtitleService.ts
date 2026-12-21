/**
 * Subtitle Service
 * Fetches subtitles from OpenSubtitles API via IPC (bypasses CORS)
 */

import { classificarFalhaDeLegenda, type MotivoDeLegenda } from './motivoDeLegenda';

// JWT token cache
let cachedToken: string | null = null;
let tokenExpiry: number = 0;

/**
 * Último status HTTP que a API do OpenSubtitles devolveu numa FALHA.
 *
 * Guardado porque o motivo da falha morria no console: quem pergunta depois
 * ("por que não veio legenda?") precisa saber se foi a cota do dia ou se o
 * título realmente não tem — ver motivoDeLegenda.ts.
 */
let ultimoStatusDeFalha: number | null = null;

interface SubtitleResult {
    id: string;
    language: string;
    release: string;
    downloadCount: number;
    url: string;
    fileId: number;
    hearingImpaired: boolean;
    foreignPartsOnly: boolean;
}

interface SubtitleSearchParams {
    query?: string;
    imdbId?: string;
    tmdbId?: string | number;
    languages?: string; // e.g., 'pt-br,en'
    season?: number;
    episode?: number;
    forcedOnly?: boolean; // For auto-loading "foreign parts only" subtitles
}

interface OpenSubtitlesFile {
    file_id?: number;
    file_name?: string;
}

interface OpenSubtitlesAttributes {
    language?: string;
    release?: string;
    download_count?: number;
    url?: string;
    files?: OpenSubtitlesFile[];
    hearing_impaired?: boolean;
    foreign_parts_only?: boolean;
}

interface OpenSubtitlesItem {
    id: string;
    attributes?: OpenSubtitlesAttributes;
}

interface OpenSubtitlesSearchData {
    data?: OpenSubtitlesItem[];
}

interface OpenSubtitlesLoginData {
    token?: string;
}

interface OpenSubtitlesDownloadData {
    link?: string;
}

interface OpenSubtitlesResponse<TData = unknown> {
    success: boolean;
    status?: number;
    data?: TData;
    error?: string;
}

/**
 * Make request to OpenSubtitles via IPC (bypasses CORS)
 */
async function openSubtitlesRequest(
    endpoint: string,
    method: 'GET' | 'POST' = 'GET',
    body?: unknown
): Promise<OpenSubtitlesResponse> {
    if (!window.ipcRenderer) {
        console.error('IPC not available - not running in Electron');
        return { success: false, error: 'IPC not available' };
    }

    return window.ipcRenderer.invoke('opensubtitles:request', { endpoint, method, body }) as Promise<OpenSubtitlesResponse>;
}

/**
 * Login to OpenSubtitles and get JWT token
 */
async function getAuthToken(): Promise<string | null> {
    // Return cached token if still valid (with 5 min buffer)
    if (cachedToken && Date.now() < tokenExpiry - 300000) {
        return cachedToken;
    }

    try {
        const result = await openSubtitlesRequest('/login', 'POST');

        if (!result.success) {
            console.error('OpenSubtitles login failed:', result.status, result.error);
            ultimoStatusDeFalha = result.status ?? null;
            return null;
        }

        const data = result.data as OpenSubtitlesLoginData | undefined;
        if (data?.token) {
            cachedToken = data.token;
            // Token is valid for 24 hours, cache for 23 hours
            tokenExpiry = Date.now() + (23 * 60 * 60 * 1000);
                        return cachedToken;
        }

        return null;
    } catch (error) {
        console.error('Error logging in to OpenSubtitles:', error);
        return null;
    }
}

/**
 * Por que a busca não trouxe legenda — para a tela parar de dizer "nenhuma
 * legenda encontrada" quando o que falta é a chave do usuário.
 *
 * Lê a configuração do main na hora (é a causa mais comum e a única que a
 * pessoa resolve sozinha) e combina com o último status de falha registrado.
 */
export async function motivoDeNaoTerLegenda(): Promise<MotivoDeLegenda> {
    let temCredencial: boolean;
    try {
        const cfg = await window.ipcRenderer?.invoke('opensubtitles:get-config') as
            { apiKey?: string; username?: string; password?: string } | undefined;
        temCredencial = !!(cfg?.apiKey && cfg?.username && cfg?.password);
    } catch {
        // Sem IPC (fora do Electron) não dá para afirmar que falta credencial:
        // cair em 'provedor' é mais honesto do que mandar configurar a chave.
        return 'provedor';
    }
    return classificarFalhaDeLegenda({ temCredencial, status: ultimoStatusDeFalha });
}

/** Languages offered in the player's subtitle menu. */
export const SUBTITLE_LANGUAGE_OPTIONS: { code: string; label: string }[] = [
    { code: 'pt-br', label: 'Português (BR)' },
    { code: 'pt-pt', label: 'Português (PT)' },
    { code: 'en', label: 'English' },
    { code: 'es', label: 'Español' },
];

/**
 * Search for subtitles on OpenSubtitles
 */
export async function searchSubtitles(params: SubtitleSearchParams): Promise<SubtitleResult[]> {
    try {
        // Get auth token first
        const token = await getAuthToken();
        if (!token) {
            console.error('Failed to get OpenSubtitles auth token');
            return [];
        }
        ultimoStatusDeFalha = null;

        const searchParams = new URLSearchParams();

        if (params.query) searchParams.set('query', params.query);
        if (params.imdbId) searchParams.set('imdb_id', params.imdbId);
        if (params.tmdbId) searchParams.set('tmdb_id', String(params.tmdbId));
        if (params.languages) searchParams.set('languages', params.languages);
        if (params.season) searchParams.set('season_number', String(params.season));
        if (params.episode) searchParams.set('episode_number', String(params.episode));

        const result = await openSubtitlesRequest(
            `/subtitles?${searchParams.toString()}`,
            'GET',
            { authToken: token }
        );

        if (!result.success) {
            console.error('OpenSubtitles search failed:', result.status, result.error);
            ultimoStatusDeFalha = result.status ?? null;
            return [];
        }

        const data = result.data as OpenSubtitlesSearchData | undefined;

        if (!data?.data || !Array.isArray(data.data)) {
            return [];
        }

        // Map to simpler format
        const allSubs = data.data.map((item) => ({
            id: item.id,
            language: item.attributes?.language || 'unknown',
            release: item.attributes?.release || item.attributes?.files?.[0]?.file_name || 'Unknown',
            downloadCount: item.attributes?.download_count || 0,
            url: item.attributes?.url || '',
            fileId: item.attributes?.files?.[0]?.file_id || 0,
            hearingImpaired: item.attributes?.hearing_impaired || false,
            foreignPartsOnly: item.attributes?.foreign_parts_only || false
        })).filter((sub: SubtitleResult) => sub.fileId > 0);

        // If looking for forced subtitles only (for auto-load on movie start)
        if (params.forcedOnly) {
            const forcedSubs = allSubs.filter((sub: SubtitleResult) => sub.foreignPartsOnly);
                        return forcedSubs;
        }

        // Prefer full subtitles (not HI, not foreign parts only)
        const fullSubs = allSubs.filter((sub: SubtitleResult) =>
            !sub.hearingImpaired && !sub.foreignPartsOnly
        );

        // Return full subs if available, otherwise all subs
                return fullSubs.length > 0 ? fullSubs : allSubs;
    } catch (error) {
        console.error('Error searching subtitles:', error);
        return [];
    }
}

/**
 * Download subtitle file and get the content URL
 */
export async function downloadSubtitle(fileId: number): Promise<string | null> {
    try {
        // Get auth token first
        const token = await getAuthToken();
        if (!token) {
            console.error('Failed to get OpenSubtitles auth token for download');
            return null;
        }

        const result = await openSubtitlesRequest('/download', 'POST', {
            file_id: fileId,
            authToken: token
        });

        if (!result.success) {
            console.error('OpenSubtitles download failed:', result.status, result.error);
            return null;
        }

        const data = result.data as OpenSubtitlesDownloadData | undefined;
        return data?.link || null;
    } catch (error) {
        console.error('Error downloading subtitle:', error);
        return null;
    }
}

/**
 * Legendas já baixadas nesta sessão, por `file_id` do OpenSubtitles.
 *
 * Cada `/download` conta na cota diária da conta do PRÓPRIO usuário (a chave e
 * o login são dele), e a conta gratuita tem poucos por dia. O conteúdo de um
 * `file_id` não muda, então baixar o mesmo arquivo duas vezes é só cota
 * queimada: "Desligada" no menu e CC de novo, voltar ao idioma anterior,
 * reabrir o mesmo filme, pedir a legenda no seletor de cast, buscar de novo
 * no mpv.
 *
 * Guarda a PROMESSA, não só o texto: dois pedidos simultâneos do mesmo arquivo
 * dividem um download. Falha não fica memorizada — a próxima tentativa baixa.
 * O limite existe porque uma legenda longa passa de 100 KB.
 */
const LEGENDAS_GUARDADAS_MAX = 30;
const vttPorArquivo = new Map<number, Promise<string | null>>();

async function baixarVttDoArquivo(fileId: number): Promise<string | null> {
    const link = await downloadSubtitle(fileId);
    if (!link) return null;
    return fetchSubtitleContent(link);
}

function vttDoArquivo(fileId: number): Promise<string | null> {
    const guardada = vttPorArquivo.get(fileId);
    if (guardada) {
        // Mais recente vai para o fim: o limite descarta a mais antiga.
        vttPorArquivo.delete(fileId);
        vttPorArquivo.set(fileId, guardada);
        return guardada;
    }
    // downloadSubtitle e fetchSubtitleContent nunca rejeitam (todo erro vira
    // null), então falhar aqui é devolver null. Só esquece a PRÓPRIA entrada:
    // se o limite já a descartou e outro pedido do mesmo arquivo tomou o
    // lugar, esse não é apagado.
    const pedido: Promise<string | null> = baixarVttDoArquivo(fileId).then((vtt) => {
        if (!vtt && vttPorArquivo.get(fileId) === pedido) vttPorArquivo.delete(fileId);
        return vtt;
    });
    vttPorArquivo.set(fileId, pedido);
    while (vttPorArquivo.size > LEGENDAS_GUARDADAS_MAX) {
        const maisAntiga = vttPorArquivo.keys().next().value;
        if (maisAntiga === undefined) break;
        vttPorArquivo.delete(maisAntiga);
    }
    return pedido;
}

/**
 * Convert SRT content to WebVTT format for HTML5 video
 */
export function srtToVtt(srtContent: string): string {
    // Add WebVTT header
    let vtt = 'WEBVTT\n\n';

    // Replace SRT timestamp format (00:00:00,000) with VTT format (00:00:00.000)
    const converted = srtContent
        .replace(/\r\n/g, '\n')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');

    vtt += converted;
    return vtt;
}

/** Extensões que a tela do player interno aceita (ele só desenha VTT). */
export const DISK_SUBTITLE_EXTENSIONS = ['srt', 'vtt'] as const;

/**
 * Normaliza a legenda vinda do disco: VTT passa reto, SRT é convertido.
 *
 * O `trim()` também come o BOM que o Bloco de Notas escreve — sem ele o
 * `startsWith('WEBVTT')` erra e o arquivo é tratado como SRT, virando lixo.
 */
export function diskSubtitleToVtt(content: string): string {
    const limpo = content.replace(/^\uFEFF/, '').trim();
    return limpo.startsWith('WEBVTT') ? limpo : srtToVtt(limpo);
}

/**
 * Abre o diálogo do sistema e devolve a legenda escolhida (null = desistiu).
 *
 * `withContent` fica a cargo de quem chama: o player interno precisa do texto
 * (desenha a legenda ele mesmo), o mpv só do caminho — e ler e decodificar
 * megabytes que ninguém vai usar não é de graça.
 *
 * `extensions` vazio = todas as que o main aceita (é o que o mpv quer: ele
 * desenha .ass com estilo).
 */
export async function openSubtitleFileFromDisk(
    extensions: string[] = [...DISK_SUBTITLE_EXTENSIONS],
    withContent = true
): Promise<{ name: string; path: string; content?: string } | null> {
    if (typeof window === 'undefined' || !window.ipcRenderer) return null;
    try {
        const result = await window.ipcRenderer.invoke('subtitle:open-file', { extensions, withContent }) as
            { success?: boolean; name?: string; path?: string; content?: string };
        if (!result?.success || !result.path || !result.name) return null;
        return { name: result.name, path: result.path, content: result.content };
    } catch {
        return null;
    }
}

/**
 * Fetch subtitle content and convert to VTT
 */
export async function fetchSubtitleContent(url: string): Promise<string | null> {
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) return null;

        const content = await response.text();

        // Check if already VTT
        if (content.trim().startsWith('WEBVTT')) {
            return content;
        }

        // Convert SRT to VTT
        return srtToVtt(content);
    } catch (error) {
        console.error('Error fetching subtitle content:', error);
        return null;
    }
}

/**
 * Por que a legenda veio "diferente do pedido". É DADO, não frase: o serviço
 * não conhece o idioma da interface, e o texto pronto que ele devolvia chegava
 * em português para quem usa o app em inglês ou espanhol (#D007). Quem mostra
 * (useSubtitleManager) monta a frase com o t().
 */
export type SubtitleWarning =
    /** Não havia legenda no idioma preferido; veio a de outro idioma. */
    | { kind: 'fallbackLanguage'; wanted: string; got: string }
    /** Só havia legenda forçada de edição especial (Extended/Director's Cut): ignorada. */
    | { kind: 'specialEditionsOnly' };

/**
 * Auto-fetch best subtitle for a movie/series
 * Uses user's preferred language from settings
 */
export async function autoFetchSubtitle(params: {
    title: string;
    tmdbId?: string | number;
    imdbId?: string;
    season?: number;
    episode?: number;
    /** Explicit language pick from the player menu — strict, no fallback chain. */
    language?: string;
}): Promise<{ url: string; language: string; vttContent: string; warning?: SubtitleWarning } | null> {
    try {
        // Get user's preferred subtitle language from settings
        const { playbackService } = await import('./playbackService');

        // Reload config to ensure we have latest profile settings
        playbackService.reloadConfig();
        const config = playbackService.getConfig();

        // Build language priority based on user preference
        const preferredLang = params.language || config.subtitleLanguage;
        let preferredLanguages: string[];

        if (params.language) {
            // The user picked this language explicitly — search only it.
            preferredLanguages = [params.language];
        } else
        switch (preferredLang) {
            case 'pt-br':
                preferredLanguages = ['pt-br', 'pt', 'en'];
                break;
            case 'pt':
                preferredLanguages = ['pt', 'pt-br', 'en'];
                break;
            case 'en':
                preferredLanguages = ['en', 'pt-br', 'pt'];
                break;
            case 'es':
                preferredLanguages = ['es', 'en', 'pt-br'];
                break;
            default:
                preferredLanguages = ['pt-br', 'pt', 'en'];
        }

                
        // Clean the title - remove tags like [4K], [L], (2021), season/episode markers, etc.
        const cleanTitle = params.title
            .replace(/\s*\[.*?\]\s*/g, '') // Remove [anything]
            .replace(/\s*\(\d{4}\)\s*/g, '') // Remove (year)
            .replace(/\s*[-–—]\s*T\d+\s*E\d+\s*/gi, '') // Remove "- T1 E1" or "– T01 E05"
            .replace(/\s*[-–—]\s*S\d+\s*E\d+\s*/gi, '') // Remove "- S1 E1" or "– S01 E05"
            .replace(/\s*S\d+[.\s]*E\d+\s*/gi, '') // Remove "S1E1" or "S01.E01"
            .replace(/\s*[-–—]\s*Temporada\s*\d+\s*Epis[oó]dio\s*\d+\s*/gi, '') // Remove "- Temporada 1 Episódio 1"
            .replace(/\s*[-–—]\s*Temp\s*\d+\s*Ep\s*\d+\s*/gi, '') // Remove "- Temp 1 Ep 1"
            .replace(/\s*[-–—]\s*Season\s*\d+\s*Episode\s*\d+\s*/gi, '') // Remove "- Season 1 Episode 1"
            .trim();

        
        // Extract sequel number from title (e.g., "9" from "Velozes & Furiosos 9")
        const extractSequelNumber = (title: string): string | null => {
            // Normalize dots/underscores to spaces for matching
            const normalized = title.replace(/[._]/g, ' ');

            // Match number patterns - be generous to catch variations
            const patterns = [
                /[\s.](IX|VIII|VII|VI|V|IV|III|II|I)[\s.]/i,  // Roman numerals with separators
                /[\s.](\d{1,2})[\s.]/,                         // "Movie 9 " or "Movie.9."
                /[\s.](\d{1,2})$/,                             // "Movie 9" at end
                /[\s.](\d{1,2})[-:]/,                          // "Movie 9:" or "Movie 9-"
                /\b(IX|VIII|VII|VI|V|IV|III|II|I)\b/i,        // Roman numerals standalone
            ];

            for (const pattern of patterns) {
                const match = normalized.match(pattern);
                if (match) {
                    // Convert Roman numerals
                    const value = match[1].toUpperCase();
                    const romanMap: Record<string, string> = {
                        'I': '1', 'II': '2', 'III': '3', 'IV': '4', 'V': '5',
                        'VI': '6', 'VII': '7', 'VIII': '8', 'IX': '9', 'X': '10'
                    };
                    return romanMap[value] || match[1];
                }
            }
            return null;
        };

        const movieNumber = extractSequelNumber(cleanTitle);
        
        // If no TMDB/IMDB IDs provided, try to look them up
        let tmdbId = params.tmdbId;
        let imdbId = params.imdbId;

        if (!tmdbId && !imdbId) {
                        try {
                // Extract year from original title if present
                const yearMatch = params.title.match(/\((\d{4})\)/);
                const year = yearMatch ? yearMatch[1] : undefined;

                const { searchMovieByName, searchSeriesByName } = await import('./tmdb');

                // For series with season/episode, search as series
                if (params.season !== undefined && params.episode !== undefined) {
                    const series = await searchSeriesByName(cleanTitle, year);
                    if (series?.id) {
                        tmdbId = series.id;
                        imdbId = series.imdb_id;
                                            }
                } else {
                    // Search as movie
                    const movie = await searchMovieByName(cleanTitle, year);
                    if (movie?.id) {
                        tmdbId = movie.id;
                        imdbId = movie.imdb_id;
                                            }
                }
            } catch (error) {
                console.warn('Failed to lookup TMDB IDs:', error);
            }
        }

        let results: SubtitleResult[] = [];

        // Strategy 1: Search by TMDB ID (most accurate)
        if (tmdbId) {
                        results = await searchSubtitles({
                tmdbId: tmdbId,
                languages: preferredLanguages.join(','),
                season: params.season,
                episode: params.episode
            });
                    }

        // Strategy 2: Search by IMDB ID if TMDB didn't work
        if (results.length === 0 && imdbId) {
                        results = await searchSubtitles({
                imdbId: imdbId,
                languages: preferredLanguages.join(','),
                season: params.season,
                episode: params.episode
            });
                    }

        // Strategy 3: Fall back to title search
        if (results.length === 0) {
                        results = await searchSubtitles({
                query: cleanTitle,
                languages: preferredLanguages.join(','),
                season: params.season,
                episode: params.episode
            });
                    }

        if (results.length === 0) {
                        return null;
        }

        // Normalize language codes to lowercase for comparison
        const normalizedPreferredLang = preferredLang.toLowerCase();
        const normalizedPreferredLanguages = preferredLanguages.map(l => l.toLowerCase());

        // Filter to get only subtitles in the preferred language (first choice) - case insensitive
        let filteredResults = results.filter(r =>
            r.language.toLowerCase() === normalizedPreferredLang
        );

        // If movie has a sequel number, filter to match the correct sequel
        if (movieNumber && filteredResults.length > 0) {
            // First, try to find exact matches (release contains the same number)
            const exactMatches = filteredResults.filter(r => {
                const releaseNumber = extractSequelNumber(r.release);
                return releaseNumber === movieNumber;
            });

            // Check if all exact matches are Director's Cut/Special editions (English + Portuguese)
            const specialEditionPatterns = /director.?s?.?cut|extended|unrated|uncut|vers[aã]o\s*estendida|corte\s*do\s*diretor|edi[cç][aã]o\s*especial/i;
            const nonSpecialExactMatches = exactMatches.filter(r => !specialEditionPatterns.test(r.release));

            // If we have non-special exact matches, use those
            if (nonSpecialExactMatches.length > 0) {
                                filteredResults = nonSpecialExactMatches;
            } else if (exactMatches.length > 0) {
                // All exact matches are special editions - try to find non-special releases without number
                const nonSpecialNoNumber = filteredResults.filter(r => {
                    const releaseNumber = extractSequelNumber(r.release);
                    return releaseNumber === null && !specialEditionPatterns.test(r.release);
                });

                if (nonSpecialNoNumber.length > 0) {
                                        filteredResults = nonSpecialNoNumber;
                } else {
                    // Last resort: use exact matches even if special edition
                                        filteredResults = exactMatches;
                }
            } else {
                // No exact matches - exclude releases that have a DIFFERENT number
                const noConflictMatches = filteredResults.filter(r => {
                    const releaseNumber = extractSequelNumber(r.release);
                    // Accept if no number detected (might be generic title)
                    // Reject if number detected but doesn't match
                    return releaseNumber === null;
                });

                if (noConflictMatches.length > 0) {
                                        filteredResults = noConflictMatches;
                }
            }
        }

        // If we have results in the primary language, use those
        const candidateResults = filteredResults.length > 0 ? filteredResults : results;

        
        // Sort by preferred language, avoid special editions, and download count - case insensitive
        const sorted = candidateResults.sort((a, b) => {
            const aLangNorm = a.language.toLowerCase();
            const bLangNorm = b.language.toLowerCase();
            const aIndex = normalizedPreferredLanguages.indexOf(aLangNorm);
            const bIndex = normalizedPreferredLanguages.indexOf(bLangNorm);
            const aLangScore = aIndex === -1 ? 999 : aIndex;
            const bLangScore = bIndex === -1 ? 999 : bIndex;

            // Deprioritize special editions (Director's Cut, Extended, Unrated, etc. - English + Portuguese)
            const specialEditionPatterns = /director.?s?.?cut|extended|unrated|uncut|theatrical|vers[aã]o\s*estendida|corte\s*do\s*diretor|edi[cç][aã]o\s*especial/i;
            const aIsSpecial = specialEditionPatterns.test(a.release) ? 1 : 0;
            const bIsSpecial = specialEditionPatterns.test(b.release) ? 1 : 0;

            // Priority: Language > Special Edition > Download Count
            if (aLangScore !== bLangScore) return aLangScore - bLangScore;
            if (aIsSpecial !== bIsSpecial) return aIsSpecial - bIsSpecial; // Non-special comes first
            return b.downloadCount - a.downloadCount;
        });

        // Get the best subtitle
        const best = sorted[0];
        
        // Download the subtitle (uma vez por arquivo — ver vttDoArquivo)
        const vttContent = await vttDoArquivo(best.fileId);
        if (!vttContent) {
            console.error('Failed to download subtitle content');
            return null;
        }

        // Log first lines of VTT content for debugging
        
        // Create a blob URL for the VTT content
        const blob = new Blob([vttContent], { type: 'text/vtt' });
        const blobUrl = URL.createObjectURL(blob);
        
        // Check if we got a fallback language
        const selectedLangNorm = best.language.toLowerCase();
        const isPreferredLang = selectedLangNorm === normalizedPreferredLang;
        const warning: SubtitleWarning | undefined = !isPreferredLang
            ? { kind: 'fallbackLanguage', wanted: preferredLang, got: best.language }
            : undefined;

        return {
            url: blobUrl,
            language: best.language,
            vttContent: vttContent,
            warning: warning
        };
    } catch (error) {
        console.error('Error auto-fetching subtitle:', error);
        return null;
    }
}

/**
 * Cleanup blob URL when no longer needed
 */
export function cleanupSubtitleUrl(url: string): void {
    if (url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
    }
}

/**
 * Auto-fetch "Forced" (foreign parts only) subtitles for movies
 * These are subtitles for signs, foreign language dialogue, etc.
 * Used for auto-loading when movie starts (for dubbed content)
 */
export async function autoFetchForcedSubtitle(params: {
    title: string;
    tmdbId?: string | number;
    imdbId?: string;
    season?: number;
    episode?: number;
}): Promise<{ url: string; language: string; vttContent: string; warning?: SubtitleWarning } | null> {
    try {
        
        // Clean the title
        const cleanTitle = params.title
            .replace(/\s*\[.*?\]\s*/g, '')
            .replace(/\s*\(\d{4}\)\s*/g, '')
            .trim();

        // Get preferred language
        const { playbackService } = await import('./playbackService');
        playbackService.reloadConfig();
        const config = playbackService.getConfig();
        const preferredLang = config.subtitleLanguage || 'pt-br';

        // Try to get IDs if not provided
        let tmdbId = params.tmdbId;
        let imdbId = params.imdbId;

        if (!tmdbId && !imdbId) {
            try {
                const { searchMovieByName, searchSeriesByName } = await import('./tmdb');
                const yearMatch = params.title.match(/\((\d{4})\)/);
                const year = yearMatch ? yearMatch[1] : undefined;

                // Search as series if season/episode provided
                if (params.season !== undefined && params.episode !== undefined) {
                const series = await searchSeriesByName(cleanTitle, year);
                    if (series?.id) {
                        tmdbId = series.id;
                        imdbId = series.imdb_id;
                    }
                } else {
                    const movie = await searchMovieByName(cleanTitle, year);
                    if (movie?.id) {
                        tmdbId = movie.id;
                        imdbId = movie.imdb_id;
                    }
                }
            } catch {
                return null;
            }
        }

        // Search for forced subtitles only
        let results: SubtitleResult[] = [];

        if (tmdbId) {
            results = await searchSubtitles({
                tmdbId,
                languages: preferredLang,
                season: params.season,
                episode: params.episode,
                forcedOnly: true
            });
        }

        if (results.length === 0 && imdbId) {
            results = await searchSubtitles({
                imdbId,
                languages: preferredLang,
                season: params.season,
                episode: params.episode,
                forcedOnly: true
            });
        }

        if (results.length === 0) {
                        return null;
        }

        // Sort by download count and get best
        // NEVER use Extended/Director's Cut/Unrated for forced subtitles (English + Portuguese patterns)
        const specialEditionPatterns = /director'?s?\s*cut|extended|unrated|ultimate|theatrical\s*cut|special\s*edition|vers[aã]o\s*estendida|corte\s*do\s*diretor|edi[cç][aã]o\s*especial/i;
        const normalResults = results.filter(r => !specialEditionPatterns.test(r.release));
        const specialResults = results.filter(r => specialEditionPatterns.test(r.release));

        // Only use normal versions - reject special editions completely
        if (normalResults.length === 0) {
            if (specialResults.length > 0) {
                                return { url: '', language: '', vttContent: '', warning: { kind: 'specialEditionsOnly' } };
            }
                        return null;
        }

        const sorted = normalResults.sort((a, b) => b.downloadCount - a.downloadCount);
        
        const best = sorted[0];
        
        // Download the subtitle (uma vez por arquivo — ver vttDoArquivo)
        const vttContent = await vttDoArquivo(best.fileId);
        if (!vttContent) return null;

        // Log VTT content preview for debugging
        
        // Create blob URL
        const blob = new Blob([vttContent], { type: 'text/vtt' });
        const blobUrl = URL.createObjectURL(blob);

        return {
            url: blobUrl,
            language: best.language,
            vttContent: vttContent
        };
    } catch (error) {
        console.error('Error fetching forced subtitle:', error);
        return null;
    }
}
