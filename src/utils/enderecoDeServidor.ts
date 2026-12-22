/**
 * O texto colado no campo de lista M3U é só o endereço de um servidor
 * (`http://provedor.com/`), sem caminho nem parâmetros?
 *
 * Uma lista M3U é um arquivo: o link dela tem `/get.php?…` ou `/lista.m3u`. O
 * endereço puro é o da conta com usuário e senha, e o app só dizia que "a lista"
 * era inválida, sem contar que o lugar dele é a outra opção da mesma tela.
 */
export function ehSoEnderecoDeServidor(texto: string): boolean {
    const limpo = texto.trim();
    if (!limpo) return false;
    try {
        const url = new URL(/^[a-z][a-z\d+.-]*:\//i.test(limpo) ? limpo : `http://${limpo}`);
        return /^https?:$/.test(url.protocol) && url.pathname === '/' && url.search === '';
    } catch {
        return false;
    }
}
