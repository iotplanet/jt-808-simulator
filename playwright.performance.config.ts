import {defineConfig} from "@playwright/test";
export default defineConfig({
  testDir:"tests/performance",outputDir:".local/playwright-performance",timeout:100_000,workers:1,
  use:{baseURL:"http://127.0.0.1:1423",viewport:{width:1440,height:960},launchOptions:{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}},
  webServer:{command:"pnpm --filter @jt808/web exec vite preview --host 127.0.0.1 --port 1423 --strictPort",url:"http://127.0.0.1:1423",reuseExistingServer:false},reporter:"list",
});
