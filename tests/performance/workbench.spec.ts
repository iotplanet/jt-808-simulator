import {test,expect,type Page} from "@playwright/test";
import {mkdir,mkdtemp,writeFile} from "node:fs/promises";
import {spawn,execFileSync,type ChildProcess} from "node:child_process";
import {createInterface} from "node:readline";
import {tmpdir,platform,arch,cpus} from "node:os";
import {join} from "node:path";

const capability={formatVersion:1,executionLocation:"web-server",reference:{id:"xtream-codec",compiled:false,configured:false,enabled:false,executionLocation:"web-server",sampling:{}},messages:[]};
async function navigate(page:Page,name:string) {
  return page.evaluate(async name=>{
    const button=document.querySelector<HTMLButtonElement>(`nav[aria-label="工作区"] button[aria-label="${name}"]`)!;
    const started=performance.now();button.click();
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    return performance.now()-started;
  },name);
}

test("production UI bounds ten thousand history rows, defers raw data and retains drafts",async({page})=>{
  const terminalIds=Array.from({length:100},(_,i)=>`1380000${String(i).padStart(4,"0")}`);
  const steps=Array.from({length:100},(_,i)=>({stepId:`step-${i}`,stepPath:`steps[${i}]`,outcome:"passed",requestId:`session0:${i}`,actual:{result:0,evidence:"x".repeat(400)}}));
  const progress={scenarioName:"large-history",completedSteps:100,failedSteps:0,retainedSteps:100,droppedSteps:0,finished:true,outcome:"passed"};
  const task={id:"large-history",requestId:"fixture",kind:"batch",state:"passed",createdAt:"2026-11-01T12:00:00Z",updatedAt:"2026-11-01T12:01:00Z",target:"tcp://127.0.0.1:7611",terminalCount:100,historyGap:false,snapshot:{scenarios:Object.fromEntries(terminalIds.map(id=>[id,progress]))}};
  const snapshot={formatVersion:1,cursor:"fixture:0",tasks:[task],events:[],eventRetention:2000,droppedEvents:0,updatedAt:task.updatedAt};
  let detailCalls=0;let pageCalls=0;
  await page.route("**/api/v1/session",route=>route.fulfill({json:{authenticated:true}}));
  await page.addInitScript(()=>{window.EventSource=class {close(){}} as unknown as typeof EventSource;});
  await page.route("**/api/v1/rpc",async route=>{
    const {operation,input}=route.request().postDataJSON();let value:unknown=snapshot;
    if(operation==="capabilities")value=capability;
    if(operation==="scenarioPage"){pageCalls++;value={progress,steps:steps.slice(input.offset,input.offset+input.limit),total:100,offset:input.offset,dropped:0};}
    if(operation==="task"){detailCalls++;value={...task,snapshot:{scenarios:Object.fromEntries(terminalIds.map(id=>[id,{...progress,steps}]))}};}
    await route.fulfill({json:value});
  });
  const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
  await page.goto("/");await page.getByRole("button",{name:"选择任务 large-history",exact:true}).click();
  const firstSwitch=await navigate(page,"自动化场景");
  await expect(page.locator(".scenario-steps tbody tr")).toHaveCount(50);
  await expect(page.getByRole("cell",{name:"step-50",exact:false}).first()).toBeVisible();
  expect(detailCalls).toBe(0);
  await page.getByLabel("查看场景终端").selectOption(terminalIds[42]);
  await page.getByRole("button",{name:"上一页",exact:true}).filter({visible:true}).click();
  await expect(page.locator(".scenario-steps tbody tr").first()).toContainText("step-0");
  await page.getByLabel("场景 JSON").fill('{"formatVersion":1,"name":"unsaved draft","steps":[]}');
  const delays:number[]=[];
  for(let i=0;i<6;i++){delays.push(await navigate(page,"终端连接"));delays.push(await navigate(page,"自动化场景"));}
  await expect(page.getByLabel("场景 JSON")).toHaveValue(/unsaved draft/);
  const dom=await page.locator("*").count();expect(dom).toBeLessThan(2500);
  const sorted=[...delays].sort((a,b)=>a-b);const p95=sorted[Math.ceil(sorted.length*.95)-1];
  expect(firstSwitch).toBeLessThan(400);expect(p95).toBeLessThan(250);
  const calls=pageCalls;await navigate(page,"终端连接");await page.waitForTimeout(1100);expect(pageCalls).toBe(calls);
  await navigate(page,"自动化场景");
  await page.screenshot({path:"artifacts/ui/ide-large-history-dark.png"});
  await page.getByText("查看完整任务快照",{exact:true}).click();await expect.poll(()=>detailCalls).toBe(1);
  await expect(page.locator(".scenario-results .json-truncated")).toBeVisible();
  await page.getByText("查看完整任务快照",{exact:true}).click();
  await page.getByRole("button",{name:"主题设置"}).click();await page.getByRole("menuitem",{name:"明亮浅色"}).click();
  await page.screenshot({path:"artifacts/ui/ide-large-history-light.png"});
  expect(await page.evaluate(()=>({height:document.documentElement.scrollHeight,viewport:innerHeight}))).toEqual({height:960,viewport:960});
  expect(errors).toEqual([]);
  await mkdir("artifacts/performance",{recursive:true});
  await writeFile("artifacts/performance/production-history.json",JSON.stringify({build:"vite production",environment:{platform:platform(),arch:arch(),cpu:cpus()[0].model},terminals:100,retainedSteps:10000,renderedSteps:50,dom,firstSwitchMs:firstSwitch,switchesMs:delays,p95SwitchMs:p95,overviewBytes:Buffer.byteLength(JSON.stringify(snapshot)),detailCalls,errors},null,2));
});

test("production terminal monitor bounds packet rows and coalesces rapid detail updates",async({page})=>{
  const terminals=Array.from({length:100},(_,i)=>({id:`terminal-${i}`,phoneNumber:`1380000${String(i).padStart(4,"0")}`,version:"2013",state:"online",pendingRequests:0,reconnectAttempts:0,error:null}));
  const task={id:"monitor",requestId:"fixture",kind:"batch",state:"running",createdAt:"2026-11-03T12:00:00Z",updatedAt:"2026-11-03T12:00:00Z",target:"tcp://localhost:7611",terminalCount:100,historyGap:false,snapshot:{terminals}};
  const entry=(id:number)=>({id:`packet-${id}`,taskId:task.id,terminalId:terminals[0].id,messageId:0x8001,source:"terminal",direction:"receive",status:"received",timestamp:task.updatedAt,requestId:null,detail:null});
  const snapshot={formatVersion:1,cursor:"fixture:0",tasks:[task],events:Array.from({length:2000},(_,i)=>entry(i)),eventRetention:2000,droppedEvents:0,updatedAt:task.updatedAt};
  let active=0;let maxActive=0;const requested:string[]=[];let fullTaskCalls=0;
  await page.route("**/api/v1/session",route=>route.fulfill({json:{authenticated:true}}));
  await page.addInitScript(()=>{window.EventSource=class {constructor(){(window as any).__monitorEvents=this;}close(){}} as unknown as typeof EventSource;});
  await page.route("**/api/v1/rpc",async route=>{
    const {operation,input}=route.request().postDataJSON();let value:unknown=snapshot;
    if(operation==="capabilities")value=capability;
    if(operation==="task"||operation==="snapshot")fullTaskCalls++;
    if(operation==="event") {
      requested.push(input.eventId);active++;maxActive=Math.max(maxActive,active);
      await new Promise(resolve=>setTimeout(resolve,180));
      value={...entry(Number(input.eventId.slice(7))),detail:{message:{header:{serialNumber:1},frames:[{wire:"7E80017E"}]},body:{status:"structured",decoded:{body:{type:"platformAck",data:{eventId:input.eventId}}}}}};
      active--;
    }
    await route.fulfill({json:value});
  });
  await page.goto("/");await page.getByRole("tab",{name:/终端监控/}).click();await expect.poll(()=>requested.length).toBe(1);
  await page.evaluate(async({snapshot,entries})=>{
    for(let i=0;i<entries.length;i++) {
      (window as any).__monitorEvents.onmessage({data:JSON.stringify({type:"update",cursor:`fixture:${i+1}`,eventsDelta:true,snapshot:{...snapshot,cursor:`fixture:${i+1}`,events:[entries[i]]}})});
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    }
  },{snapshot,entries:Array.from({length:8},(_,i)=>entry(2000+i))});
  await expect(page.getByLabel("报文解析内容")).toContainText("packet-2007");
  expect(maxActive).toBe(1);expect(requested.length).toBeLessThanOrEqual(3);expect(fullTaskCalls).toBe(0);
  await expect(page.locator(".terminal-state-table tbody tr")).toHaveCount(20);await expect(page.locator(".terminal-packet-list tbody tr")).toHaveCount(30);
  const dom=await page.locator("*").count();expect(dom).toBeLessThan(2500);
  const switches=[];for(let i=0;i<6;i++){switches.push(await navigate(page,"报文工作台"));switches.push(await navigate(page,"终端连接"));}
  const p95=[...switches].sort((a,b)=>a-b)[Math.ceil(switches.length*.95)-1];expect(p95).toBeLessThan(250);
  await mkdir("artifacts/performance",{recursive:true});await writeFile("artifacts/performance/terminal-monitor.json",JSON.stringify({build:"vite production",terminals:100,retainedEvents:2000,renderedTerminalRows:20,renderedPacketRows:30,dom,detailRequests:requested,maxActive,fullTaskCalls,switchesMs:switches,p95SwitchMs:p95},null,2));
});

async function stop(child:ChildProcess) {
  if(child.exitCode!==null||child.signalCode!==null)return;
  await new Promise<void>(resolve=>{child.once("exit",()=>resolve());child.kill("SIGTERM");});
}
function processUsage(pid:number) {
  const [cpu,rss,time]=execFileSync("ps",["-p",String(pid),"-o","%cpu=,rss=,time="],{encoding:"utf8"}).trim().split(/\s+/);
  const parts=time.split(":").map(Number);const seconds=parts.reduce((value,part)=>value*60+part,0);
  return {cpu:Number(cpu),rssKiB:Number(rss),cpuSeconds:seconds};
}
test("hundred terminals run for sixty seconds with bounded live payloads and responsive navigation",async({page})=>{
  const data=await mkdtemp(join(tmpdir(),"jt808-ide-performance-"));
  const peer=spawn("target/debug/examples/mock_platform",["tcp","127.0.0.1:0","90s"],{stdio:["ignore","pipe","inherit"]});
  const lines=createInterface({input:peer.stdout!});let server:ChildProcess|undefined;
  try {
    const port=await new Promise<number>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("peer startup timeout")),5000);lines.once("line",line=>{clearTimeout(timer);resolve(Number(JSON.parse(line).listening.split(":").at(-1)));});peer.once("error",reject);});
    const origin="http://127.0.0.1:1424";
    server=spawn("target/debug/jt808-simulator-web",["--bind","127.0.0.1","--port","1424","--public-origin",origin,"--data-dir",data,"--static-dir","apps/web/dist"],{env:{...process.env,JT808_WEB_PASSWORD:"isolated-performance-fixture"},stdio:["ignore","ignore","inherit"]});
    await expect.poll(async()=>{try{return (await page.request.get(origin)).status();}catch{return 0;}}).toBe(200);
    await page.goto(origin);await page.getByLabel("共享访问密码").fill("isolated-performance-fixture");await page.getByRole("button",{name:"登录工作台"}).click();
    await expect(page.getByText("执行端已连接",{exact:true})).toBeVisible();
    await page.getByLabel("端口",{exact:true}).fill(String(port));await page.getByLabel("运行时长",{exact:true}).fill("60s");
    const initial=processUsage(server.pid!);const started=Date.now();
    await page.getByRole("button",{name:"启动模拟",exact:true}).click();
    await expect.poll(async()=>page.evaluate(()=>document.querySelector(".metric-value")?.textContent)).toBe("100");
    const samples:unknown[]=[];const switches:number[]=[];const payloads:number[]=[];let id="";let final:any;
    for(let index=0;index<13;index++) {
      const state=await page.evaluate(async()=>{const response=await fetch("/api/v1/rpc",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operation:"overview",input:{}})});return response.json();});
      const task=state.tasks[0];id=task.id;final=task;
      for(const scene of Object.values(task.snapshot.scenarios) as any[]){expect(scene.steps).toBeUndefined();expect(scene.requests).toBeUndefined();}
      payloads.push(Buffer.byteLength(JSON.stringify(state)));
      samples.push({seconds:(Date.now()-started)/1000,...processUsage(server.pid!),state:task.state});
      switches.push(await navigate(page,"自动化场景"));
      await expect(page.locator(".scenario-steps tbody tr").count()).resolves.toBeLessThanOrEqual(50);
      switches.push(await navigate(page,"终端连接"));
      if(index<12)await page.waitForTimeout(5000);
    }
    await expect.poll(async()=>{const response=await page.request.post(`${origin}/api/v1/rpc`,{headers:{origin},data:{operation:"task",input:{taskId:id}}});expect(response.ok()).toBeTruthy();final=await response.json();return final.state;}).toBe("passed");
    const full=await page.request.get(`${origin}/api/v1/snapshot`);const fullBytes=(await full.body()).length;
    const report=(await page.request.post(`${origin}/api/v1/rpc`,{headers:{origin},data:{operation:"report",input:{taskId:id}}}));const reportValue=await report.json();
    expect(reportValue.terminals).toHaveLength(100);expect(reportValue.metrics.failedOperations).toBe(0);expect(reportValue.metrics.successfulOperations).toBeGreaterThan(6000);
    const end=processUsage(server.pid!);const elapsed=(Date.now()-started)/1000;
    const sorted=[...switches].sort((a,b)=>a-b);const p95=sorted[Math.ceil(sorted.length*.95)-1];expect(p95).toBeLessThan(300);
    const cpuPercent=(end.cpuSeconds-initial.cpuSeconds)/elapsed*100;
    await mkdir("artifacts/performance",{recursive:true});
    await writeFile("artifacts/performance/hundred-terminal.json",JSON.stringify({environment:{platform:platform(),arch:arch(),cpu:cpus()[0].model,rustBuild:"debug",frontend:"production Chrome",dataDirectory:data},load:{terminals:100,versions:[30,30,40],transport:"tcp",duration:"60s",scenario:"builtin:register-location"},cpuPercentOfOneCore:cpuPercent,elapsedSeconds:elapsed,rssMiB:end.rssKiB/1024,initialRssMiB:initial.rssKiB/1024,samples,overviewBytes:payloads,fullSnapshotBytes:fullBytes,switchesMs:switches,p95SwitchMs:p95,metrics:reportValue.metrics},null,2));
    await writeFile("artifacts/performance/hundred-terminal-report.json",JSON.stringify(reportValue,null,2));
  } finally {lines.close();if(server)await stop(server);await stop(peer);}
});
