import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const chromeCandidates = [
  process.env.PLAYWRIGHT_CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
].filter(Boolean);

const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
const port = Number(process.env.E2E_PORT || 4199);

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.mjs$/,
  timeout: 45_000,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      // Keeps the sandboxed preview in the page's process, where tests can answer its requests.
      args: ['--disable-features=IsolateSandboxedIframes'],
    },
  },
  webServer: {
    command: 'node e2e/mock-server.cjs',
    url: `http://127.0.0.1:${port}/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 20_000,
  },
});
