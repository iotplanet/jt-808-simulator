import {defineConfig} from "@playwright/test";
const host=process.env.JT808_LIVE_HOST??"127.0.0.1";
const origin=`http://${host}:1422`;
export default defineConfig({testDir:"tests/live",outputDir:".local/playwright-live",timeout:45_000,workers:1,use:{baseURL:origin,viewport:{width:1440,height:1080},launchOptions:{executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}},webServer:[{command:"target/debug/examples/mock_platform tcp 127.0.0.1:7612 180s",port:7612,reuseExistingServer:false},{command:`target/debug/jt808-web --bind ${host} --port 1422 --public-origin ${origin} --data-dir .local/live-${process.pid} --static-dir apps/web/dist`,url:origin,env:{JT808_WEB_PASSWORD:"local-browser-fixture"},reuseExistingServer:false}],reporter:"list"});
