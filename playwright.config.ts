import { defineConfig, devices } from '@playwright/test';

// Local runs must never adopt a foreign preview server: another project owns
// 4173 on this machine, and reusing it silently tests the wrong build. CI keeps
// the historical 4173 default; local runs use a less contended port.
// PS_E2E_PORT overrides the port in either environment.
const port = Number(process.env.PS_E2E_PORT || (process.env.CI ? 4173 : 4391));
const origin = `http://127.0.0.1:${port}`;
const basePath = '/primordial-swamp/';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: `${origin}${basePath}`,
    viewport: { width: 1280, height: 720 },
    trace: 'retain-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command:
      `npm run build -- --base=${basePath} && npx vite preview --base=${basePath} --port ${port} --strictPort --host 127.0.0.1`,
    url: `${origin}${basePath}`,
    // Never adopt a server we did not start, locally or in CI. A foreign vite
    // preview serving a different build makes the whole suite pass vacuously.
    reuseExistingServer: false,
    timeout: 180_000
  }
});
