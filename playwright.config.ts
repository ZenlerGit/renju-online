import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 冒烟测试：自己起一套临时服务端（临时数据库）+ 前端，绝不连真实数据库或线上服务器。
// 端口可用环境变量覆盖，默认选不常见的一组，避免和开发服务器冲突。
const SERVER_PORT = Number(process.env.E2E_SERVER_PORT ?? 18787);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 15173);
const dataDir = process.env.E2E_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'renju-e2e-'));
const env = { ...process.env, PORT: String(SERVER_PORT), HOST: '127.0.0.1', DB_FILE: join(dataDir, 'e2e.db'), BACKEND: `http://127.0.0.1:${SERVER_PORT}` };

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run start --workspace @renju/server',
      url: `http://127.0.0.1:${SERVER_PORT}/api/rooms/open`,
      env,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npm run dev --workspace @renju/web -- --port ${WEB_PORT} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${WEB_PORT}/`,
      env,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
