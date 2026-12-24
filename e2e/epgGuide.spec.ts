import { test, expect, type Page } from '@playwright/test';
import { launchApp, seedProfiles, startMockServer, type LaunchedApp } from './helpers';

/**
 * EPG guide grid — structure & navigation. The scheduledDvr spec covers acting
 * on program blocks (schedule/remind); this covers the grid itself: the sticky
 * time header renders, channels list, the "now" line shows, and time paging
 * (◀/▶) shifts the window while "Hoje / Agora" resets it.
 */

const GREETING = /Bom dia|Boa tarde|Boa noite/;

let server: Awaited<ReturnType<typeof startMockServer>>;
let launched: LaunchedApp | null = null;

test.beforeAll(async () => { server = await startMockServer(); });
test.afterAll(async () => { await server.close(); });
test.afterEach(async () => { await launched?.close(); launched = null; });

async function openGuide(): Promise<Page> {
    launched = await launchApp({ serverUrl: server.url });
    const page = launched.page;
    await seedProfiles(page, { active: 'adult' });
    await expect(page.getByText(GREETING)).toBeVisible();
    await page.locator('button.nav-item[title="Guia de TV"]').click();
    // The lazily-loaded EPG has this future block; once it's up the grid is ready.
    await expect(page.getByText('Novela das Nove').first()).toBeVisible({ timeout: 20000 });
    return page;
}

test('guia: a grade renderiza cabeçalho de tempo, canais e a linha "Agora"', async () => {
    const page = await openGuide();

    // Sticky timeline header + at least one HH:MM tick.
    await expect(page.getByTestId('guide-timeline-header')).toBeVisible();
    await expect(page.getByTestId('guide-tick-first')).toHaveText(/^\d{1,2}:\d{2}$/);

    // Channel count chip ("N canais") proves rows were built.
    await expect(page.getByText(/\d+\s+canais/)).toBeVisible();

    // The "Agora" marker line is present (now is within the default window).
    await expect(page.getByText('Agora', { exact: true }).first()).toBeVisible();
});

test('guia: ◀/▶ deslocam a janela de tempo e "Hoje / Agora" volta ao padrão', async () => {
    const page = await openGuide();

    const firstTick = page.getByTestId('guide-tick-first');
    const original = (await firstTick.textContent())?.trim() ?? '';
    expect(original).toMatch(/^\d{1,2}:\d{2}$/);

    // Paging later shifts the window, so the first visible tick changes.
    await page.locator('button[aria-label="Mais tarde"]').click();
    await expect(firstTick).not.toHaveText(original);
    const later = (await firstTick.textContent())?.trim() ?? '';

    // "Hoje / Agora" resets back to the default window (original first tick).
    await page.locator('button[title="Hoje / Agora"]').click();
    await expect(firstTick).toHaveText(original);
    expect(later).not.toBe(original);
});

test('guia: regra com "pular reprises" e "guardar as últimas N" é criada e continua depois de recarregar', async () => {
    const page = await openGuide();
    const aberto = async () => {
        await page.locator('button[title="Regras de gravação automática"]').click();
        await expect(page.getByText('🔁 Gravar tudo que casar com a regra')).toBeVisible();
    };

    await aberto();
    await page.getByPlaceholder('Regex do título (ex.: ^Jornal)').fill('^Novela');
    await page.getByLabel('Pular reprises').check();
    await page.getByPlaceholder('todas').first().fill('3');
    await page.getByRole('button', { name: '＋' }).click();

    const regra = page.locator('span', { hasText: '/^Novela/i' });
    await expect(regra).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Pular reprises' }).last()).toBeChecked();
    await expect(page.getByRole('spinbutton', { name: 'Guardar só as últimas' }).last()).toHaveValue('3');
    await page.screenshot({
        path: 'C:/Users/rakjs/AppData/Local/Temp/claude/a828ffb9176e28bc/2219621f-8b36-4b12-ab9f-6d01367ad2af/scratchpad/fotos/regras.png'
    });

    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.locator('button.nav-item[title="Guia de TV"]').click();
    await expect(page.getByText('Novela das Nove').first()).toBeVisible({ timeout: 20000 });
    await aberto();
    await expect(page.locator('span', { hasText: '/^Novela/i' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Pular reprises' }).last()).toBeChecked();
    await expect(page.getByRole('spinbutton', { name: 'Guardar só as últimas' }).last()).toHaveValue('3');
});
