/**
 * Arruma o que a pessoa cola nos campos de uma lista Xtream.
 *
 * O endereço quase sempre vem de uma mensagem do vendedor, e a cópia traz junto
 * um espaço, uma quebra de linha ou o link inteiro da lista. O app juntava isso
 * com `/player_api.php` como veio: `http://host/ ` virava
 * `http://host/%20/player_api.php`, e o provedor respondia 404 para um endereço
 * que na tela parecia certo.
 */

/** Espaços e os caracteres invisíveis que WhatsApp e páginas web põem na cópia. */
const INVISIVEIS = '\\s\\u200B-\\u200F\\u2060\\uFEFF'
const TODOS_OS_ESPACOS = new RegExp(`[${INVISIVEIS}]+`, 'g')
const ESPACOS_NAS_PONTAS = new RegExp(`^[${INVISIVEIS}]+|[${INVISIVEIS}]+$`, 'g')

/** Os arquivos que o próprio app acrescenta; no link colado eles sobram. */
const ARQUIVO_DA_API = /^(https?:\/\/[^?#]*?)\/(?:player_api|panel_api|get|xmltv)\.php(?:[?#].*)?$/i

/**
 * Endereço do servidor pronto para usar:
 *  - sem espaço nenhum (URL não tem);
 *  - com `http://` quando veio só o host (`provedor.com:8080`);
 *  - sem `/get.php?…` e afins, quando colaram o link da lista M3U.
 * A barra no fim fica como veio: a lista salva é reconhecida pelo endereço
 * exato, e tirá-la duplicaria quem já se cadastrou com ela.
 */
export function arrumarEnderecoDoProvedor(bruto: unknown): string {
    const texto = String(bruto ?? '').replace(TODOS_OS_ESPACOS, '')
    if (!texto) return ''
    const comEsquema = /^[a-z][a-z\d+.-]*:\//i.test(texto) ? texto : `http://${texto}`
    return (ARQUIVO_DA_API.exec(comEsquema)?.[1] ?? comEsquema).replace(/\/{2,}$/, '/')
}

/** Usuário ou senha sem o espaço que veio nas pontas da cópia. */
export function apararCredencial(bruto: unknown): string {
    return String(bruto ?? '').replace(ESPACOS_NAS_PONTAS, '')
}
