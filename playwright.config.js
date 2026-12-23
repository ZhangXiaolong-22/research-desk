import { defineConfig } from '@playwright/test'
import fs from 'node:fs'
const channel =
  process.env.PW_CHANNEL ||
  (fs.existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
    ? 'chrome'
    : fs.existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
      ? 'msedge'
      : undefined)
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.js',
  fullyParallel: true,
  workers: 3,
  timeout: 45000,
  expect: { timeout: 7000 },
  reporter: 'list',
  use: {
    actionTimeout: 8500,
    channel,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
