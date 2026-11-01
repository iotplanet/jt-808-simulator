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
      constructor(){setTimeout(()=>this.onmessage?.({data:JSON.stringify({cursor:snapshot.cursor,type:"snapshot",snapshot})}),10);}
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
