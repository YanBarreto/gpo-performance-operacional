import { defineConfig } from '@playwright/test';
/* testes funcionais no Edge instalado, contra o simulador local do Supabase (nada toca o servidor real) */
export default defineConfig({
  testDir: 'tests/e2e', timeout: 90_000, workers: 1, reporter: 'list',
  use: { baseURL: 'http://localhost:54329', channel: 'msedge', viewport: { width: 1660, height: 900 }, serviceWorkers: 'block' },
  webServer: { command: 'node ../tests/mock-supabase.mjs 54329', url: 'http://localhost:54329/campo/', reuseExistingServer: false, timeout: 60_000 },
});
