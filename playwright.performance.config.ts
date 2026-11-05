import {defineConfig} from '@playwright/test';
import projects from './playwright.projects.config';

export default defineConfig({
    ...projects,
    outputDir: '.local/playwright-performance',
    grep: /real mixed three-edition|project editors retain|terminal selection fences|ten thousand historical/
});
