// Real browser close/reopen checkpoint. Credentials arrive only on stdin.
import {chromium} from '@playwright/test';
let raw='';for await(const chunk of process.stdin)raw+=chunk;
const input=JSON.parse(raw);
const chrome=process.env.JT808_CHROME;
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{})});
try {
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 let page=await context.newPage();await page.goto(input.origin);
 await page.getByLabel('用户名',{exact:true}).fill(input.username);
 await page.getByLabel('密码',{exact:true}).fill(input.password);
 await page.getByRole('button',{name:'登录工作台',exact:true}).click();
 await page.getByRole('treeitem',{name:input.projectName}).click();
 await page.getByRole('button',{name:'终端监控',exact:true}).last().click();
 await page.locator('.terminal-state-table tbody tr').first().waitFor();
 async function monitor(){const r=await context.request.post(`${input.origin}/api/v1/rpc`,{headers:{Origin:input.origin},data:{operation:'runMonitor',input:{runId:input.runId}}});if(!r.ok())throw Error(`monitor HTTP ${r.status()}`);return r.json();}
 const before=await monitor();const closedAt=new Date().toISOString();await page.close();
 await new Promise(resolve=>setTimeout(resolve,5000));
 const after=await monitor();if(after.snapshot.metrics.total.traffic.successfulOperations<=before.snapshot.metrics.total.traffic.successfulOperations)throw Error('No successful operations while the browser page was closed');
 page=await context.newPage();await page.goto(input.origin);
 await page.getByRole('treeitem',{name:input.projectName}).click();
 await page.getByRole('button',{name:'终端监控',exact:true}).last().click();
 await page.locator('.terminal-state-table tbody tr').first().waitFor();
 await page.screenshot({path:input.screenshot});
 console.log(JSON.stringify({status:'passed',closedAt,reopenedAt:new Date().toISOString(),runId:input.runId,before:before.snapshot.metrics.total.traffic.successfulOperations,after:after.snapshot.metrics.total.traffic.successfulOperations,terminalRows:await page.locator('.terminal-state-table tbody tr').count()}));
 await context.close();
} finally {await browser.close();}
