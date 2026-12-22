import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Screenshots of the schedule views (ui-check/views.spec.ts), kept out of `test:e2e`. Same web
// server and test database (arv_test, reset by the run) as the e2e suite.
export default defineConfig({
  ...base,
  testDir: './ui-check',
  outputDir: './ui-check-results/.playwright',
  reporter: 'list',
  retries: 0,
});
