import {defineConfig} from '@playwright/test';

const origin = 'http://127.0.0.1:1426';
const browserExecutable = process.env.JT808_CHROME;
export default defineConfig({
    testDir: 'tests/projects',
    outputDir: '.local/playwright-projects',
    timeout: 45000,
    workers: 1,
    use: {baseURL: origin, locale:'zh-CN', viewport: {width: 1440, height: 1000}, ...(browserExecutable ? {launchOptions: {executablePath: browserExecutable}} : {})},
    webServer: [{command: 'node scripts/project-e2e-server.mjs', url: origin, reuseExistingServer: false}],
    reporter: 'list'
});
