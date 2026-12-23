import { test, expect } from '@playwright/test';
import { launchApp, seedProfiles, startMockServer, type LaunchedApp } from './helpers';

/**
 * O horário infantil começa com o app já aberto num perfil adulto. O PiP e o
 * multi-view destacado sobem o app inteiro de novo: aplicavam o horário ali
 * dentro, trocavam o perfil da janela principal e se fechavam sozinhos.
 */

const GREETING = /Bom dia|Boa tarde|Boa noite/;

let server: Awaited<ReturnType<typeof startMockServer>>;
let launched: LaunchedApp | null = null;

test.beforeAll(async () => { server = await startMockServer(); });
test.afterAll(async () => { await server.close(); });
test.afterEach(async () => { await launched?.close(); launched = null; });

for (const [nome, canal, dados] of [
    ['multi-view destacado', 'multiview:open', {}],
    ['PiP', 'pip:open', { src: '', title: 'Teste' }],
] as const) {
    test(`${nome} aberto dentro do horário infantil continua aberto e não troca o perfil`, async () => {
        launched = await launchApp({ serverUrl: server.url });
        const { page, app } = launched;
        await seedProfiles(page, { active: 'adult' });
        await expect(page.getByText(GREETING)).toBeVisible();

        // Só DEPOIS do boot: é o horário que começa com o app em uso.
        await page.evaluate(() => {
            const h = new Date().getHours();
            localStorage.setItem('neostream_auto_kids_hours', `${h}-${(h + 2) % 24}`);
        });

        const abriu = app.waitForEvent('window');
        await page.evaluate(([c, d]) => window.ipcRenderer.invoke(c, d), [canal, dados] as const);
        const filha = await abriu;
        await filha.waitForLoadState('domcontentloaded');
        // O boot da filha roda logo depois de carregar; o defeito a fechava aqui.
        await page.waitForTimeout(3000);

        expect(filha.isClosed()).toBe(false);
        const ativo = await page.evaluate(() =>
            (JSON.parse(localStorage.getItem('neostream_profiles') ?? '{}') as { activeProfileId?: string }).activeProfileId);
        expect(ativo).toBe('e2e-adult');
    });
}
