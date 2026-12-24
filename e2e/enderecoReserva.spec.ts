import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { launchApp, seedProfiles, startMockServer, USERNAME, PASSWORD, type LaunchedApp } from './helpers';

/**
 * Endereço reserva do provedor. O principal é um endereço morto em 127.0.0.1
 * (porta fechada: conexão recusada na hora) e a reserva é o servidor simulado:
 * o app tem de carregar o catálogo e montar a URL do canal pela reserva. No
 * outro caso o principal está vivo e a reserva não pode receber pedido nenhum.
 */

const GREETING = /Bom dia|Boa tarde|Boa noite/;
const PRINCIPAL_MORTO = 'http://127.0.0.1:1';

let server: Awaited<ReturnType<typeof startMockServer>>;
let launched: LaunchedApp | null = null;

test.beforeAll(async () => { server = await startMockServer(); });
test.afterAll(async () => { await server.close(); });
test.afterEach(async () => { await launched?.close(); launched = null; });

/** Config do store com a lista Xtream ativa e a reserva cadastrada. */
function lista(principal: string, reserva: string) {
    const entrada = {
        id: 'pl_reserva_e2e',
        name: 'Com reserva',
        url: principal,
        username: USERNAME,
        password: PASSWORD,
        userInfo: { username: USERNAME, auth: 1, status: 'Active' },
        addedAt: Date.now(),
        reserveUrl: reserva,
    };
    return {
        auth: { url: principal, username: USERNAME, password: PASSWORD, userInfo: entrada.userInfo, reserveUrl: reserva },
        playlists: [entrada],
        activePlaylistId: entrada.id,
    };
}

async function abrir(config: object): Promise<Page> {
    launched = await launchApp({ extraStores: { config } });
    const page = launched.page;
    await seedProfiles(page, { active: 'adult' });
    return page;
}

function urlDoCanal(page: Page, streamId: number) {
    return page.evaluate(async (id) => {
        const r = await window.ipcRenderer.invoke('streams:get-live-url', { streamId: id }) as { success: boolean; url?: string };
        return r.url ?? null;
    }, streamId);
}

test('principal morto: o catálogo carrega e a URL do canal sai pela reserva', async () => {
    test.setTimeout(120000);
    const page = await abrir(lista(PRINCIPAL_MORTO, server.url));
    await expect(page.getByText(GREETING)).toBeVisible({ timeout: 45000 });

    await page.locator('button.nav-item[title="TV ao Vivo"]').click();
    await expect(page.getByText('Globo São Paulo HD').first()).toBeVisible({ timeout: 30000 });

    const url = await urlDoCanal(page, 101);
    expect(url).toBeTruthy();
    expect(url!.startsWith(`${server.url}/live/`)).toBe(true);

    // A identidade da lista não mudou: o endereço gravado continua o principal.
    const lista1 = await page.evaluate(async () => {
        const r = await window.ipcRenderer.invoke('playlists:list') as { playlists: { id: string; url: string; reserveUrl?: string }[] };
        return r.playlists;
    });
    expect(lista1).toHaveLength(1);
    expect(lista1[0].id).toBe('pl_reserva_e2e');
    expect(lista1[0].url).toBe(PRINCIPAL_MORTO);
    expect(lista1[0].reserveUrl).toBe(server.url);
});

test('principal vivo: a reserva não recebe nenhum pedido', async () => {
    test.setTimeout(120000);
    let pedidosNaReserva = 0;
    const reserva: Server = createServer((_req, res) => { pedidosNaReserva++; res.writeHead(500); res.end(); });
    await new Promise<void>((ok) => reserva.listen(0, '127.0.0.1', ok));
    try {
        const porta = (reserva.address() as { port: number }).port;
        const page = await abrir(lista(server.url, `http://127.0.0.1:${porta}`));
        await expect(page.getByText(GREETING)).toBeVisible({ timeout: 45000 });

        await page.locator('button.nav-item[title="TV ao Vivo"]').click();
        await expect(page.getByText('Globo São Paulo HD').first()).toBeVisible({ timeout: 30000 });

        const url = await urlDoCanal(page, 101);
        expect(url!.startsWith(`${server.url}/live/`)).toBe(true);
        expect(pedidosNaReserva).toBe(0);
    } finally {
        await new Promise<void>((ok) => reserva.close(() => ok()));
    }
});

test('editar só a reserva pela tela: salva, não recarrega e mantém o id e o endereço principal', async () => {
    test.setTimeout(120000);
    const page = await abrir({ ...lista(server.url, 'http://127.0.0.1:2'), playlists: [{ ...lista(server.url, server.url).playlists[0], reserveUrl: undefined }], auth: { ...lista(server.url, server.url).auth, reserveUrl: undefined } });
    await expect(page.getByText(GREETING)).toBeVisible({ timeout: 45000 });

    await page.locator('button.nav-item[title="Configurações"]').click();
    await page.locator('.settings-nav .nav-item', { hasText: 'Playlists' }).click();
    await expect(page.locator('.playlists-item').first()).toBeVisible({ timeout: 10000 });
    await page.locator('.playlists-item.active').getByRole('button', { name: 'Editar' }).click();

    const campo = page.getByPlaceholder('Endereço reserva (opcional)');
    await expect(campo).toHaveValue('');
    // Reserva fora do ar: salva do mesmo jeito (ela pode estar desligada agora).
    await campo.fill(' 127.0.0.1:2 ');
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByText(/não respondeu agora/)).toBeVisible({ timeout: 20000 });
    await expect(page.locator('.playlists-add-form')).toHaveCount(0, { timeout: 20000 });

    const itens = await page.evaluate(async () => {
        const r = await window.ipcRenderer.invoke('playlists:list') as { playlists: { id: string; url: string; reserveUrl?: string }[] };
        return r.playlists;
    });
    expect(itens).toHaveLength(1);
    expect(itens[0].id).toBe('pl_reserva_e2e');
    expect(itens[0].url).toBe(server.url);
    expect(itens[0].reserveUrl).toBe('http://127.0.0.1:2');
});

test('principal vivo no começo e morto depois: abrir um canal toca pela reserva, sem recarregar o catálogo', async () => {
    test.setTimeout(120000);
    const principal = await startMockServer();
    let principalAberto = true;
    try {
        const page = await abrir(lista(principal.url, server.url));
        await expect(page.getByText(GREETING)).toBeVisible({ timeout: 45000 });
        await page.locator('button.nav-item[title="TV ao Vivo"]').click();
        await expect(page.getByText('Globo São Paulo HD').first()).toBeVisible({ timeout: 30000 });

        // Com o principal vivo a URL sai dele.
        expect((await urlDoCanal(page, 101))!.startsWith(`${principal.url}/live/`)).toBe(true);

        // O principal morre; o catálogo já está na tela (e em cache).
        await principal.close();
        principalAberto = false;
        // O último contato bom vale 60 s: adianta o relógio do main em vez de esperar.
        await launched!.app.evaluate(() => {
            const relogio = Date.now;
            Date.now = () => relogio() + 61_000;
        });

        const url = await urlDoCanal(page, 101);
        expect(url).toBeTruthy();
        expect(url!.startsWith(`${server.url}/live/`)).toBe(true);
        // O catálogo continua na tela: nada recarregou.
        await expect(page.getByText('Globo São Paulo HD').first()).toBeVisible();
    } finally {
        if (principalAberto) await principal.close();
    }
});

test('o principal cai com o canal aberto: o player pede a mesma URL na reserva', async () => {
    test.setTimeout(120000);
    const principal = await startMockServer();
    let principalAberto = true;
    try {
        const page = await abrir(lista(principal.url, server.url));
        await expect(page.getByText(GREETING)).toBeVisible({ timeout: 45000 });
        await page.locator('button.nav-item[title="TV ao Vivo"]').click();
        await expect(page.getByText('Globo São Paulo HD').first()).toBeVisible({ timeout: 30000 });

        // Dentro da validade do contato: a URL ainda sai do principal, que já morreu.
        await principal.close();
        principalAberto = false;
        const noPrincipal = page.waitForRequest(r => r.url().startsWith(`${principal.url}/live/`), { timeout: 30000 });
        const naReserva = page.waitForRequest(r => r.url().startsWith(`${server.url}/live/`), { timeout: 60000 });
        await page.getByText('Globo São Paulo HD').first().click();
        const antes = new URL((await noPrincipal).url());
        await page.getByRole('button', { name: /Assistir Agora/ }).click();
        expect(new URL((await naReserva).url()).pathname).toBe(antes.pathname);
        await expect(page.getByText(/endereço reserva/i).first()).toBeVisible();
    } finally {
        if (principalAberto) await principal.close();
    }
});
