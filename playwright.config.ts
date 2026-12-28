import { defineConfig, devices } from '@playwright/test';

// Local runs must never adopt a foreign preview server: another project owns
// 4173 on this machine, and reusing it silently tests the wrong build. CI keeps
// the historical 4173 default; local runs use a less contended port.
// PS_E2E_PORT overrides the port in either environment.
const port = Number(process.env.PS_E2E_PORT || (process.env.CI ? 4173 : 4391));
const origin = `http://127.0.0.1:${port}`;
const basePath = '/primordial-swamp/';

// Phone-only specs and capture cases carry [phone] in their titles. This keeps
// the desktop project's existing suite byte-for-byte in scope while the phone
// project owns the portrait/landscape cases. Both projects still run from one
// `npm run test:e2e` (and one `npx playwright test e2e/look-captures.spec.ts`,
// which produces all 27 named captures).
const PHONE_ONLY = /\[phone\]/;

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
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      // Existing desktop specs stay at 1280x720 only; the phone layout spec
      // and [phone]-tagged captures belong to the phone project.
      testIgnore: ['**/phone-layout.spec.ts'],
      grepInvert: PHONE_ONLY
    },
    {
      name: 'phone',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true
      },
      testMatch: [
        '**/phone-layout.spec.ts',
        '**/look-captures.spec.ts',
        '**/one-way-map.spec.ts',
        '**/portrait-panel.spec.ts',
        '**/portrait-encounter.spec.ts',
        '**/portrait-selection-help.spec.ts',
        '**/portrait-map.spec.ts',
        '**/portrait-end.spec.ts',
        '**/bar-capture.spec.ts',
        '**/identity-chapter.spec.ts'
      ],
      grep: PHONE_ONLY
    }
  ],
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
