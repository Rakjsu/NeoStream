import { test, expect } from '@playwright/test';
import { launchApp, seedProfiles, startMockServer, type LaunchedApp } from './helpers';

/**
 * O painel corta o que passa da altura da tela (Dashboard.tsx: `main` com
 * overflow-hidden), então CADA tela precisa da própria área de rolagem.
 * Minha Lista, Histórico e Downloads não tinham: o que não cabia na janela
 * não era alcançável nem com a roda do mouse. Com a Escala da interface ou o
 * Modo TV, 100vh media mais que a janela e cortava o fim de todas as telas.
 */

const GREETING = /Bom dia|Boa tarde|Boa noite/;
const TOTAL = 60;

let server: Awaited<ReturnType<typeof startMockServer>>;
let launched: LaunchedApp | null = null;

test.beforeAll(async () => { server = await startMockServer(); });
test.afterAll(async () => { await server.close(); });
test.afterEach(async () => { await launched?.close(); launched = null; });

for (const [nome, rota] of [
    ['Favoritos', 'my-list?tab=favorites'],
    ['Ver depois', 'my-list?tab=watchLater'],
    ['Fila', 'my-list?tab=queue'],
    ['Histórico', 'history'],
] as const) {
    test(`${nome}: a roda do mouse leva até o último item`, async () => {
        launched = await launchApp({ serverUrl: server.url });
        const { page } = launched;
        await seedProfiles(page, { active: 'adult' });
        await expect(page.getByText(GREETING)).toBeVisible();

        await page.evaluate((total) => {
            const sufixo = `e2e-adult__pl_${localStorage.getItem('neostream_active_playlist_id') || 'default'}`;
            const n = Array.from({ length: total }, (_, i) => i + 1);
            const quando = new Date().toISOString();
            const nome = (i: number) => `Titulo de teste ${String(i).padStart(3, '0')}`;
            localStorage.setItem(`neostream_profile_${sufixo}`, JSON.stringify({
                favorites: n.map(i => ({ id: String(9000 + i), type: 'movie', title: nome(i), poster: '', addedAt: quando })),
            }));
            localStorage.setItem(`neostream_watchlater_${sufixo}`, JSON.stringify(
                n.map(i => ({ id: String(9000 + i), type: 'movie', name: nome(i), cover: '', addedAt: Date.now() }))));
            localStorage.setItem(`neostream_play_queue_${sufixo}`, JSON.stringify(
                n.map(i => ({ id: String(9000 + i), name: nome(i), addedAt: Date.now() }))));
            localStorage.setItem(`movie_watch_progress_${sufixo}`, JSON.stringify(
                n.map(i => ({ movieId: String(9000 + i), movieName: nome(i), profileId: 'e2e-adult', currentTime: 600, duration: 6000, progress: 10, watchedAt: Date.now() - i * 1000, completed: false }))));
        }, TOTAL);
        await page.evaluate(r => { window.location.hash = `#/dashboard/${r}`; }, rota);

        const itens = page.locator('main').getByText(/Titulo de teste \d{3}/);
        await expect(itens.first()).toBeVisible();
        await expect(itens).toHaveCount(TOTAL);
        const ultimo = itens.last();
        await expect(ultimo).not.toBeInViewport();

        const area = (await page.locator('main').boundingBox())!;
        await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
        await expect(async () => {
            await page.mouse.wheel(0, 4000);
            await expect(ultimo).toBeInViewport({ ratio: 1, timeout: 250 });
        }).toPass({ timeout: 10_000 });
    });
}

test('Downloads em janela baixa: a roda do mouse leva até o fim', async () => {
    launched = await launchApp({ serverUrl: server.url });
    const { page, app } = launched;
    await seedProfiles(page, { active: 'adult' });
    await expect(page.getByText(GREETING)).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => {
        const janela = BrowserWindow.getAllWindows()[0];
        janela.setMinimumSize(400, 300);
        janela.setSize(1000, 480);
    });
    await page.evaluate(() => { window.location.hash = '#/dashboard/downloads'; });
    const tela = page.locator('.downloads-page');
    await expect(tela).toBeVisible();
    const falta = () => tela.evaluate(el => {
        const fim = Math.max(...Array.from(el.children, f => getComputedStyle(f).position === 'fixed' ? 0 : f.getBoundingClientRect().bottom));
        return Math.round(fim - document.querySelector('main')!.getBoundingClientRect().bottom);
    });
    expect(await falta()).toBeGreaterThan(0);

    await page.mouse.move(600, 300);
    await expect(async () => {
        await page.mouse.wheel(0, 2000);
        expect(await falta()).toBeLessThanOrEqual(0);
    }).toPass({ timeout: 10_000 });
});

test('com a escala em 125% e o Modo TV, nenhuma tela passa da janela', async () => {
    launched = await launchApp({ serverUrl: server.url });
    const { page } = launched;
    await page.evaluate(() => {
        localStorage.setItem('neostream_theme', JSON.stringify({ scale: 125 }));
        localStorage.setItem('neostream_tv_mode', '1');
    });
    await seedProfiles(page, { active: 'adult' });
    await expect(page.getByText(GREETING)).toBeVisible();
    expect(Number(await page.evaluate(() => getComputedStyle(document.body).zoom))).toBeCloseTo(1.5625);

    const sobra = (seletor: string) => page.locator(seletor).first().evaluate(el => {
        const r = el.getBoundingClientRect();
        return Math.round(Math.max(-r.left, -r.top, r.right - window.innerWidth, r.bottom - window.innerHeight));
    });
    for (const rota of ['home', 'live', 'guide', 'vod', 'series', 'my-list', 'history', 'downloads', 'settings']) {
        await page.evaluate(r => { window.location.hash = `#/dashboard/${r}`; }, rota);
        await expect(page.locator('main > div').first()).toBeVisible();
        expect(await sobra('main'), rota).toBeLessThanOrEqual(1);
    }

    await page.evaluate(() => { window.location.hash = '#/dashboard/settings'; });
    const sobre = page.locator('.settings-nav .nav-item').last();
    await sobre.scrollIntoViewIfNeeded();
    await expect(sobre).toBeInViewport({ ratio: 1 });
});

test('boas-vindas em janela baixa: dá para rolar até o fim', async () => {
    launched = await launchApp();
    const { page, app } = launched;
    await app.evaluate(({ BrowserWindow }) => {
        const janela = BrowserWindow.getAllWindows()[0];
        janela.setMinimumSize(400, 300);
        janela.setSize(1000, 480);
    });
    await page.locator('.welcome-continue').click();
    const ultimo = page.locator('.welcome-back');
    await expect(ultimo).toBeVisible();
    await expect(ultimo).not.toBeInViewport({ ratio: 1 });
    await page.mouse.move(500, 260);
    await expect(async () => {
        await page.mouse.wheel(0, 2000);
        await expect(ultimo).toBeInViewport({ ratio: 1, timeout: 250 });
    }).toPass({ timeout: 10_000 });
});
