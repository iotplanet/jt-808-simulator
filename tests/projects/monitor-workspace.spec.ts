import {test,expect,type Page} from '@playwright/test';
import {initialProject} from '../../packages/workbench/src/project-state';
const origin='http://127.0.0.1:1426';
async function rpc(page:Page,operation:string,input:unknown){const response=await page.request.post('/api/v1/rpc',{headers:{Origin:origin},data:{operation,input}});expect(response.ok(),await response.text()).toBeTruthy();return response.json();}
async function theme(page:Page,value:'dark'|'light'){await page.getByRole('button',{name:'主题',exact:true}).click();await page.getByRole('menuitemradio',{name:value==='dark'?'月之暗面':'月之亮面',exact:true}).click();}
test('monitor workspace keeps traffic primary, loads tools on demand and retains terminal drafts',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(`monitor-workspace-${Date.now()}`);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
 const c=structuredClone(initialProject);c.profile.server.port=7626;c.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};c.profile.groups=[{...c.profile.groups[2],count:10}];c.profile.rampUp='0s';c.execution.duration={mode:'continuous'};
 const project=await rpc(page,'projectCreate',{name:'监控工作区验收',description:'',config:c});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'monitor-workspace-start',projects:[{projectId:project.summary.id,revision:1}]});const runId=started.members[0].runId;
 let gapReason:'writerQueueOrIoLoss'|'retention'|undefined;
 // Supply deterministic recording notices without creating real packet loss.
 await page.route('**/api/v1/rpc',async route=>{
  const call=route.request().postDataJSON();if(call.operation!=='runPackets'||call.input.runId!==runId){await route.continue();return;}
  const response=await route.fetch();const body=await response.json();body.gaps=gapReason?[{reason:gapReason,affectedEvents:36,firstAt:'2026-11-06T12:44:47.703Z',lastAt:'2026-11-06T12:44:47.706Z'}]:[];await route.fulfill({response,json:body});
 });
 const reads:Record<string,number>={};page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')){const operation=request.postDataJSON()?.operation;reads[operation]=(reads[operation]??0)+1;}});
 try{
  await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+4');
  await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.filter((terminal:any)=>terminal.state==='online').length).toBe(10);
  const workspace=page.locator('.monitor-workspace'),main=page.getByRole('tablist',{name:'所选终端工作区',exact:true});
  await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(10);await expect(page.getByRole('region',{name:'终端工具窗',exact:true})).toHaveCount(0);
  const search=page.getByRole('searchbox',{name:'筛选实际终端',exact:true});
  await search.fill('00000000015800000001');await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(1);
  await page.getByRole('button',{name:'清空终端筛选',exact:true}).click();await expect(search).toHaveValue('');await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(10);
  expect(reads.runPacket??0).toBe(0);expect(reads.runFrozen??0).toBe(0);expect(reads.runScenario??0).toBe(0);expect(reads.runMetrics??0).toBe(0);
  await expect(page.getByLabel('历史报文分页',{exact:true})).toHaveCount(1);await expect(page.getByRole('button',{name:'跟随最新',exact:true})).toHaveCount(1);
  await expect(page.locator('.terminal-edition .chip').first()).toHaveText('2019');
  const direction=page.getByRole('radiogroup',{name:'报文方向',exact:true}),traffic=page.getByRole('region',{name:'终端收发列表',exact:true});
  const send=direction.getByRole('radio',{name:'仅发送',exact:true}),receive=direction.getByRole('radio',{name:'仅接收',exact:true});
  await send.click();await expect(send).toBeChecked();await send.click();await expect(send).toBeChecked();
  await expect.poll(()=>traffic.locator('.monitor-direction').allTextContents()).not.toEqual([]);expect((await traffic.locator('.monitor-direction').allTextContents()).every(text=>text.trim()==='发送')).toBe(true);
  await send.focus();await send.press('ArrowRight');await expect(receive).toBeFocused();await receive.press('Space');await expect(receive).toBeChecked();
  await expect.poll(()=>traffic.locator('.monitor-direction').allTextContents()).not.toEqual([]);expect((await traffic.locator('.monitor-direction').allTextContents()).every(text=>text.trim()==='接收')).toBe(true);
  await direction.getByRole('radio',{name:'全部收发',exact:true}).click();
  const recording=page.getByRole('button',{name:'记录保存说明',exact:true}),notice=page.getByRole('dialog',{name:'收发记录保存说明',exact:true});await expect(recording).toHaveCount(0);
  gapReason='writerQueueOrIoLoss';await expect(recording).toHaveText('记录不完整');await recording.click();await expect(notice).toContainText('本次运行 · 所有终端');await expect(notice).toContainText('36 条记录');await expect(notice).toContainText('记录缺失数量不代表网络丢包');
  await notice.getByRole('button',{name:'查看记录状态',exact:true}).click();await expect(notice).toHaveCount(0);const recordingDrawer=page.getByRole('dialog',{name:'运行详情',exact:true});await expect(recordingDrawer.getByRole('tab',{name:'保留与落盘',exact:true})).toHaveAttribute('aria-selected','true');await recordingDrawer.getByRole('button',{name:'关闭运行详情',exact:true}).click();
  gapReason='retention';await expect(recording).toHaveText('旧记录已清理');await recording.click();await expect(notice).toContainText('早期记录已按保留策略清理');await page.keyboard.press('Escape');await expect(notice).toHaveCount(0);gapReason='writerQueueOrIoLoss';
  await expect.poll(()=>page.locator('.project-main').evaluate(element=>element.scrollHeight-element.clientHeight)).toBeLessThanOrEqual(1);
  const navigation=page.getByRole('separator',{name:'终端列表宽度',exact:true});await navigation.focus();const width=Number(await navigation.getAttribute('aria-valuenow'));await navigation.press('ArrowRight');await expect(navigation).toHaveAttribute('aria-valuenow',String(width+10));
  const box=await navigation.boundingBox();await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.down();await page.mouse.move(box!.x+box!.width/2+35,box!.y+box!.height/2,{steps:5});await page.mouse.up();await expect(navigation).toHaveAttribute('aria-valuenow',String(width+45));
  await navigation.dblclick();await expect(navigation).toHaveAttribute('aria-valuenow','280');
  await page.getByRole('link',{name:/^查看报文 /}).first().click();const dock=page.getByRole('region',{name:'终端工具窗',exact:true});
  const details=dock.getByRole('tablist',{name:'报文详情内容',exact:true});await expect(details.getByRole('tab',{name:'消息体',exact:true})).toHaveAttribute('aria-selected','true');await details.getByRole('tab',{name:'原始 Hex',exact:true}).click();await expect(dock.getByRole('textbox',{name:'报文原始 Hex',exact:true})).toBeVisible();await page.screenshot({animations:'disabled',path:'artifacts/ui/monitor-packet-dock-dark.png'});const context=await dock.locator('.packet-context').innerText();const packetReads=reads.runPacket;
  await page.waitForTimeout(1300);expect(await dock.locator('.packet-context').innerText()).toBe(context);expect(reads.runPacket).toBe(packetReads);
  const resize=page.getByRole('separator',{name:'终端工具窗高度',exact:true});await resize.focus();await resize.press('ArrowUp');await expect(resize).toHaveAttribute('aria-valuenow','310');
  await page.getByRole('button',{name:'关闭终端工具窗',exact:true}).click();await expect(dock).toHaveCount(0);
  await page.getByRole('button',{name:'暂停显示',exact:true}).click();await page.waitForTimeout(200);const pausedReads=reads.runPackets;
  await page.waitForTimeout(1300);expect(reads.runPackets).toBe(pausedReads);await expect(workspace).toContainText('显示已暂停 · 模拟继续运行');
  const before=(await rpc(page,'runMonitor',{runId})).snapshot.metrics.total.traffic.sentMessages;await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.metrics.total.traffic.sentMessages).toBeGreaterThan(before);
  await page.getByRole('button',{name:'继续实时',exact:true}).click();
  await main.getByRole('tab',{name:'场景执行',exact:true}).click();await expect.poll(()=>reads.runScenario??0).toBeGreaterThan(0);await page.waitForTimeout(100);const hiddenPackets=reads.runPackets;await page.waitForTimeout(1200);expect(reads.runPackets).toBe(hiddenPackets);
  await main.getByRole('tab',{name:'指标历史',exact:true}).click();await expect.poll(()=>reads.runMetrics??0).toBeGreaterThan(0);
  await main.getByRole('tab',{name:'收发报文',exact:true}).click();
  await page.getByRole('button',{name:'发送报文',exact:true}).click();await dock.getByRole('tablist',{name:'手动交互显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true}).click();
  const draft='{"type":"heartbeat","unfinished":';await dock.getByLabel('手动报文',{exact:true}).fill(draft);await page.getByRole('button',{name:'关闭终端工具窗',exact:true}).click();await page.getByRole('button',{name:'发送报文',exact:true}).click();await expect(dock.getByLabel('手动报文',{exact:true})).toHaveText(draft);
  await page.getByRole('link',{name:'查看终端 00000000015800000002',exact:true}).click();await expect(dock).toHaveCount(0);await page.getByRole('button',{name:'发送报文',exact:true}).click();await expect(dock).not.toContainText('unfinished');
  await page.getByRole('link',{name:'查看终端 00000000015800000001',exact:true}).click();await expect(dock.getByLabel('手动报文',{exact:true})).toHaveText(draft);
  await dock.getByLabel('手动报文',{exact:true}).fill('{"type":"heartbeat"}');await dock.getByRole('button',{name:'发送到所选终端',exact:true}).click();await expect(dock.getByLabel('本次手动交互',{exact:true})).toContainText('应答成功');await page.screenshot({animations:'disabled',path:'artifacts/ui/monitor-send-dock-dark.png'});
  await page.getByRole('button',{name:'最大化终端工具窗',exact:true}).click();await expect(main).not.toBeVisible();await page.waitForTimeout(200);const maximizedReads=reads.runPackets;await page.waitForTimeout(1100);expect(reads.runPackets).toBe(maximizedReads);await page.getByRole('button',{name:'还原终端工具窗',exact:true}).click();await expect(main).toBeVisible();
  await page.getByRole('button',{name:'关闭终端工具窗',exact:true}).click();
  await page.getByRole('button',{name:'运行详情',exact:true}).click();const drawer=page.getByRole('dialog',{name:'运行详情',exact:true});await expect(drawer).toContainText('本次运行 · 所有终端');await expect(drawer).toContainText(runId);
  await page.screenshot({animations:'disabled',path:'artifacts/ui/monitor-run-drawer-dark.png'});await drawer.getByRole('tab',{name:'冻结配置',exact:true}).click();await expect.poll(()=>reads.runFrozen??0).toBe(1);await expect(drawer.getByRole('grid',{name:'冻结终端分组',exact:true})).toContainText('00000000015800000001');await drawer.getByRole('tab',{name:'控制结果',exact:true}).click();await expect(drawer).toContainText('还没有此项目的启动或停止返回结果');await drawer.getByRole('button',{name:'关闭运行详情',exact:true}).click();
  for(const mode of ['dark','light'] as const){
   await theme(page,mode);
   for(const width of [1440,800,640]){
    await page.setViewportSize({width,height:900});const projectWindow=page.getByRole('button',{name:'项目窗口',exact:true});if(width<1000&&await projectWindow.getAttribute('aria-pressed')==='true')await projectWindow.click();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);await expect.poll(()=>page.locator('.project-main').evaluate(element=>element.scrollHeight-element.clientHeight)).toBeLessThanOrEqual(1);
    await page.screenshot({animations:'disabled',path:`artifacts/ui/monitor-workspace-${mode}-${width}.png`});
    await recording.click();await expect(notice).toBeInViewport();const noticeBox=await notice.boundingBox();expect(noticeBox!.x).toBeGreaterThanOrEqual(0);expect(noticeBox!.x+noticeBox!.width).toBeLessThanOrEqual(width);await page.screenshot({animations:'disabled',path:`artifacts/ui/monitor-recording-${mode}-${width}.png`});await page.keyboard.press('Escape');await expect(notice).toHaveCount(0);
    await page.getByRole('button',{name:'发送报文',exact:true}).click();await expect(dock).toBeVisible();await expect(dock.getByRole('button',{name:'关闭终端工具窗',exact:true})).toBeInViewport();await page.screenshot({animations:'disabled',path:`artifacts/ui/monitor-send-${mode}-${width}.png`});
    await page.getByRole('button',{name:'关闭终端工具窗',exact:true}).click();
   }
  }
  await page.getByRole('button',{name:'终端列表',exact:true}).click();const terminalDrawer=page.getByRole('dialog',{name:'选择模拟终端',exact:true});await expect(terminalDrawer).toBeVisible();await terminalDrawer.getByRole('link',{name:'查看终端 00000000015800000003',exact:true}).click();await expect(terminalDrawer).toHaveCount(0);await expect(page.getByRole('heading',{name:'00000000015800000003',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'monitor-workspace-stop',projectIds:[project.summary.id]});}
});

test('manual send separates template settings from the draft and keeps controls visible while scrolling',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(`manual-form-${Date.now()}`);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
 const config=structuredClone(initialProject);config.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};config.profile.server.port=7626;config.profile.groups=[{...config.profile.groups[2],count:1},{...config.profile.groups[0],count:1}];config.profile.rampUp='0s';config.execution.duration={mode:'continuous'};
 const project=await rpc(page,'projectCreate',{name:'手动发送表单验收',description:'',config});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'manual-form-start',projects:[{projectId:project.summary.id,revision:1}]});const runId=started.members[0].runId;
 let stopped=false,interactions=0;page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')&&request.postDataJSON()?.operation==='runInteract')interactions++;});
 try{
  await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+4');
  await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.filter((terminal:any)=>terminal.state==='online').length).toBe(2);
  await page.getByRole('link',{name:'查看终端 00000000015800000001',exact:true}).click();await page.getByRole('button',{name:'发送报文',exact:true}).click();
  const dock=page.getByRole('region',{name:'终端工具窗',exact:true}),tabs=dock.getByRole('tablist',{name:'手动交互显示方式',exact:true});
  const template=dock.getByLabel('常用报文模板',{exact:true}),draft=dock.getByLabel('待发送草稿',{exact:true});
  const raw=tabs.getByRole('tab',{name:'原始 JSON',exact:true}),visual=tabs.getByRole('tab',{name:'可视化',exact:true}),editor=dock.getByLabel('手动报文',{exact:true});
  const select=dock.locator('button[aria-label="手动消息模板"]');
  await dock.getByRole('button',{name:'最大化终端工具窗',exact:true}).click();
  await expect(template.getByText('先载入模板，再发送',{exact:true})).toBeInViewport();await expect(template.getByRole('button',{name:'载入模板（替换草稿）',exact:true})).toBeInViewport();
  await select.click();await page.getByRole('listbox').getByRole('option',{name:'0x0200 位置上报',exact:true}).click();await expect(draft).toContainText('0x0002 终端心跳');await expect(draft).toContainText('左侧模板与当前草稿不同');
  await template.getByRole('textbox',{name:'模板北纬（°）',exact:true}).fill('30.123456');await template.getByRole('textbox',{name:'模板速度（km/h）',exact:true}).fill('0');expect(interactions).toBe(0);await expect(draft).toContainText('0x0002 终端心跳');
  await template.getByRole('button',{name:'载入模板（替换草稿）',exact:true}).click();await expect(draft).toContainText('0x0200 位置上报');await expect(draft.getByText('左侧模板与当前草稿不同',{exact:true})).toHaveCount(0);await expect(template.getByText('先载入模板，再发送',{exact:true})).toHaveCount(0);expect(interactions).toBe(0);
  await template.getByRole('textbox',{name:'模板北纬（°）',exact:true}).fill('31.4');await expect(template.getByText('先载入模板，再发送',{exact:true})).toBeVisible();await template.getByRole('textbox',{name:'模板北纬（°）',exact:true}).fill('30.123456');await expect(template.getByText('先载入模板，再发送',{exact:true})).toHaveCount(0);
  await raw.click();const loaded=await editor.innerText();expect(JSON.parse(loaded).data).toMatchObject({latitude:30123456,speed:0});
  const rawEditor=dock.getByRole('region',{name:'手动报文编辑器',exact:true}),rawPanel=dock.locator('.project-tool-panel:not([hidden]):not([data-hidden=true])');
  const maximizedEditorHeight=await rawEditor.evaluate(el=>el.clientHeight);expect(maximizedEditorHeight).toBeGreaterThan(300);
  expect(Math.abs((await rawEditor.boundingBox())!.y+(await rawEditor.boundingBox())!.height-(await rawPanel.boundingBox())!.y-(await rawPanel.boundingBox())!.height)).toBeLessThanOrEqual(10);
  expect(await rawEditor.locator('.code-editor-body').evaluate(el=>getComputedStyle(el).resize)).toBe('none');await expect.poll(()=>rawPanel.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1);
  await page.screenshot({animations:'disabled',path:'artifacts/ui/manual-editor-fill-dark.png'});
  await dock.getByRole('button',{name:'还原终端工具窗',exact:true}).click();await expect.poll(()=>rawEditor.evaluate(el=>el.clientHeight)).toBeLessThan(maximizedEditorHeight);
  await dock.getByRole('button',{name:'最大化终端工具窗',exact:true}).click();await expect.poll(()=>rawEditor.evaluate(el=>el.clientHeight)).toBe(maximizedEditorHeight);
  await editor.fill(JSON.stringify(JSON.parse(loaded)));await visual.click();await expect(template.getByText('先载入模板，再发送',{exact:true})).toHaveCount(0);await raw.click();
  await editor.fill(loaded.replace('30123456','30123457'));await visual.click();await expect(template.getByText('先载入模板，再发送',{exact:true})).toBeVisible();await raw.click();
  const unfinished='{"type":"position","data":';await editor.fill(unfinished);await visual.click();await expect(draft).toContainText('报文草稿需要修正');await raw.click();await expect(editor).toHaveText(unfinished);await editor.fill(loaded);
  const interactionResponse=page.waitForResponse(response=>response.url().endsWith('/api/v1/rpc')&&response.request().postDataJSON()?.operation==='runInteract');
  await dock.getByRole('button',{name:'发送到所选终端',exact:true}).click();await expect(dock.getByLabel('本次手动交互',{exact:true})).toContainText('应答成功');expect(interactions).toBe(1);
  const interaction=await (await interactionResponse).json();expect(interaction.requestId).toBeTruthy();
  await visual.click();await expect(template.getByText('先载入模板，再发送',{exact:true})).toHaveCount(0);
  for(const mode of ['dark','light'] as const){
   await theme(page,mode);
   for(const width of [1440,800,640]){
    await page.setViewportSize({width,height:900});const projects=page.getByRole('button',{name:'项目窗口',exact:true});if(width<1000&&await projects.getAttribute('aria-pressed')==='true')await projects.click();
    const panel=dock.locator('.project-tool-panel:not([hidden]):not([data-hidden=true])');await panel.evaluate(el=>{el.scrollTop=0;});
    await expect(template).toBeInViewport();await expect(dock.getByRole('button',{name:'发送到所选终端',exact:true})).toBeInViewport();await expect(tabs).toBeInViewport();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
    for(const selector of ['.monitor-dock-content','.monitor-manual-tool'])await expect.poll(()=>dock.locator(selector).evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1);
    const toolbarTop=(await tabs.boundingBox())!.y,footerTop=(await dock.locator('.manual-send-footer').boundingBox())!.y;
    await panel.evaluate(el=>{el.scrollTop=el.scrollHeight;});expect((await tabs.boundingBox())!.y).toBe(toolbarTop);expect((await dock.locator('.manual-send-footer').boundingBox())!.y).toBe(footerTop);
    await panel.evaluate(el=>{el.scrollTop=0;});await page.screenshot({animations:'disabled',path:`artifacts/ui/manual-form-${mode}-${width}.png`});
   }
  }
  await page.setViewportSize({width:1440,height:1000});await page.getByRole('link',{name:'查看终端 013800000001',exact:true}).click();await page.getByRole('button',{name:'发送报文',exact:true}).click();await select.click();await expect(page.getByRole('listbox').getByRole('option',{name:'0x0704 批量位置上报',exact:true})).toHaveAttribute('aria-disabled','true');await page.keyboard.press('Escape');await expect(draft).toContainText('0x0002 终端心跳');
  await page.getByRole('link',{name:'查看终端 00000000015800000001',exact:true}).click();await expect(draft).toContainText('0x0200 位置上报');await expect(template.getByRole('textbox',{name:'模板北纬（°）',exact:true})).toHaveValue('30.123456');await expect(dock.getByLabel('本次手动交互',{exact:true})).toContainText('应答成功');
  await dock.getByRole('button',{name:'还原终端工具窗',exact:true}).click();await expect(dock.getByRole('button',{name:'发送到所选终端',exact:true})).toBeInViewport();await page.screenshot({animations:'disabled',path:'artifacts/ui/manual-form-docked.png'});
  const traffic=page.getByRole('region',{name:'所选终端实时收发',exact:true});
  let packetEntries:any[]=[];
  await expect.poll(async()=>{packetEntries=(await rpc(page,'runPackets',{runId,query:{terminalId:interaction.terminalId,from:null,until:null,before:null,limit:100}})).entries;return packetEntries.filter(entry=>entry.requestId===interaction.requestId&&['sent','received'].includes(entry.status)).map(entry=>entry.direction).sort();}).toEqual(['receive','send']);
  const sent=packetEntries.find(entry=>entry.requestId===interaction.requestId&&entry.direction==='send'),received=packetEntries.find(entry=>entry.requestId===interaction.requestId&&entry.direction==='receive');
  const packetRow=(id:string)=>traffic.getByRole('row').filter({has:page.getByRole('link',{name:`查看报文 ${id}`,exact:true})});
  await expect(packetRow(sent.id).getByText('手动发送',{exact:true})).toBeVisible();await expect(packetRow(received.id).getByText('手动应答',{exact:true})).toBeVisible();
  const automatic=packetEntries.find(entry=>entry.detail===null&&entry.status==='received');expect(automatic).toBeTruthy();await expect(packetRow(automatic.id)).toBeVisible();await expect(packetRow(automatic.id).locator('.monitor-manual-tag')).toHaveCount(0);
  for(const mode of ['dark','light'] as const){await theme(page,mode);await page.screenshot({animations:'disabled',path:`artifacts/ui/manual-origin-${mode}.png`});}
  await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'manual-form-stop',projectIds:[project.summary.id]});stopped=true;
  await expect(page.getByRole('status').filter({hasText:'当前没有活动运行'})).toContainText('已结束的运行可从“运行历史”查看。');await page.keyboard.press('Alt+5');await page.getByRole('button',{name:`打开运行 ${runId} 的终端监控`,exact:true}).click();
  await expect(packetRow(sent.id).getByText('手动发送',{exact:true})).toBeVisible();await expect(packetRow(received.id).getByText('手动应答',{exact:true})).toBeVisible();
  await expect(dock.getByRole('button',{name:'发送到所选终端',exact:true})).toBeDisabled();await expect(dock).toContainText('当前运行已停止，无法发送。');expect(errors).toEqual([]);
 }finally{if(!stopped)await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'manual-form-stop',projectIds:[project.summary.id]});}
});

test('packet inspector has one scrolling editor and retains detail tabs and scroll when docked or maximized',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(`packet-inspector-${Date.now()}`);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
 const config=structuredClone(initialProject);config.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};config.profile.server.port=7626;config.profile.groups=[{...config.profile.groups[2],count:1}];config.profile.rampUp='0s';config.execution.duration={mode:'continuous'};
 const project=await rpc(page,'projectCreate',{name:'报文详情滚动验收',description:'',config});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'packet-inspector-start',projects:[{projectId:project.summary.id,revision:1}]});const runId=started.members[0].runId;
 let packetReads=0;
 // A long decoded-body fixture exercises scrolling; framing remains the real mock response.
 await page.route('**/api/v1/rpc',async route=>{
  const call=route.request().postDataJSON();if(call.operation!=='runPacket'||call.input.runId!==runId){await route.continue();return;}
  packetReads++;const response=await route.fetch(),body=await response.json();body.entry.detail.body={status:'decoded',decoded:{body:{items:Array.from({length:180},(_,index)=>({id:`layout-${index}`,description:'用于检查长报文详情的滚动与内容切换',value:index}))}}};await route.fulfill({response,json:body});
 });
 try{
  await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+4');
  await page.locator('.monitor-traffic-table tbody tr').filter({has:page.locator('.monitor-direction.receive')}).getByRole('link',{name:/^查看报文 /}).first().click();
  const dock=page.getByRole('region',{name:'终端工具窗',exact:true}),tabs=dock.getByRole('tablist',{name:'报文详情内容',exact:true});
  const message=tabs.getByRole('tab',{name:'消息体',exact:true}),hex=tabs.getByRole('tab',{name:'原始 Hex',exact:true}),header=tabs.getByRole('tab',{name:'消息头',exact:true});
  const scroller=dock.locator('.cm-scroller');await expect(message).toHaveAttribute('aria-selected','true');await expect(dock.getByRole('textbox',{name:'报文消息体',exact:true})).toContainText('layout-0');
  for(const mode of ['dark','light'] as const){
   await theme(page,mode);
   for(const [width,height] of [[1440,900],[800,650],[640,700]]){
    await page.setViewportSize({width,height});const projects=page.getByRole('button',{name:'项目窗口',exact:true});if(width<1000&&await projects.getAttribute('aria-pressed')==='true')await projects.click();
    await expect(scroller).toHaveCount(1);expect(await scroller.evaluate(el=>el.clientHeight)).toBeGreaterThan(24);
    for(const selector of ['.monitor-dock-content','.packet-detail-content','.packet-detail-panel:not([hidden])'])await expect.poll(()=>dock.locator(selector).evaluate(el=>el.scrollHeight-el.clientHeight)).toBeLessThanOrEqual(1);
    await expect(dock.getByRole('button',{name:'在实验室中分析'})).toBeVisible();
    await expect.poll(()=>dock.locator('.packet-context').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const toolbarY=(await dock.locator('.packet-detail-toolbar').boundingBox())!.y;await scroller.evaluate(el=>{el.scrollTop=0;});await scroller.hover();await page.mouse.wheel(0,420);await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
    const saved=await scroller.evaluate(el=>el.scrollTop);expect((await dock.locator('.packet-detail-toolbar').boundingBox())!.y).toBe(toolbarY);
    await hex.click();await expect(dock.getByRole('textbox',{name:'报文原始 Hex',exact:true})).toHaveAttribute('aria-readonly','true');await expect(scroller).toHaveCount(1);
    await header.click();await expect(dock.getByRole('textbox',{name:'报文消息头',exact:true})).toBeVisible();await message.click();await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeCloseTo(saved,0);
    await scroller.evaluate(el=>{el.scrollTop=el.scrollHeight;});await scroller.hover();await page.mouse.wheel(0,700);await expect.poll(()=>dock.locator('.monitor-dock-content').evaluate(el=>el.scrollTop)).toBe(0);expect(await page.locator('.project-main').evaluate(el=>el.scrollTop)).toBe(0);
    await scroller.evaluate(el=>{el.scrollTop=0;});await page.screenshot({animations:'disabled',path:`artifacts/ui/packet-inspector-${mode}-${width}.png`});
   }
  }
  expect(packetReads).toBe(1);const dockedHeight=await scroller.evaluate(el=>el.clientHeight);await dock.getByRole('button',{name:'最大化终端工具窗',exact:true}).click();await expect.poll(()=>scroller.evaluate(el=>el.clientHeight)).toBeGreaterThan(dockedHeight);await dock.getByRole('button',{name:'还原终端工具窗',exact:true}).click();
  await header.click();await dock.getByRole('button',{name:'关闭终端工具窗',exact:true}).click();await page.getByRole('button',{name:'报文详情',exact:true}).click();await expect(header).toHaveAttribute('aria-selected','true');await expect(dock.getByRole('textbox',{name:'报文消息头',exact:true})).toBeVisible();
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'packet-inspector-stop',projectIds:[project.summary.id]});}
});

test('first terminal selection keeps the workspace shell and table geometry while its own packets load',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(`terminal-switch-${Date.now()}`);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
 const config=structuredClone(initialProject);config.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};config.profile.server.port=7626;config.profile.groups=[{...config.profile.groups[2],count:40}];config.profile.rampUp='0s';config.execution.duration={mode:'continuous'};
 const project=await rpc(page,'projectCreate',{name:'终端首次切换验收',description:'',config});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'terminal-switch-start',projects:[{projectId:project.summary.id,revision:1}]});const runId=started.members[0].runId;
 let release=()=>{};const gate=new Promise<void>(resolve=>{release=resolve;});
 try{
  await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+4');await theme(page,'dark');
  await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.filter((terminal:any)=>terminal.state==='online').length).toBe(40);
  const terminals=(await rpc(page,'runMonitor',{runId})).snapshot.terminals,target=terminals[21];
  const traffic=page.getByRole('region',{name:'所选终端实时收发',exact:true}),table=traffic.getByRole('region',{name:'终端收发列表',exact:true});
  await expect(traffic.getByRole('link',{name:/^查看报文 /}).first()).toBeVisible();
  await page.evaluate(()=>{(window as any).__terminalSwitchNodes=['.monitor-terminal-session','.monitor-main-tabs','.monitor-traffic-table'].map(selector=>document.querySelector(selector));});const before=await table.boundingBox();
  await page.route('**/api/v1/rpc',async route=>{
   const call=route.request().postDataJSON();if(call.operation!=='runPackets'||call.input.runId!==runId||call.input.query.terminalId!==target.id){await route.continue();return;}
   const response=await route.fetch();await gate;await route.fulfill({response});
  });
  await page.getByRole('button',{name:'下一页终端',exact:true}).click();await page.getByRole('link',{name:`查看终端 ${target.phoneNumber}`,exact:true}).click();
  await expect(page.getByRole('heading',{name:target.phoneNumber,exact:true})).toBeVisible();
  expect(await page.evaluate(()=>(window as any).__terminalSwitchNodes.every((node:Element,index:number)=>node===document.querySelector(['.monitor-terminal-session','.monitor-main-tabs','.monitor-traffic-table'][index])))).toBe(true);
  await expect(traffic).toHaveAttribute('aria-busy','true');await expect(traffic.locator('.monitor-loading-row')).toHaveCount(30);await expect(traffic.getByRole('link',{name:/^查看报文 /})).toHaveCount(0);
  const loading=await table.boundingBox();expect(Math.abs(loading!.height-before!.height)).toBeLessThanOrEqual(1);expect(Math.abs(loading!.width-before!.width)).toBeLessThanOrEqual(1);
  expect(await traffic.locator('.skeleton').first().evaluate(element=>getComputedStyle(element).animationName)).toBe('none');await page.screenshot({animations:'disabled',path:'artifacts/ui/terminal-switch-loading-dark.png'});
  // Switching away during the delayed first read must not reveal the old result later.
  await page.getByRole('link',{name:`查看终端 ${terminals[22].phoneNumber}`,exact:true}).click();await expect(page.getByRole('heading',{name:terminals[22].phoneNumber,exact:true})).toBeVisible();
  await expect(traffic.getByRole('link',{name:/^查看报文 /}).first()).toBeVisible();
  const delayedResponse=page.waitForResponse(response=>response.url().endsWith('/api/v1/rpc')&&response.request().postDataJSON()?.operation==='runPackets'&&response.request().postDataJSON()?.input.query.terminalId===target.id);release();await delayedResponse;await page.waitForTimeout(100);
  await expect(page.getByRole('heading',{name:terminals[22].phoneNumber,exact:true})).toBeVisible();
  const currentPackets=await rpc(page,'runPackets',{runId,query:{terminalId:terminals[22].id,from:null,until:null,before:null,limit:100}}),currentIds=new Set(currentPackets.entries.map((entry:any)=>`查看报文 ${entry.id}`));
  expect((await traffic.getByRole('link',{name:/^查看报文 /}).evaluateAll(links=>links.map(link=>link.getAttribute('aria-label')))).every(label=>currentIds.has(label))).toBe(true);
  await page.getByRole('link',{name:`查看终端 ${target.phoneNumber}`,exact:true}).click();await expect(traffic).toHaveAttribute('aria-busy','false');await expect(traffic.getByRole('link',{name:/^查看报文 /}).first()).toBeVisible();
  await expect(traffic.locator('.monitor-loading-row')).toHaveCount(0);await expect(page.getByRole('heading',{name:target.phoneNumber,exact:true})).toBeVisible();
  for(const mode of ['dark','light'] as const){await theme(page,mode);await page.screenshot({animations:'disabled',path:`artifacts/ui/terminal-switch-loaded-${mode}.png`});}
 }finally{release();await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'terminal-switch-stop',projectIds:[project.summary.id]});}
});

test('known terminal totals use ellipses and boundary links while packet cursor paging stays unchanged',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(`pagination-${Date.now()}`);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
 const config=structuredClone(initialProject);config.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};config.profile.server.port=7626;config.profile.groups=[{...config.profile.groups[2],count:200,range:{...config.profile.groups[2].range,end:'00000000015800000200'}}];config.profile.rampUp='0s';config.execution.duration={mode:'continuous'};
 const project=await rpc(page,'projectCreate',{name:'省略页码验收',description:'',config});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'pagination-start',projects:[{projectId:project.summary.id,revision:1}]});const runId=started.members[0].runId;
 try{
  await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+4');
  const pagination=page.getByRole('navigation',{name:'模拟终端分页',exact:true}),packets=page.getByRole('navigation',{name:'历史报文分页',exact:true});
  await expect(pagination.getByRole('button',{name:'第 10 页',exact:true})).toBeVisible();await expect(pagination.locator('.pagination__ellipsis')).toHaveCount(1);
  await expect(pagination.getByRole('button',{name:'上一页终端',exact:true})).toBeDisabled();await expect(packets.locator('.pagination__ellipsis')).toHaveCount(0);await expect(packets.getByRole('button',{name:/^第 \d+ 页$/})).toHaveCount(1);
  await pagination.getByRole('button',{name:'第 10 页',exact:true}).click();await expect(pagination.getByRole('button',{name:'下一页终端',exact:true})).toBeDisabled();await expect(pagination.getByRole('button',{name:'第 10 页',exact:true})).toHaveAttribute('aria-current','page');
  await expect(page.getByRole('link',{name:'查看终端 00000000015800000181',exact:true})).toBeVisible();
  await pagination.getByRole('button',{name:'第 1 页',exact:true}).click();await pagination.getByRole('button',{name:'第 3 页',exact:true}).click();await pagination.getByRole('button',{name:'下一页终端',exact:true}).click();await pagination.getByRole('button',{name:'下一页终端',exact:true}).click();
  await expect(pagination.locator('.pagination__ellipsis')).toHaveCount(2);await expect(pagination.getByRole('button',{name:'第 5 页',exact:true})).toHaveAttribute('aria-current','page');await expect(page.getByRole('link',{name:'查看终端 00000000015800000081',exact:true})).toBeVisible();
  const tops=await pagination.locator('.pagination__item').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().top));expect(Math.max(...tops)-Math.min(...tops)).toBeLessThanOrEqual(4);
  for(const mode of ['dark','light'] as const){await theme(page,mode);await page.screenshot({animations:'disabled',path:`artifacts/ui/pagination-ellipsis-${mode}.png`});}
  const resize=page.getByRole('separator',{name:'终端列表宽度',exact:true});await resize.focus();for(let i=0;i<5;i++)await resize.press('ArrowLeft');await expect(resize).toHaveAttribute('aria-valuenow','230');await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'pagination-stop',projectIds:[project.summary.id]});}
});

test('terminal pages preserve selection, ignore late pages and stop polling when hidden',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(`terminal-pages-${Date.now()}`);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
 const config=structuredClone(initialProject);config.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};config.profile.server.port=7626;config.profile.groups=[{...config.profile.groups[2],count:60,range:{...config.profile.groups[2].range,end:'00000000015800000060'}}];config.profile.rampUp='0s';config.execution.duration={mode:'continuous'};
 const project=await rpc(page,'projectCreate',{name:'终端分页连续性',description:'',config});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'terminal-pages-start',projects:[{projectId:project.summary.id,revision:1}]});const runId=started.members[0].runId;
 let release=()=>{};const gate=new Promise<void>(resolve=>{release=resolve;});let delay=true,delayed=false;
 const reads:Record<string,number>={};const summaries:boolean[]=[];const lengths:number[]=[];
 await page.route('**/api/v1/rpc',async route=>{
  const call=route.request().postDataJSON();reads[call.operation]=(reads[call.operation]??0)+1;
  if(call.operation==='runMonitor')summaries.push(call.input.summaryOnly===true);
  if(call.operation!=='runTerminals'||call.input.runId!==runId){await route.continue();return;}
  const response=await route.fetch();const body=await response.json();lengths.push(body.entries.length);
  if(delay&&call.input.query.offset===20){delay=false;delayed=true;await gate;}
  await route.fulfill({response,json:body});
 });
 try{
  await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+4');
  const table=page.locator('.terminal-state-table'),pagination=page.getByRole('navigation',{name:'模拟终端分页',exact:true});
  const first='00000000015800000001';await expect(page.getByRole('heading',{name:first,exact:true})).toBeVisible();await expect(table.locator('tbody tr')).toHaveCount(20);
  await page.evaluate(()=>{(window as any).__pagedSession=document.querySelector('.monitor-terminal-session');});
  await pagination.getByRole('button',{name:'第 2 页',exact:true}).click();await expect.poll(()=>delayed).toBe(true);
  await pagination.getByRole('button',{name:'第 3 页',exact:true}).click();await expect(page.getByRole('link',{name:'查看终端 00000000015800000041',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:first,exact:true})).toBeVisible();
  const returned=page.waitForResponse(response=>response.url().endsWith('/api/v1/rpc')&&response.request().postDataJSON()?.operation==='runTerminals'&&response.request().postDataJSON()?.input.query.offset===20);release();await returned;
  await expect(table).toHaveAttribute('aria-busy','false');await expect(pagination.getByRole('button',{name:'第 3 页',exact:true})).toHaveAttribute('aria-current','page');await expect(page.getByRole('link',{name:'查看终端 00000000015800000021',exact:true})).toHaveCount(0);
  const search=page.getByRole('searchbox',{name:'筛选实际终端',exact:true});await search.fill('00000000015800000045');await expect(table.locator('tbody tr')).toHaveCount(1);await expect(page.getByRole('heading',{name:'00000000015800000045',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>(window as any).__pagedSession===document.querySelector('.monitor-terminal-session'))).toBe(true);
  await page.getByRole('link',{name:'查看终端 00000000015800000045',exact:true}).click();
  await page.getByRole('button',{name:'清空终端筛选',exact:true}).click();await expect(table.locator('tbody tr')).toHaveCount(20);await expect(page.getByRole('heading',{name:'00000000015800000045',exact:true})).toBeVisible();
  expect(lengths.length).toBeGreaterThan(3);expect(lengths.every(count=>count<=20)).toBe(true);expect(summaries.length).toBeGreaterThan(0);expect(summaries.every(Boolean)).toBe(true);
  await page.keyboard.press('Alt+1');await expect(page.locator('.monitor-terminal-session')).toHaveCount(0);await page.waitForTimeout(200);const hiddenPages=reads.runTerminals,hiddenSummaries=reads.runMonitor;await page.waitForTimeout(1200);expect(reads.runTerminals).toBe(hiddenPages);expect(reads.runMonitor).toBe(hiddenSummaries);
 }finally{release();await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'terminal-pages-stop',projectIds:[project.summary.id]});}
});
