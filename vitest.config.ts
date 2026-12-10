import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = __filename.substring(0, __filename.lastIndexOf('/'));

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./tests/helpers/setup.ts'],
    env: { USE_TEST_DATABASE: 'true', DB_TEST_PATH: resolve(mkdtempSync(join(tmpdir(), 'meta-ads-test-')), 'test.sqlite'), OPERATION_MODE: 'MOCK', META_ACCOUNT_TIMEZONE: 'UTC', META_ACCESS_TOKEN: 'test-token', META_AD_ACCOUNT_ID: 'act_123456789', META_APP_ID: 'test-id', META_APP_SECRET: 'test-secret' },
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['node_modules/', 'dist/', 'tests/', 'scripts/', '*.config.*'],
    },
    testTimeout: 30000,
    hookTimeout: 10000,
    pool: 'forks',
    poolOptions: {
      forks: {
        singleFork: true,
      },
    },
    sequence: {
      hooks: 'list',
    },
    env: {
      USE_TEST_DATABASE: 'true',
      DB_TEST_PATH: './data/automator.test.db',
    },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
});