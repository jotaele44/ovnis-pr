import { defineConfig, devices } from '@playwright/test'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const frontend = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(frontend, '..')
export default defineConfig({
  testDir: './tests', testMatch: 'seeded-parity.spec.mjs',
  fullyParallel: false, workers: 1, retries: 0,
  outputDir: 'test-results/seeded-parity',
  reporter: [['line'], ['json', { outputFile: 'test-results/seeded-parity/results.json' }]],
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5173',
    launchOptions: { ...(process.env.PARITY_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PARITY_CHROMIUM_EXECUTABLE } : {}),
      args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] } },
  webServer: [
    { command: 'python3 dashboard/tests/fixtures/seeded_backend.py', cwd: root,
      env: { ...process.env, PYTHONPATH: root }, url: 'http://127.0.0.1:8000/health', reuseExistingServer: false, timeout: 30000 },
    { command: 'npm run dev -- --host 127.0.0.1 --port 5173 --strictPort', cwd: frontend,
      env: { ...process.env, VITE_API_BASE:'http://127.0.0.1:8000' }, url:'http://127.0.0.1:5173',reuseExistingServer:false,timeout:30000 },
  ],
})
