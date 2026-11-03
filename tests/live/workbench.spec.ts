import {test,expect,type Page} from "@playwright/test";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
async function login(page:Page){await page.goto("/");await page.getByLabel("共享访问密码").fill("local-browser-fixture");await page.getByRole("button",{name:"登录工作台"}).click();await expect(page.getByText("执行端已连接",{exact:true})).toBeVisible();}
async function snapshot(page:Page){return page.evaluate(async()=>{const response=await fetch("/api/v1/snapshot");return response.json();});}
test("one imported profile edits inherited targets and runs fifty TCP plus fifty UDP terminals",async({page})=>{
  const peer=spawn("target/debug/examples/mock_platform",["udp","127.0.0.1:0","40s"],{stdio:["ignore","pipe","inherit"]});
  const lines=createInterface({input:peer.stdout!});
  let createdTask:string|undefined;
  try {
    const first=await new Promise<string>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error("UDP peer startup timeout")),5000);
      lines.once("line",line=>{clearTimeout(timer);resolve(line);});
      peer.once("error",error=>{clearTimeout(timer);reject(error);});
      peer.once("exit",()=>{clearTimeout(timer);reject(new Error("UDP peer exited before startup"));});
    });
    const udpPort=JSON.parse(first).listening.split(":").at(-1);
    await login(page);
    const profile=JSON.parse(await readFile("examples/load/mixed-tcp-udp.json","utf8"));
    profile.server.port=7612;profile.duration="20s";
    for(const group of profile.groups)if(group.server)group.server.port=Number(udpPort);
    const chooser=page.waitForEvent("filechooser");await page.getByRole("button",{name:"导入配置",exact:true}).click();await (await chooser).setFiles({name:"mixed.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(profile))});
    await page.getByRole("button",{name:"分组 1 连接与场景设置",exact:true}).click();
    await expect(page.getByLabel("分组 1 传输协议")).toHaveValue("");
    await expect(page.getByLabel("分组 3 传输协议")).toHaveValue("udp");
    await page.getByLabel("分组 1 服务器地址").fill("localhost");
    await page.getByLabel("分组 1 服务器地址").fill("");
    await page.getByLabel("分组 1 传输协议").selectOption("udp");
    await page.locator(".terminal-group").filter({has:page.getByLabel("分组 1 传输协议")}).getByRole("button",{name:"恢复继承",exact:true}).click();
    await expect(page.getByLabel("分组 1 传输协议")).toHaveValue("");
    await page.getByLabel("分组 3 端口").fill("12345");
    await page.getByLabel("分组 3 端口").fill(udpPort);
    const downloadPromise=page.waitForEvent("download");await page.getByRole("button",{name:"导出配置",exact:true}).click();
    const exported=JSON.parse(await readFile((await (await downloadPromise).path())!,"utf8"));expect(exported).toEqual(profile);
    await page.screenshot({path:"artifacts/ui/redesign-mixed-config.png",fullPage:true});
    await page.getByRole("button",{name:"检查运行计划",exact:true}).click();
    await expect(page.getByRole("heading",{name:"预检与分配计划"})).toBeVisible();
    await expect(page.getByRole("cell",{name:`UDP 127.0.0.1:${udpPort}`,exact:true})).toHaveCount(2);
    await page.screenshot({path:"artifacts/ui/app-plan-mixed.png"});
    await page.getByRole("button",{name:"启动模拟",exact:true}).click();
    await expect(page.getByRole("tab",{name:/终端监控/})).toHaveAttribute("aria-selected","true");
    const target=`udp://127.0.0.1:${udpPort}`;
    await expect.poll(async()=>(await snapshot(page)).tasks.find((task:any)=>task.target.includes(target))?.snapshot.terminals?.filter((terminal:any)=>terminal.state==="online").length??0).toBe(100);
    const task=(await snapshot(page)).tasks.find((item:any)=>item.target.includes(target));
    createdTask=task.id;
    expect(task.target).toContain("tcp://127.0.0.1:7612");expect(task.terminalCount).toBe(100);
    const traffic=page.getByRole("region",{name:"所选终端实时收发",exact:true});
    for(const group of [profile.groups[0],profile.groups[2]]) {
      await page.getByLabel("筛选实际终端").fill(group.range.start);
      await page.getByRole("button",{name:`查看终端 ${group.range.start}`,exact:true}).click();
      await expect(traffic.getByRole("heading",{name:group.range.start,exact:true})).toBeVisible();
      await expect(traffic.getByRole("cell",{name:"已发送",exact:true}).first()).toBeVisible();
      await expect(traffic.getByRole("cell",{name:"已接收",exact:true}).first()).toBeVisible();
      await expect(traffic.getByRole("row").filter({hasText:"0x0200"}).first()).toBeVisible();
      await page.getByRole("button",{name:"暂停显示",exact:true}).click();
      await traffic.getByRole("row").filter({hasText:"0x0200"}).first().getByRole("button").click();
      await expect(page.getByLabel("报文原始 Hex")).toContainText(/^7E/i);
      await expect(page.getByLabel("报文解析内容")).toContainText('"type": "position"');
      await traffic.getByRole("row").filter({hasText:"0x8001"}).first().getByRole("button").click();
      await expect(page.getByLabel("报文原始 Hex")).toContainText(/^7E/i);
      await expect(page.getByLabel("报文解析内容")).toContainText('"type": "platformAck"');
      await page.getByText("查看消息头",{exact:true}).click();
      await expect(page.getByRole("region",{name:"当前报文详情"}).locator(".raw-details .json-view")).toContainText(group.range.start.padStart(group.version==="2019"?20:12,"0"));
      await page.getByText("查看消息头",{exact:true}).click();
    }
    await page.getByRole("button",{name:"跟随最新",exact:true}).click();
    await page.getByLabel("筛选实际终端").fill("");
    await mkdir("artifacts/ui",{recursive:true});await page.screenshot({path:"artifacts/ui/live-mixed-transport.png",fullPage:true});
    await page.getByLabel("当前任务操作",{exact:true}).getByRole("button",{name:"停止",exact:true}).click();
    await expect.poll(async()=>(await snapshot(page)).tasks.find((item:any)=>item.id===task.id).state).toBe("cancelled");
    const reportDownload=page.waitForEvent("download");await page.getByRole("button",{name:`下载报告 ${task.id}`,exact:true}).click();
    const report=JSON.parse(await readFile((await (await reportDownload).path())!,"utf8"));
    for(const transport of ["tcp","udp"]){expect(report.statistics.byTransport[transport].lifecycle.online).toBe(50);expect(report.statistics.byTransport[transport].total.traffic.failedOperations).toBe(0);}
    await mkdir("artifacts/reports",{recursive:true});await writeFile("artifacts/reports/web-mixed-transport.json",JSON.stringify(report,null,2));
  } finally {try{if(createdTask)await page.request.post("/api/v1/rpc",{timeout:3000,headers:{origin:new URL(page.url()).origin},data:{operation:"stop",input:{taskId:createdTask}}});}finally{lines.close();if(peer.exitCode===null){const exited=new Promise<void>(resolve=>peer.once("exit",()=>resolve()));peer.kill("SIGTERM");await exited;}}}
});
test("portable CLI profile imports and exports without losing phone strings or hidden limits",async({page})=>{
  await login(page);const profile=JSON.parse(await readFile("examples/load/mixed-register-location.json","utf8"));profile.groups[2].range={start:"99999999999999999990",end:"99999999999999999999"};profile.groups[2].count=10;
  const chooser=page.waitForEvent("filechooser");await page.getByRole("button",{name:"导入配置",exact:true}).click();await (await chooser).setFiles({name:"portable.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(profile))});
  await expect(page.getByLabel("分组 3 起始号码",{exact:true})).toHaveValue("99999999999999999990");const downloadPromise=page.waitForEvent("download");await page.getByRole("button",{name:"导出配置",exact:true}).click();const download=await downloadPromise;const exported=JSON.parse(await readFile((await download.path())!,"utf8"));expect(exported).toEqual(profile);
});
test("two browsers control one real hundred-terminal run, survive reload, and download the shared report",async({browser,page})=>{
  const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));await login(page);
  const environment=await page.evaluate(()=>({origin:location.origin,isSecureContext,randomUUID:typeof crypto.randomUUID,getRandomValues:typeof crypto.getRandomValues}));
  expect(environment.getRandomValues).toBe("function");if(!environment.isSecureContext)expect(environment.randomUUID).toBe("undefined");
  const second=await browser.newContext();const other=await second.newPage();await login(other);
  await page.getByLabel("端口",{exact:true}).fill("7612");await page.getByLabel("运行时长",{exact:true}).fill("12s");
  await page.getByRole("button",{name:"检查运行计划",exact:true}).click();await expect(page.getByRole("heading",{name:"预检与分配计划"})).toBeVisible();
  await page.getByRole("button",{name:"启动模拟",exact:true}).click();
  await expect.poll(async()=> (await snapshot(page)).tasks.filter((task:any)=>task.state==="running").length).toBe(1);
  const current=await snapshot(page);const task=current.tasks.find((task:any)=>task.state==="running");expect(task.terminalCount).toBe(100);
  await expect.poll(async()=> (await snapshot(page)).tasks.find((t:any)=>t.id===task.id).snapshot.terminals?.filter((terminal:any)=>terminal.state==="online").length??0).toBe(100);
  await page.getByRole("button",{name:"主题设置"}).click();await page.getByRole("menuitem",{name:"明亮浅色"}).click();await expect(other.locator("html")).toHaveAttribute("data-theme","dark");
  await page.reload();await expect(page.locator("html")).toHaveAttribute("data-theme","light");await expect(page.getByText("执行端已连接",{exact:true})).toBeVisible();expect((await snapshot(page)).tasks.filter((t:any)=>t.id===task.id)).toHaveLength(1);
  await other.getByRole("tab",{name:/终端监控/}).click();await other.getByLabel("当前运行任务").selectOption(task.id);await expect(other.getByLabel("筛选实际终端")).toBeVisible();await other.getByLabel("筛选实际终端").fill("2019");await expect(other.getByText("40 个已创建端点 · 第 1 页",{exact:true})).toBeVisible();
  await other.screenshot({path:"artifacts/ui/live-dark-hundred-terminals.png",fullPage:true});
  await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:/交互时间线/}).click();await page.getByLabel("筛选终端或消息").fill("0200");await page.screenshot({path:"artifacts/ui/live-light-timeline.png",fullPage:true});
  await other.getByLabel("当前任务操作",{exact:true}).getByRole("button",{name:"停止",exact:true}).click();await expect.poll(async()=> (await snapshot(other)).tasks.find((t:any)=>t.id===task.id).state).toBe("cancelled");
  const downloadPromise=other.waitForEvent("download");await other.getByRole("button",{name:`下载报告 ${task.id}`,exact:true}).click();const download=await downloadPromise;await mkdir("artifacts/reports",{recursive:true});await download.saveAs("artifacts/reports/web-hundred-terminal.json");const report=JSON.parse(await readFile("artifacts/reports/web-hundred-terminal.json","utf8"));expect(report.terminals).toHaveLength(100);expect(report.metrics.successfulOperations).toBeGreaterThanOrEqual(400);expect(report.environment.executionLocation).toBe("web-server");expect(errors).toEqual([]);
  if(!environment.isSecureContext){await mkdir("artifacts/web-http",{recursive:true});await writeFile("artifacts/web-http/summary.json",JSON.stringify({environment,physicalRemoteComputer:"not executed; two browser contexts on this Mac",terminalCount:report.terminals.length,requestId:task.requestId,taskId:task.id,checks:{start:"passed",hundredOnline:"passed",reloadSameTask:"passed",secondBrowserStop:"passed",reportDownload:"passed"},metrics:report.metrics,pageErrors:errors},null,2));}
  await second.close();
});
test("real Rust codec links fragmented 0704 fields and escaped bytes in both directions",async({page})=>{
  await login(page);await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:/报文工作台/}).click();await page.getByLabel("消息模板",{exact:true}).selectOption("1796");
  const editor=page.getByLabel("结构化消息");const message=JSON.parse(await editor.inputValue());message.maxBodyBytesPerFrame=30;message.body.data.records[1].speed=0x7d;await editor.fill(JSON.stringify(message,null,2));await page.getByRole("button",{name:"编码",exact:true}).click();
  await expect(page.getByLabel("子包").locator("option")).toHaveCount(3);const field=page.locator(".field-row").filter({hasText:"records[1].speed"});await field.click();await expect(page.locator(".hex-byte.highlight")).not.toHaveCount(0);await page.locator(".hex-byte.highlight").first().click();await expect(field).toHaveClass(/active/);
  await page.screenshot({path:"artifacts/ui/live-dark-codec-fragmented.png",fullPage:true});await page.getByRole("button",{name:"解码 Hex",exact:true}).click();await expect.poll(async()=>JSON.parse(await editor.inputValue()).body.type).toBe("batchLocation");
});
test("without randomUUID a lost start response retries the durable intent after reload and step mode only advances explicitly",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(globalThis.crypto,"randomUUID",{value:undefined,configurable:true}));
  await login(page);
  expect(await page.evaluate(()=>typeof crypto.randomUUID)).toBe("undefined");
  const profile=JSON.parse(await readFile("examples/load/mixed-register-location.json","utf8"));profile.server.port=7612;profile.duration="30s";profile.groups=[{version:"2019",range:{start:"99999999999999999991",end:"99999999999999999991"},count:1}];
  const chooser=page.waitForEvent("filechooser");await page.getByRole("button",{name:"导入配置",exact:true}).click();await (await chooser).setFiles({name:"step.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(profile))});
  await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:/自动化场景/}).click();
  const scenario={formatVersion:1,name:"browser-step-assertion",steps:[{id:"connect",type:"connect"},{id:"heartbeat",type:"send",message:{type:"heartbeat"}},{id:"wait",type:"wait",request:"heartbeat",timeout:"1s"},{id:"bad-result",type:"assert",request:"heartbeat",path:"/body/data/result",equals:1}]};
  await page.getByLabel("场景 JSON").fill(JSON.stringify(scenario));await page.getByLabel("场景运行方式").selectOption("step");
  let dropped=false;await page.route("**/api/v1/rpc",async route=>{const call=route.request().postDataJSON();if(call.operation==="start"&&!dropped){dropped=true;await route.fetch();await route.abort("failed");}else await route.continue();});
  await page.getByRole("button",{name:"运行",exact:true}).click();await expect.poll(async()=>dropped).toBe(true);
  const findTask=(state:any)=>state.tasks.find((task:any)=>task.snapshot.scenarios&&Object.values(task.snapshot.scenarios).some((s:any)=>s.scenarioName==="browser-step-assertion"));
  await expect.poll(async()=>findTask(await snapshot(page))?.id).toBeTruthy();
  const task=findTask(await snapshot(page));
  const id=task.id;await page.reload();await expect(page.getByText("执行端已连接",{exact:true})).toBeVisible();
  await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:/自动化场景/}).click();
  // The pending intent contains the original full scenario/profile, so this
  // retry is safe even though the newly mounted editor has different defaults.
  await page.getByRole("button",{name:"运行",exact:true}).click();await expect(page.getByRole("button",{name:/下一步 steps\[0\]/})).toBeEnabled();
  const same=await snapshot(page);expect(same.tasks.filter((item:any)=>item.requestId===task.requestId)).toHaveLength(1);expect(same.tasks.find((item:any)=>item.requestId===task.requestId).id).toBe(id);
  await page.waitForTimeout(400);let current=(await snapshot(page)).tasks.find((item:any)=>item.id===id);expect(Object.values(current.snapshot.scenarios).every((s:any)=>s.waitingStep==="steps[0]")).toBe(true);
  for(let index=0;index<4;index++)await page.getByRole("button",{name:`下一步 steps[${index}]`,exact:true}).click();
  await expect.poll(async()=>(await snapshot(page)).tasks.find((item:any)=>item.id===id).state).toBe("failed");
  const failure=page.getByRole("row").filter({hasText:"bad-result"});
  await expect(failure).toBeVisible();await expect(failure).toContainText("失败");await expect(failure).toContainText('"expected": 1');await expect(failure).toContainText('"actual": 0');
  const link=failure.getByRole("button",{name:/session0:/});await expect(link).toBeVisible();await page.screenshot({path:"artifacts/ui/redesign-failed-step.png",fullPage:true});await link.click();await expect(page.getByLabel("筛选终端或消息")).toHaveValue(/session0:/);
});
