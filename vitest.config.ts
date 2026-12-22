import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    // src/ tests + pure electron modules (no 'electron' import allowed there).
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'electron/**/*.{test,spec}.ts'],
    // `.claude` guarda worktrees (copias inteiras do repo): nao rodar os testes delas aqui.
    exclude: ['node_modules', 'dist', 'dist-electron', 'release', '.claude/**'],
    // Fuso fixo, e de proposito NAO-UTC: o app carimba o dia no fuso do
    // aparelho (utils/diaLocal.ts). Com o fuso da maquina, um teste de data
    // passa aqui (UTC-4) e falha no CI (UTC) — ou, pior, passa nos dois e
    // deixa passar um bug que so aparece pra quem mora fora de Greenwich.
    env: { TZ: 'America/Sao_Paulo' },
    // Cobertura (N123): SO relatorio, nunca reprova (sem piso). Fica
    // desligada por padrao (o `npm test` local nao paga o custo do v8); o CI
    // liga no Linux com COVERAGE=1 dentro do MESMO `vitest run` (nao e uma
    // segunda rodada da suite). O provider @vitest/coverage-v8 tem que ter a
    // MESMA versao do vitest (peer dependency exata).
    coverage: {
      enabled: process.env.COVERAGE === '1',
      provider: 'v8',
      include: ['electron/**/*.ts', 'src/services/**/*.{ts,tsx}', 'src/utils/**/*.{ts,tsx}'],
      exclude: ['**/*.test.{ts,tsx}', '**/*.d.ts', 'electron/testHelpers/**', 'src/test/**'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
    },
    // electron is a runtime, not something we want to import in unit tests
    // (any module that imports 'electron' should be unit-tested via mocks).
  },
})
