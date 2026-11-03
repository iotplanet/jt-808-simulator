import {test,expect} from "@playwright/test";
const capability={formatVersion:1,executionLocation:"web-server",reference:{id:"xtream-codec",compiled:false,configured:false,enabled:false,executionLocation:"web-server",sampling:{enabled:false}},messages:[{messageId:2,name:"heartbeat",versions:["2011","2013","2019"]}]};
const snapshot={formatVersion:1,cursor:"fixture:0",tasks:[],events:[],droppedEvents:0,updatedAt:"2026-11-01T12:00:00+08:00"};
test("comparison statuses and field evidence remain distinct",async({page})=>{
  let status="equal";await page.route("**/api/v1/rpc",async route=>{const operation=route.request().postDataJSON().operation;await route.fulfill({json:operation==="capabilities"?{...capability,reference:{...capability.reference,compiled:true,enabled:true}}:operation==="compare"?{formatVersion:1,status,paths:[{path:"reassembledFields",status,left:{speed:123,phone:"00000000000000000001"},right:{speed:124,phone:"00000000000000000001"},error:status==="referenceFailed"?{category:"referenceUnavailable",message:"fixed reference unavailable"}:null,fieldComparison:status==="different"?{differences:[{path:"records[1].speed",leftOriginal:123,rightOriginal:124,leftNormalized:123,rightNormalized:124}]}:null,limitations:[]}]}:snapshot});});
  await page.goto("/");await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:/报文工作台/}).click();await page.getByLabel("参考对象",{exact:true}).selectOption("xtream");
  for(const [value,label] of [["equal","一致"],["different","存在差异"],["unsupported","参考能力不支持"],["referenceFailed","参考调用失败"],["skipped","未启用 / 已跳过"]]){
    status=value;await page.getByRole("button",{name:"对照",exact:true}).click();await expect(page.locator(".panel-heading").filter({hasText:"双方对照结果"})).toContainText(label);
    if(status==="different")await expect(page.getByText("records[1].speed",{exact:true})).toBeVisible();
  }
});
test.beforeEach(async({page})=>{
  await page.route("**/api/v1/session",route=>route.fulfill({json:{authenticated:true}}));
  await page.addInitScript(snapshot=>{
    class FixtureEvents {
      onmessage:((event:{data:string})=>void)|null=null;
      onerror:((event:unknown)=>void)|null=null;
      constructor(){(window as unknown as {__fixtureEvents:FixtureEvents}).__fixtureEvents=this;setTimeout(()=>this.onmessage?.({data:JSON.stringify({cursor:snapshot.cursor,type:"snapshot",snapshot})}),10);}
      close(){}
    }
    window.EventSource=FixtureEvents as unknown as typeof EventSource;
  },snapshot);
  await page.route("**/api/v1/rpc",async route=>{const body=route.request().postDataJSON();await route.fulfill({json:body.operation==="capabilities"?capability:snapshot});});
  await page.route("**/api/v1/events?*",async route=>route.fulfill({contentType:"text/event-stream",body:`data: ${JSON.stringify({cursor:"fixture:0",type:"snapshot",snapshot})}\n\n`}));
});
test("both complete themes, menus, dialogs and four workspaces persist across reload",async({page})=>{
  const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
  await page.goto("/");await expect(page.getByRole("heading",{name:"终端连接",exact:false}).first()).toBeVisible();
  for(const theme of ["dark","light"] as const){
    if(theme==="light"){await page.getByRole("button",{name:"主题设置"}).click();await page.getByRole("menuitem",{name:"明亮浅色"}).click();}
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    for(const [name,key] of [["终端连接","terminals"],["报文工作台","codec"],["交互时间线","timeline"],["自动化场景","scenarios"]]){
      await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:new RegExp(name)}).click();
      await expect(page.getByRole("heading",{name:new RegExp(name)}).first()).toBeVisible();
      await page.screenshot({path:`artifacts/ui/${theme}-${key}.png`,fullPage:true});
    }
    await page.getByRole("button",{name:"集成与设置"}).click();await expect(page.getByRole("dialog")).toBeVisible();await page.screenshot({path:`artifacts/ui/${theme}-settings.png`,animations:"disabled"});await page.keyboard.press("Escape");await expect(page.getByRole("dialog")).toBeHidden();
    await page.getByRole("button",{name:"主题设置"}).click();await expect(page.getByRole("menu")).toBeVisible();await page.screenshot({path:`artifacts/ui/${theme}-menu.png`,animations:"disabled"});await page.keyboard.press("Escape");await expect(page.getByRole("menu")).toBeHidden();
  }
  await page.reload();await expect(page.locator("html")).toHaveAttribute("data-theme","light");expect(errors).toEqual([]);
});
test("system preference responds to the device and reduced motion removes transitions",async({page})=>{
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});await page.goto("/");await page.getByRole("button",{name:"主题设置"}).click();await page.getByRole("menuitem",{name:"跟随系统"}).click();await expect(page.locator("html")).toHaveAttribute("data-theme","light");await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  const duration=await page.getByRole("button",{name:"导入配置"}).evaluate(element=>getComputedStyle(element).transitionDuration);expect(duration.split(",").every(value=>parseFloat(value)<0.01)).toBeTruthy();
});

test("connection setup keeps group overrides nearby, separates reports and fits narrow windows",async({page})=>{
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"平台连接",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"终端分组",exact:true})).toBeVisible();
  await expect(page.locator(".explorer-files")).toHaveCount(0);
  await expect(page.locator(".draft-target")).toContainText("127.0.0.1:7611");
  await expect(page.getByLabel("分组 3 数量",{exact:true})).toBeInViewport();
  await expect(page.getByLabel("场景资源名称",{exact:true})).toBeHidden();
  await expect(page.getByLabel("分组 1 传输协议",{exact:true})).toBeHidden();
  await page.getByRole("button",{name:"分组 1 连接与场景设置",exact:true}).click();
  await page.getByLabel("分组 1 传输协议",{exact:true}).selectOption("udp");
  await page.getByLabel("分组 1 端口",{exact:true}).fill("3721");
  const group=page.locator(".terminal-group").first();
  await expect(group).toContainText("本组独立目标");
  await expect(group.locator(".group-connection")).toContainText("3721");
  await expect(page.locator(".transport-distribution")).toHaveText(/TCP\s*70\s*UDP\s*30/);
  await page.getByLabel("端口",{exact:true}).fill("3927");
  await expect(group.locator(".group-connection")).toContainText("3721");
  await group.getByRole("button",{name:"恢复继承",exact:true}).click();
  await expect(group.locator(".group-connection")).toContainText("3927");
  await page.getByRole("button",{name:"分组 1 连接与场景设置",exact:true}).click();
  await page.getByRole("tab",{name:/终端监控/}).click();
  await expect(page.getByText("还没有运行任务",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"前往连接配置",exact:false}).click();
  await expect(page.getByLabel("端口",{exact:true})).toHaveValue("3927");
  await page.screenshot({path:"artifacts/ui/redesign-dark-config.png",fullPage:true,animations:"disabled"});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:"artifacts/ui/redesign-mobile-config.png",fullPage:true,animations:"disabled"});
  await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:"报文工作台",exact:true}).click();
  await expect(page.getByLabel("结构化消息",{exact:true})).toBeVisible();
  await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:"终端连接",exact:true}).click();
  await page.setViewportSize({width:1440,height:1080});
  await page.getByRole("button",{name:"主题设置"}).click();await page.getByRole("menuitem",{name:"明亮浅色"}).click();
  await expect(page.getByRole("menu")).toBeHidden();
  await page.screenshot({path:"artifacts/ui/redesign-light-config.png",fullPage:true,animations:"disabled"});
  await expect(page.getByLabel("端口",{exact:true})).toHaveCSS("background-color","rgb(255, 255, 255)");
});

test("configuration tools keep the editor fixed, invalidate plans and retain resource drafts",async({page})=>{
  await page.route("**/api/v1/rpc",async route=>{
    if(route.request().postDataJSON().operation!=="plan"){await route.fallback();return;}
    const groups=[{name:"legacy",version:"2011",count:30,allocated:{start:"13800000001",end:"13800000030"}},{name:"classic",version:"2013",count:30,allocated:{start:"13900000001",end:"13900000030"}},{name:"modern",version:"2019",count:40,allocated:{start:"15800000001",end:"15800000040"}}];
    await route.fulfill({json:{plan:{groups:groups.map(group=>({...group,server:{transport:"tcp",host:"127.0.0.1",port:7611}}))}}});
  });
  await page.setViewportSize({width:1440,height:960});await page.goto("/");
  const toolbar=page.getByRole("region",{name:"公共平台连接",exact:true});
  const editor=page.getByRole("region",{name:"终端分组编辑表",exact:true});
  const tools=page.getByRole("region",{name:"配置工具窗口",exact:true});
  const toolbarTop=(await toolbar.boundingBox())!.y;
  const headerTop=(await page.locator(".group-list-head").boundingBox())!.y;
  await page.getByRole("button",{name:"检查运行计划",exact:true}).click();
  await expect(page.getByRole("heading",{name:"预检与分配计划",exact:true})).toBeVisible();
  await expect(tools).toContainText("预检通过");
  await expect(page.getByLabel("分组 3 数量",{exact:true})).toBeInViewport();
  expect((await toolbar.boundingBox())!.y).toBe(toolbarTop);
  expect((await page.locator(".group-list-head").boundingBox())!.y).toBe(headerTop);
  await page.screenshot({path:"artifacts/ui/app-plan-dark.png"});
  await page.getByRole("tab",{name:"资源与高级设置",exact:true}).click();
  await page.getByLabel("配置资源目录",{exact:true}).fill("profiles/demo");
  const chooser=page.waitForEvent("filechooser");await page.getByRole("button",{name:"选择场景文件",exact:true}).click();await (await chooser).setFiles({name:"scenario-draft.json",mimeType:"application/json",buffer:Buffer.from('{"formatVersion":1,"name":"unsaved scenario","steps":[]}')});
  await page.getByLabel("场景资源名称",{exact:true}).fill("scenarios/unsaved.json");
  await page.screenshot({path:"artifacts/ui/app-resources-dark.png"});
  await page.getByRole("button",{name:"收起配置工具窗口",exact:true}).click();
  await expect(page.getByLabel("场景资源名称",{exact:true})).toBeHidden();
  await page.getByRole("tab",{name:"资源与高级设置",exact:true}).click();
  await expect(page.getByLabel("配置资源目录",{exact:true})).toHaveValue("profiles/demo");
  await expect(page.getByLabel("场景资源名称",{exact:true})).toHaveValue("scenarios/unsaved.json");
  await expect(page.getByRole("button",{name:"上传并保存",exact:true})).toBeEnabled();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab",{name:"运行计划",exact:true})).toBeFocused();
  await expect(tools).toContainText("配置已修改，请重新检查运行计划。");
  await expect(page.getByRole("heading",{name:"预检与分配计划",exact:true})).toBeHidden();
  await page.getByRole("button",{name:"检查运行计划",exact:true}).click();
  await expect(tools).toContainText("预检通过");
  await page.getByText("查看完整预检 JSON",{exact:true}).click();
  await expect(tools.locator(".json-view")).toBeVisible();
  await page.getByText("查看完整预检 JSON",{exact:true}).click();
  await expect(tools.locator(".json-view")).toHaveCount(0);
  await page.getByRole("button",{name:"主题设置"}).click();await page.getByRole("menuitem",{name:"明亮浅色"}).click();
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(page.getByLabel("端口",{exact:true})).toHaveCSS("background-color","rgb(255, 255, 255)");
  await page.screenshot({path:"artifacts/ui/app-plan-light.png",animations:"disabled"});
  await page.setViewportSize({width:1440,height:500});
  await expect(page.getByRole("button",{name:"收起配置工具窗口",exact:true})).toBeInViewport();
  await expect(toolbar).toBeInViewport();
  await expect(editor).toBeInViewport();
  await page.setViewportSize({width:1440,height:960});
  await page.getByRole("button",{name:"收起配置工具窗口",exact:true}).click();
  for(let i=0;i<12;i++)await page.getByRole("button",{name:"添加分组",exact:true}).click();
  expect(await editor.evaluate(element=>element.scrollHeight>element.clientHeight)).toBe(true);
  await editor.evaluate(element=>{element.scrollTop=element.scrollHeight;});
  await expect(page.getByLabel("分组 15 数量",{exact:true})).toBeInViewport();
  expect((await toolbar.boundingBox())!.y).toBe(toolbarTop);
  expect((await page.locator(".group-list-head").boundingBox())!.y).toBe(headerTop);
  expect(await page.evaluate(()=>document.documentElement.scrollHeight)).toBe(960);
});

test("live deltas deduplicate timeline records and a skipped cursor reloads the baseline",async({page})=>{
  const entry=(id:string)=>({id,taskId:"fixture-task",source:"terminal",terminalId:"13800000001",messageId:512,direction:"send",status:"sent",timestamp:"2026-11-01T12:00:00Z",requestId:id,detail:null});
  let baseline={...snapshot,cursor:"fixture:1",events:[entry("a")]};let overviews=0;
  await page.route("**/api/v1/rpc",async route=>{const {operation}=route.request().postDataJSON();if(operation==="overview")overviews++;await route.fulfill({json:operation==="capabilities"?capability:baseline});});
  const emit=(event:unknown)=>page.evaluate(event=>{(window as unknown as {__fixtureEvents:{onmessage:(value:{data:string})=>void}}).__fixtureEvents.onmessage({data:JSON.stringify(event)});},event);
  await page.goto("/");await page.getByRole("navigation",{name:"工作区"}).getByRole("button",{name:"交互时间线",exact:true}).click();
  await expect(page.locator(".timeline-row")).toHaveCount(1);
  const delta={cursor:"fixture:2",type:"update",eventsDelta:true,snapshot:{...baseline,cursor:"fixture:2",events:[entry("b")]}};
  await emit(delta);await expect(page.locator(".timeline-row")).toHaveCount(2);
  await emit(delta);await expect(page.locator(".timeline-row")).toHaveCount(2);
  baseline={...baseline,cursor:"fixture:4",events:["a","b","c","d"].map(entry)};
  await emit({...delta,cursor:"fixture:4",snapshot:{...baseline,events:[entry("d")]}});
  await expect.poll(()=>overviews).toBe(2);await expect(page.locator(".timeline-row")).toHaveCount(4);
  await emit(delta);await expect(page.locator(".timeline-row")).toHaveCount(4);
});

function monitorFixture() {
  const terminals=Array.from({length:45},(_,i)=>({id:`terminal-${i}`,phoneNumber:String(10000000000000000000n+BigInt(i)).padStart(20,"0"),version:"2019",state:"online",pendingRequests:0,reconnectAttempts:0,error:null}));
  const task={id:"monitor-a",requestId:"monitor",kind:"batch",state:"running",createdAt:"2026-11-03T12:00:00Z",updatedAt:"2026-11-03T12:00:00Z",target:"tcp://localhost:7611",terminalCount:45,historyGap:false,snapshot:{terminals,metrics:{total:{traffic:{successfulOperations:500,confirmedPositionPoints:450,failedOperations:0}}}}};
  const entry=(id:string,terminalId="terminal-0",taskId="monitor-a",direction="receive")=>({id,taskId,terminalId,direction,source:"terminal",messageId:direction==="receive"?0x8001:0x0200,status:direction==="receive"?"received":"sent",timestamp:"2026-11-03T12:00:00Z",requestId:null,detail:null});
  const events=[...Array.from({length:75},(_,i)=>entry(`a-${i}`)),entry("b","terminal-1"),entry("other-task","terminal-0","monitor-b"),{...entry("server"),source:"xtreamSse"},{...entry("state"),direction:"state"}];
  const state={...snapshot,tasks:[task,{...task,id:"monitor-b",state:"passed",createdAt:"2026-11-02T12:00:00Z"}],events,eventRetention:2000};
  const full=(metadata:any)=>({...metadata,detail:metadata.direction==="send"?{serial:42,frames:["7E02007E"],payloadOmitted:false}:{message:{header:{serialNumber:7,phoneNumber:terminals.find(t=>t.id===metadata.terminalId)!.phoneNumber},frames:[{wire:`7E${metadata.id}7E`}]},body:{status:"structured",decoded:{body:{type:"platformAck",data:{fixture:metadata.id}}}}}});
  return {terminals,task,entry,state,full};
}

test("terminal monitor isolates packets, freezes inspection, follows live updates and fits both themes",async({page})=>{
  const fixture=monitorFixture();let detailCalls=0;
  await page.route("**/api/v1/rpc",async route=>{
    const {operation,input}=route.request().postDataJSON();
    if(operation==="event"){detailCalls++;await route.fulfill({json:fixture.full(fixture.state.events.find(event=>event.id===input.eventId))});}
    else await route.fulfill({json:operation==="capabilities"?capability:fixture.state});
  });
  await page.goto("/");await page.getByRole("tab",{name:/终端监控/}).click();
  const list=page.getByRole("region",{name:"终端收发列表",exact:true});const terminals=page.getByRole("region",{name:"模拟终端状态",exact:true});
  await expect(terminals.locator("tbody tr")).toHaveCount(20);await expect(list.locator("tbody tr")).toHaveCount(30);
  await expect(page.getByLabel("报文解析内容")).toContainText('"fixture": "a-74"');
  expect(detailCalls).toBe(1);await expect(list).not.toContainText("未识别报文");
  await terminals.getByRole("button",{name:"下一页",exact:true}).click();await expect(terminals.locator("tbody tr").first()).toContainText(fixture.terminals[20].phoneNumber);
  await terminals.getByRole("button",{name:"上一页",exact:true}).click();
  await page.getByRole("button",{name:"暂停显示",exact:true}).click();
  await list.getByRole("button",{name:"查看报文 a-70",exact:true}).click();
  await expect(page.getByLabel("报文原始 Hex")).toHaveText("7Ea-707E");
  const emit=async()=>{
    fixture.state.events.push(fixture.entry("new"));
    await page.evaluate(state=>(window as any).__fixtureEvents.onmessage({data:JSON.stringify({type:"update",cursor:"fixture:1",eventsDelta:false,snapshot:{...state,cursor:"fixture:1"}})}),fixture.state);
  };
  await emit();await expect(page.getByLabel("报文原始 Hex")).toHaveText("7Ea-707E");await expect(list.getByRole("button",{name:"查看报文 new",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"跟随最新",exact:true}).click();await expect(page.getByLabel("报文解析内容")).toContainText('"fixture": "new"');
  await page.getByRole("button",{name:`查看终端 ${fixture.terminals[1].phoneNumber}`,exact:true}).click();await expect(list.locator("tbody tr")).toHaveCount(1);await expect(page.getByLabel("报文解析内容")).toContainText('"fixture": "b"');
  await page.getByRole("button",{name:`查看终端 ${fixture.terminals[0].phoneNumber}`,exact:true}).click();await expect(page.getByLabel("报文解析内容")).toContainText('"fixture": "new"');
  await page.screenshot({path:"artifacts/ui/terminal-monitor-dark.png"});
  await page.getByRole("button",{name:"主题设置"}).click();await page.getByRole("menuitem",{name:"明亮浅色"}).click();await expect(page.getByRole("menu")).toBeHidden();
  await page.screenshot({path:"artifacts/ui/terminal-monitor-light.png"});
  await page.getByLabel("当前运行任务").selectOption("monitor-b");await expect(list.locator("tbody tr")).toHaveCount(1);await expect(page.getByLabel("报文解析内容")).toContainText('"fixture": "other-task"');
  await page.getByRole("button",{name:"取消任务筛选",exact:true}).click();await expect(page.getByText("任务未选择",{exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:"artifacts/ui/terminal-monitor-narrow.png",fullPage:true});
});

test("terminal monitor ignores late details and keeps raw bytes when decoding or retention fails",async({page})=>{
  const fixture=monitorFixture();fixture.state.events=[fixture.entry("slow"),fixture.entry("b","terminal-1"),fixture.entry("invalid","terminal-2","monitor-a","send"),fixture.entry("omitted","terminal-3"),fixture.entry("evicted","terminal-4")];
  let release:()=>void=()=>{};const held=new Promise<void>(resolve=>{release=resolve;});let slowStarted=false;
  await page.route("**/api/v1/rpc",async route=>{
    const {operation,input}=route.request().postDataJSON();
    if(operation==="event"){
      if(input.eventId==="slow"){slowStarted=true;await held;}
      if(input.eventId==="evicted"){await route.fulfill({status:404,json:{category:"notFound",message:"event evicted"}});return;}
      const full=fixture.full(fixture.state.events.find(event=>event.id===input.eventId));if(input.eventId==="omitted")full.detail={header:{serialNumber:2},payloadOmitted:true};
      await route.fulfill({json:full});
    }else if(operation==="codecDecode")await route.fulfill({status:400,json:{category:"invalidFrame",message:"fixture checksum mismatch"}});
    else await route.fulfill({json:operation==="capabilities"?capability:fixture.state});
  });
  await page.goto("/");await page.getByRole("tab",{name:/终端监控/}).click();await expect.poll(()=>slowStarted).toBe(true);
  const select=(index:number)=>page.getByRole("button",{name:`查看终端 ${fixture.terminals[index].phoneNumber}`,exact:true}).click();
  await select(1);await expect(page.getByLabel("报文原始 Hex")).toHaveText("7Eb7E");release();await page.waitForTimeout(100);await expect(page.getByLabel("报文原始 Hex")).toHaveText("7Eb7E");
  await select(2);await expect(page.getByLabel("报文原始 Hex")).toHaveText("7E02007E");await expect(page.getByText(/解析失败：.*fixture checksum mismatch/)).toBeVisible();
  await select(3);await expect(page.getByText("该报文超过详情保留上限，原文已省略。",{exact:true})).toBeVisible();await expect(page.getByLabel("报文原始 Hex")).toHaveCount(0);
  await select(4);await expect(page.getByText(/无法读取报文详情（可能已淘汰）/)).toBeVisible();
});
