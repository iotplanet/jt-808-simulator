import {test,expect,type Locator,type Page} from '@playwright/test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {initialProject} from '../../packages/workbench/src/project-state';
import {codecTemplates,createCodecTemplate} from '../../packages/workbench/src/codec-templates';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {createSocket} from 'node:dgram';
const origin='http://127.0.0.1:1426';
async function rpc(page:Page,operation:string,input:unknown){const r=await page.request.post('/api/v1/rpc',{headers:{Origin:origin},data:{operation,input}});expect(r.ok(),await r.text()).toBeTruthy();return r.json();}
async function register(page:Page,name:string){await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(name);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();}
async function choose(page:Page,label:string,value:string){
 const radioGroup=page.getByRole('radiogroup',{name:label});
 if(await radioGroup.count()){
  const radio=radioGroup.getByRole('radio').and(radioGroup.locator(`[value=${JSON.stringify(value)}]`));
  await radio.locator('xpath=ancestor::*[@data-slot="radio"]').locator('[data-slot="radio-content"]').click();await expect(radio).toBeChecked();return;
 }
 await page.locator(`button[aria-label=${JSON.stringify(label)}]`).click();const list=label==='主题'?page.getByRole('menu',{name:'主题',exact:true}):page.getByRole('listbox');if(label==='主题')await list.getByRole('menuitemradio',{name:({dark:'月之暗面',light:'月之亮面',system:'随光而行'} as Record<string,string>)[value],exact:true}).click();else await list.locator(`[data-value=${JSON.stringify(value)}]`).click();await expect(list).toHaveCount(0);}
async function projectAction(page:Page,name:string){await page.getByRole('button',{name:'更多项目操作',exact:true}).click();await page.getByRole('menuitem',{name,exact:true}).click();await expect(page.getByRole('menu',{name:'更多项目操作',exact:true})).toHaveCount(0);}
async function chooseDurationUnit(page:Page,label:string,unit:string){await page.getByRole('button',{name:`${label}单位`,exact:true}).click();const menu=page.getByRole('menu',{name:`${label}单位`,exact:true});await menu.locator(`[data-value=${JSON.stringify(unit)}]`).click();await expect(menu).toHaveCount(0);}
async function revisionAction(page:Page,name:string){await page.getByRole('button',{name:'修订与兼容导出',exact:true}).click();await page.getByRole('menuitem',{name,exact:true}).click();await expect(page.getByRole('menu',{name:'修订与兼容导出',exact:true})).toHaveCount(0);}
async function accountAction(page:Page,name:string){await page.locator('.account-name-button').click();await page.getByRole('menuitem',{name,exact:true}).click();}
async function openResourceInspector(page:Page,tab:'历史版本'|'项目引用'='历史版本'){await page.getByRole('button',{name:'查看版本与项目引用',exact:true}).click();const drawer=page.getByRole('dialog',{name:'版本与项目引用',exact:true});await expect(drawer).toBeVisible();await drawer.getByRole('tab',{name:tab,exact:true}).click();return drawer;}
async function runDetails(page:Page,tab='运行摘要'){
 const drawer=page.getByRole('dialog',{name:'运行详情',exact:true});
 if(!await drawer.count())await page.getByRole('button',{name:'运行详情',exact:true}).click();
 await drawer.getByRole('tab',{name:tab,exact:true}).click();return drawer;
}
async function closeRunDetails(page:Page){await page.getByRole('button',{name:'关闭运行详情',exact:true}).click();await expect(page.getByRole('dialog',{name:'运行详情',exact:true})).toHaveCount(0);}
async function packetDetails(page:Page){await page.getByRole('link',{name:/^查看报文 /}).first().click();}
async function closeResourceInspector(page:Page){await page.getByRole('button',{name:'关闭版本与项目引用',exact:true}).click();await expect(page.getByRole('dialog',{name:'版本与项目引用',exact:true})).toHaveCount(0);}
async function stopProject(page:Page){const stop=page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:'停止',exact:true});if(await stop.count())await stop.click();else await projectAction(page,'停止');}
async function setChecked(page:Page,label:string,checked=true){const input=page.getByRole('checkbox',{name:label,exact:true});if(await input.isChecked()!==checked)await page.locator('[data-slot=checkbox]').filter({has:input}).locator('[data-slot=checkbox-content]').click();await expect(input).toBeChecked({checked});}
async function projectSceneInfo(page:Page){await page.getByRole('button',{name:'场景资源信息',exact:true}).click();const drawer=page.getByRole('dialog',{name:'场景资源信息',exact:true});await expect(drawer).toBeVisible();return drawer;}
async function expectProjectScenePath(page:Page,path:string){const drawer=await projectSceneInfo(page);await expect(drawer.getByLabel('场景资源路径',{exact:true})).toHaveValue(path);await drawer.getByRole('button',{name:'关闭场景资源信息',exact:true}).click();await expect(drawer).toHaveCount(0);}
async function editProjectScenePath(page:Page,path:string){const drawer=await projectSceneInfo(page);await drawer.getByLabel('场景资源路径',{exact:true}).fill(path);await drawer.getByRole('button',{name:'关闭场景资源信息',exact:true}).click();await expect(drawer).toHaveCount(0);}
async function sceneSource(page:Page,label='场景资源原文'){await page.getByRole('tablist',{name:`${label}编辑方式`,exact:true}).getByRole('tab',{name:'JSON 源码',exact:true}).click();return page.getByLabel(label,{exact:true});}
async function dragScenarioStep(page:Page,id:string,target:Locator,edge:'before'|'after'|'inside'='inside'){
 const handle=page.getByLabel(`拖动步骤 ${id}`,{exact:true});await handle.scrollIntoViewIfNeeded();
 const source=await handle.boundingBox();expect(source).not.toBeNull();
 await page.mouse.move(source!.x+source!.width/2,source!.y+source!.height/2);await page.mouse.down();
 try{
  await page.mouse.move(source!.x+source!.width/2+8,source!.y+source!.height/2);
  await expect(page.locator('.scenario-drag-preview')).toBeVisible();
  await target.scrollIntoViewIfNeeded();const destination=await target.boundingBox();expect(destination).not.toBeNull();
  await page.mouse.move(destination!.x+destination!.width/2,destination!.y+destination!.height*(edge==='before'?.25:edge==='after'?.75:.5),{steps:12});
  await expect(target).toHaveClass(new RegExp(edge==='inside'?'is-drop-target':`is-drop-${edge}`));
 }finally{await page.mouse.up();}
 await expect(page.locator('.scenario-drag-preview')).toHaveCount(0);
}
async function expectFit(page:Page){const layout=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth,overflow:Array.from(document.querySelectorAll('body *')).map(el=>({tag:el.tagName,cls:el.className,right:el.getBoundingClientRect().right,width:el.getBoundingClientRect().width})).filter(el=>el.width>0&&el.right>innerWidth+2).slice(0,12)}));expect(layout.width,JSON.stringify(layout)).toBeLessThanOrEqual(layout.viewport);}
// Keep load fixtures independent of the small new-project defaults.
function config(counts=[30,30,40]){const c=structuredClone(initialProject);c.profile.groups.forEach((group,i)=>{group.count=counts[i];});c.profile.server.port=7626;c.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};c.profile.rampUp='0s';c.profile.groups[1].server={transport:'udp'};c.execution.duration={mode:'continuous'};return c;}
test('real mixed three-edition 100 terminals across two projects, bounded monitor, drafts and independent project controls',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await register(page,`a-${Date.now()}`);
 const a=await rpc(page,'projectCreate',{name:'混合主项目',description:'真实 TCP / UDP mock',config:config([29,29,39])});
 const other=config([1,1,1]);other.profile.groups=other.profile.groups.map((g,i)=>({...g,range:{start:i===2?'00000000025800000001':i===1?'023900000001':'023800000001',end:i===2?'00000000025800000040':i===1?'023900000030':'023800000030'}}));
 const b=await rpc(page,'projectCreate',{name:'独立项目 B',description:'',config:other});
 await page.getByRole('treeitem',{name:'混合主项目'}).click();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();
 await page.getByRole('button',{name:'编辑分组 3',exact:true}).click();await page.getByLabel('分组 3 起始号码',{exact:true}).fill('00000000015800000001');await page.getByLabel('公共主机').fill('draft.example.test');
 await page.getByRole('treeitem',{name:'独立项目 B'}).click();await page.getByRole('treeitem',{name:/混合主项目/}).click();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await expect(page.getByLabel('公共主机')).toHaveValue('draft.example.test');
 await page.getByRole('button',{name:'启动已保存修订',exact:true}).click();await expect(page.getByRole('heading',{name:'终端监控',exact:true})).toBeVisible();
 const run=await expect.poll(async()=>{const p=await rpc(page,'projectGet',{projectId:a.summary.id});return p.summary.activeRun?.id;}).not.toBeUndefined();
 const active=(await rpc(page,'projectGet',{projectId:a.summary.id})).summary.activeRun.id;
 await expect.poll(async()=>{const m=await rpc(page,'runMonitor',{runId:active});return m.snapshot.terminals.filter((t:any)=>t.state==='online').length;}).toBe(97);
 await expect(page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:'停止',exact:true})).toHaveClass(/(?:^|\s)button--danger(?:\s|$)/);
 await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(20);
 await packetDetails(page);await page.getByRole('tablist',{name:'报文详情内容',exact:true}).getByRole('tab',{name:'原始 Hex',exact:true}).click();await expect(page.getByRole('textbox',{name:'报文原始 Hex',exact:true})).toBeVisible();
 const editTimings:number[]=[];const timings=[];for(let i=0;i<5;i++){const start=Date.now();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await expect(page.getByLabel('公共主机')).toHaveValue('draft.example.test');timings.push(Date.now()-start);const editStart=Date.now();await page.getByLabel('公共主机').fill(`draft-${i}.example.test`);await expect(page.getByLabel('公共主机')).toHaveValue(`draft-${i}.example.test`);editTimings.push(Date.now()-editStart);await page.getByLabel('公共主机').fill('draft.example.test');await page.locator('.current-project').getByRole('button',{name:'终端监控',exact:true}).click();}
 await page.getByLabel('筛选实际终端').fill('00000000015800000001');await page.getByRole('link',{name:'查看终端 00000000015800000001',exact:true}).click();await expect(page.getByRole('heading',{name:'00000000015800000001',exact:true})).toBeVisible();
 for(const theme of ['dark','light']){await choose(page,'主题',theme);await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-monitor.png`});}
 await page.getByRole('treeitem',{name:'独立项目 B'}).click();await expect(page.getByText('独立项目 B',{exact:true}).first()).toBeVisible();expect((await rpc(page,'runGet',{runId:active})).lifecycle).toBe('running');
 const startB=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'start-b',projects:[{projectId:b.summary.id,revision:1}]});expect(startB.members[0].runId).toBeTruthy();
 await expect.poll(async()=>(await rpc(page,'dashboard',{})).live.online).toBe(100);
 await page.getByRole('treeitem',{name:'混合主项目'}).click();const stopStart=Date.now();await stopProject(page);await expect(page.getByRole('status').filter({hasText:'停止意图已提交'})).toBeVisible();const stopAcceptedMs=Date.now()-stopStart;await expect.poll(async()=>(await rpc(page,'runGet',{runId:active})).lifecycle).toBe('finished');expect((await rpc(page,'runGet',{runId:startB.members[0].runId})).lifecycle).toBe('running');
 await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'stop-b',projectIds:[b.summary.id]});
 await mkdir('artifacts/validation',{recursive:true});await writeFile('artifacts/validation/project-ui-timing.json',JSON.stringify({at:new Date().toISOString(),terminals:97,peakAcrossProjects:100,transport:['tcp','udp'],versions:['2011','2013','2019'],configurationSwitchMs:timings,editingMs:editTimings,stopAcceptedMs,terminalRows:20,packetPageLimit:30,errors},null,2));expect(errors).toEqual([]);
});
test('revision conflicts keep the draft, exports round-trip exact resources, logout isolates the next account',async({page})=>{
 await register(page,`owner-${Date.now()}`);const c=config();c.resources['scenes/exact.json']='{"formatVersion":1,"name":"exact","variables":{"seed":18446744073709551615},"steps":[]}';
 const a=await rpc(page,'projectCreate',{name:'我的项目',description:'',config:c});await page.getByRole('treeitem',{name:'我的项目'}).click();await page.getByLabel('编辑项目名称').fill('不能丢失的草稿');
 await rpc(page,'projectSave',{projectId:a.summary.id,expectedRevision:1,name:'另一个窗口已保存',description:'',config:c});await page.getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('alert')).toContainText('配置或操作发生冲突');await expect(page.getByLabel('编辑项目名称')).toHaveValue('不能丢失的草稿');
 const download=page.waitForEvent('download');await projectAction(page,'导出项目');const document=JSON.parse(await readFile((await (await download).path())!,'utf8'));expect(document.config.profile.groups[2].range.start).toBe('00000000015800000001');expect(document.config.resources['scenes/exact.json']).toContain('18446744073709551615');expect(document).not.toHaveProperty('ownerId');
 const imported=await rpc(page,'projectImport',{name:'复导入',content:JSON.stringify(document),resources:{},profile:null});expect(imported.project.summary.activeRun).toBeNull();expect(imported.project.summary.autoRunOnHostStart).toBe(false);
 await accountAction(page,'退出登录');await register(page,`other-${Date.now()}`);await expect(page.getByRole('treeitem')).toHaveCount(0);await expect(page.getByLabel('项目资源管理器')).not.toContainText('我的项目');
});

test('shared account UI changes password, expires other sessions and keeps running projects',async({browser,page})=>{
 const username=`sessions-${Date.now()}`;await register(page,username);
 const c=config();c.profile.groups=c.profile.groups.map(g=>({...g,count:1,range:{start:g.range.start,end:g.range.start}}));
 const project=await rpc(page,'projectCreate',{name:'会话退出不停止',description:'',config:c});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'keep-running',projects:[{projectId:project.summary.id,revision:1}]});
 const second=await browser.newContext({locale:'zh-CN'});const peer=await second.newPage();await peer.goto(origin);await peer.getByLabel('用户名',{exact:true}).fill(username);await peer.getByLabel('密码',{exact:true}).fill('test-password');await peer.getByRole('button',{name:'登录工作台',exact:true}).click();await expect(peer.getByRole('treeitem',{name:'会话退出不停止'})).toBeVisible();
 await accountAction(page,'修改密码');await page.getByLabel('当前密码',{exact:true}).fill('test-password');await page.getByLabel('新密码',{exact:true}).fill('next-password');await page.getByRole('button',{name:'修改并重新登录',exact:true}).click();await expect(page.getByRole('button',{name:'登录工作台',exact:true})).toBeVisible();await expect(peer.getByRole('button',{name:'登录工作台',exact:true})).toBeVisible();
 await page.getByLabel('用户名',{exact:true}).fill(username);await page.getByLabel('密码',{exact:true}).fill('next-password');await page.getByRole('button',{name:'登录工作台',exact:true}).click();await expect(page.getByRole('treeitem',{name:'会话退出不停止'})).toBeVisible();expect((await rpc(page,'runGet',{runId:started.members[0].runId})).lifecycle).toBe('running');
 await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'stop-after-password',projectIds:[project.summary.id]});await second.close();
});

test('UI creates, copies and controls projects as a group; active delete is rejected',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await register(page,`crud-${Date.now()}`);await page.getByLabel('新建项目',{exact:true}).click();await page.getByLabel('项目名称',{exact:true}).fill('界面创建');await page.getByRole('button',{name:'创建项目',exact:true}).click();await expect(page.getByRole('heading',{name:'终端配置',exact:true})).toBeVisible();await page.keyboard.press('Alt+1');await expect(page.getByLabel('编辑项目名称')).toHaveValue('界面创建');
 await page.locator('.current-project').getByRole('button',{name:'项目概览',exact:true}).click();await projectAction(page,'复制项目');await page.getByLabel('项目名称',{exact:true}).fill('界面副本');await page.getByRole('button',{name:'创建副本',exact:true}).click();await expect(page.getByRole('treeitem',{name:'界面副本'})).toBeVisible();
 const projects=await rpc(page,'projectList',{offset:0,limit:50});
 for(const project of projects){
  const created=await rpc(page,'projectGet',{projectId:project.id});
  expect(created.revision.config.profile.groups.map((g:any)=>g.count)).toEqual([1,1,1]);
  expect(created.summary.autoRunOnHostStart).toBe(false);expect(created.summary.activeRun).toBeNull();
 }
 for(const [i,p]of projects.entries()){const c=config();c.profile.groups=[{name:'single',version:'2019',range:{start:`0000000000000000000${i+1}`,end:`0000000000000000000${i+1}`},count:1}];await rpc(page,'projectSave',{projectId:p.id,expectedRevision:1,name:p.name,description:'',config:c});}
 await expect(page.getByRole('treeitem',{name:'界面创建',exact:true}).locator('.project-tree-state')).toHaveAttribute('title',/已保存配置 r2/);
 for(const p of projects)await setChecked(page,`选中项目 ${p.name}`);
 await projectAction(page,'预检选中项目');await expect(page.locator('.project-bottom').filter({hasText:'运行预检'})).toBeVisible();
 await expect(page.getByRole('toolbar',{name:'项目操作',exact:true})).toContainText('启动 2 个项目');await page.getByRole('button',{name:'启动已保存修订',exact:true}).click();await expect(page.getByRole('heading',{name:'终端监控',exact:true})).toBeVisible();await expect(page.getByRole('toolbar',{name:'项目操作',exact:true})).toContainText('停止 2 个项目');
 const active=(await rpc(page,'projectList',{offset:0,limit:50}));expect(active.every((p:any)=>p.activeRun)).toBe(true);
 await page.locator('.current-project').getByRole('button',{name:'项目概览',exact:true}).click();await projectAction(page,'删除项目…');await expect(page.getByRole('dialog',{name:'项目操作',exact:true})).toBeVisible();await page.getByRole('button',{name:'删除项目',exact:true}).click();await expect(page.getByRole('alert')).toContainText('配置或操作冲突');await page.getByRole('dialog',{name:'项目操作',exact:true}).getByRole('button',{name:'取消',exact:true}).filter({hasText:'取消'}).click();
 await stopProject(page);await expect.poll(async()=>(await rpc(page,'projectList',{offset:0,limit:50})).filter((p:any)=>p.activeRun).length).toBe(0);expect(errors).toEqual([]);
 await projectAction(page,'删除项目…');await expect(page.getByRole('dialog',{name:'项目操作',exact:true})).toBeVisible();await page.getByRole('button',{name:'删除项目',exact:true}).click();await expect(page.getByRole('treeitem')).toHaveCount(1);
});

test('closed registration uses the common login layout and a foreign tab cannot fill the old account cache',async({page,context})=>{
 await page.route('**/api/v1/initialization',route=>route.fulfill({json:{registrationOpen:false,legacy:'empty'}}));await page.goto('/');await expect(page.getByText('注册由执行端关闭。',{exact:false})).toBeVisible();await expect(page.getByRole('button',{name:'注册账号',exact:true})).toHaveCount(0);await page.unroute('**/api/v1/initialization');
 const owner=`tabs-a-${Date.now()}`;await register(page,owner);const p=await rpc(page,'projectCreate',{name:'A 私有项目',description:'',config:config()});await expect(page.getByRole('treeitem',{name:'A 私有项目'})).toBeVisible();
 const tab=await context.newPage();await tab.goto(origin);await expect(tab.getByRole('treeitem',{name:'A 私有项目'})).toBeVisible();const replacement=`tabs-b-${Date.now()}`;await tab.request.post('/api/v1/account/register',{headers:{Origin:origin},data:{username:replacement,password:'test-password'}});await tab.request.post('/api/v1/session',{headers:{Origin:origin},data:{username:replacement,password:'test-password'}});
 // The next workspace poll must reject the replacement account's cookie.
 await expect(page.getByRole('button',{name:'登录工作台',exact:true})).toBeVisible();await expect(page.getByRole('treeitem')).toHaveCount(0);await tab.close();
});

test('project editors retain invalid inputs and frozen revisions; keyboard and narrow layout work',async({page})=>{
 await register(page,`editors-${Date.now()}`);
 const c=config();c.profile.groups=[{...c.profile.groups[2],count:1}];c.resources={'scenarios/main.json':await readFile('examples/scenarios/register-location.json','utf8')};c.profile.scenario='scenarios/main.json';
 const a=await rpc(page,'projectCreate',{name:'编辑器 A',description:'',config:c});
 const b=await rpc(page,'projectCreate',{name:'编辑器 B',description:'',config:c});
 await page.getByRole('treeitem',{name:'编辑器 A'}).click();
 await page.keyboard.press('Alt+2');await expect(page.getByLabel('公共主机')).toBeVisible();
 await page.getByRole('tab',{name:'连接与生成',exact:true}).click();await page.getByRole('tablist',{name:'连接与生成编辑方式',exact:true}).getByRole('tab',{name:'JSON 高级编辑',exact:true}).click();await page.getByLabel('连接限制 JSON',{exact:true}).fill('{ invalid draft');
 await page.getByRole('treeitem',{name:'编辑器 B'}).click();await page.getByRole('treeitem',{name:'编辑器 A'}).click();await page.keyboard.press('Alt+2');await page.getByRole('tab',{name:'连接与生成',exact:true}).click();await expect(page.getByLabel('连接限制 JSON',{exact:true})).toHaveText('{ invalid draft');
 await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('alert')).toContainText('连接与生成有未完成或无效的输入');await page.getByLabel('连接限制 JSON',{exact:true}).fill('{}');
 await page.keyboard.press('Alt+3');await (await sceneSource(page)).fill('{ incomplete scene');await page.keyboard.press('Alt+6');
 await expect(page.locator('.current-project').getByRole('button',{name:'报文工作台'})).toHaveCount(0);
 await expect((await sceneSource(page))).toHaveText('{ incomplete scene');
 await page.getByRole('treeitem',{name:'编辑器 B'}).click();
 await page.getByRole('treeitem',{name:'编辑器 A'}).click();
 await page.keyboard.press('Alt+3');await expect((await sceneSource(page))).toHaveText('{ incomplete scene');
 await page.getByLabel('新建项目',{exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await expect(page.getByLabel('项目名称',{exact:true})).toBeFocused();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
 // Save through another window/API; the current run must retain revision 1.
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'editor-freeze',projects:[{projectId:a.summary.id,revision:1}]});
 try{
 const changed=structuredClone(c);changed.profile.server.port=7630;changed.serverDefaults!.tcpPort=7630;await rpc(page,'projectSave',{projectId:a.summary.id,expectedRevision:1,name:'编辑器 A',description:'new revision',config:changed});
 await page.keyboard.press('Alt+1');await expect(page.locator('.project-context')).toContainText('活动 r1');await revisionAction(page,'对比最新修订与草稿');await page.getByLabel('服务器最新配置',{exact:true}).getByRole('textbox').press('ControlOrMeta+End');await page.getByLabel('本地草稿配置',{exact:true}).getByRole('textbox').press('ControlOrMeta+End');await expect(page.getByLabel('服务器最新配置',{exact:true})).toContainText('7630');await expect(page.getByLabel('本地草稿配置',{exact:true})).toContainText('7626');
 expect((await rpc(page,'runFrozen',{runId:started.members[0].runId})).profile.server.port).toBe(7626);
 await page.setViewportSize({width:800,height:720});await choose(page,'主题','system');await page.emulateMedia({colorScheme:'light'});await expect(page.locator('html')).toHaveAttribute('data-theme','light');await page.emulateMedia({colorScheme:'dark'});await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 await expectFit(page);await expect(page.getByRole('toolbar',{name:'项目操作',exact:true})).toBeInViewport();
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'stop-editor',projectIds:[a.summary.id]});}
});

test('oversized projects remain editable but cannot pass preflight or start',async({page})=>{
 await register(page,`capacity-${Date.now()}`);
 const c=config();c.profile.groups[0].range.end='013800000031';c.profile.groups[0].count=31;
 const p=await rpc(page,'projectCreate',{name:'超额项目',description:'',config:c});
 await page.getByRole('treeitem',{name:'超额项目',exact:true}).click();
 await projectAction(page,'预检');
 const message='本次申请 101 台终端，执行端上限为 100 台，当前可用 100 台';
 await expect(page.getByRole('alert').filter({hasText:message}).first()).toBeVisible();
 const rejected=page.waitForResponse(r=>r.url().endsWith('/api/v1/rpc')&&r.request().postDataJSON()?.operation==='projectsStart');
 await page.getByRole('button',{name:'启动已保存修订',exact:true}).click();
 const response=await rejected;
 expect(response.status()).toBe(429);expect(await response.json()).toMatchObject({code:'project.terminalCapacity',messageParams:{requested:'101',limit:'100',available:'100'}});
 const saved=await rpc(page,'projectGet',{projectId:p.summary.id});
 expect(saved.summary.activeRun).toBeNull();expect(saved.revision.config.profile.groups[0].count).toBe(31);
});

test('a saved ten-thousand-terminal project round-trips without allocating run slots',async({page})=>{
 await register(page,`large-config-${Date.now()}`);
 const c=config();c.profile.groups=[{...c.profile.groups[2],range:{start:'00000000015800000001',end:'00000000015800010000'},count:10000}];
 const p=await rpc(page,'projectCreate',{name:'旧版配置',description:'',config:c});
 const projectId=p.summary.id;
 await rpc(page,'projectSave',{projectId,expectedRevision:1,name:'已编辑',description:'',config:c});
 const {document}=await rpc(page,'projectExport',{projectId});
 expect(document.config.profile.groups).toEqual(c.profile.groups);
 const {project}=await rpc(page,'projectImport',{name:'重新导入',content:JSON.stringify(document),resources:{},profile:null});
 expect(project.revision.config.profile.groups).toEqual(c.profile.groups);
 expect(project.summary.activeRun).toBeNull();
 const small=await rpc(page,'projectCreate',{name:'可用额度',description:'',config:config()});
 const [preview]=await rpc(page,'projectsPreview',{projects:[{projectId:small.summary.id,revision:1}]});
 expect(preview.plan.totalTerminals).toBe(100);
});

test('group preflight rejection leaves every project stopped and shows no accepted members',async({page})=>{
 await register(page,`preflight-${Date.now()}`);const c=config();c.profile.groups=[{...c.profile.groups[2],count:1}];
 for(const name of ['重复号码 A','重复号码 B'])await rpc(page,'projectCreate',{name,description:'',config:c});
 await page.getByRole('treeitem',{name:'重复号码 A',exact:true}).click();
 for(const name of ['重复号码 A','重复号码 B'])await setChecked(page,`选中项目 ${name}`);
 await projectAction(page,'预检选中项目');await expect(page.getByRole('alert')).toBeVisible();
 await page.getByRole('button',{name:'启动已保存修订',exact:true}).click();await expect(page.getByRole('alert')).toBeVisible();
 expect((await rpc(page,'projectList',{offset:0,limit:50})).every((p:any)=>p.activeRun===null)).toBe(true);await expect(page.getByText(/^最近控制结果/)).toHaveCount(0);
});

test('terminal selection fences delayed bodies, pause freezes only display, and same phone projects stay scoped',async({page})=>{
 await register(page,`traffic-${Date.now()}`);const c=config();c.profile.groups=[{...c.profile.groups[2],count:2}];
 const a=await rpc(page,'projectCreate',{name:'TCP 实时',description:'',config:c});
 const udp=structuredClone(c);udp.profile.server={transport:'udp',host:'127.0.0.1',port:7627};udp.profile.groups[0].server={transport:'udp'};const b=await rpc(page,'projectCreate',{name:'UDP 同号',description:'',config:udp});
 const group=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'traffic-both',projects:[{projectId:a.summary.id,revision:1},{projectId:b.summary.id,revision:1}]});const aRun=group.members[0].runId;const bRun=group.members[1].runId;
 await page.getByRole('treeitem',{name:'TCP 实时'}).click();
 let delayed=false;let released=false;let release!:()=>void;const gate=new Promise<void>(resolve=>release=()=>{released=true;resolve();});
 await page.route('**/api/v1/rpc',async route=>{const call=route.request().postDataJSON();if(call.operation==='runPacket'&&!delayed){delayed=true;const response=await route.fetch();await gate;await route.fulfill({response});}else await route.continue();});
 await page.locator('.current-project').getByRole('button',{name:'终端监控',exact:true}).click();await packetDetails(page);await expect.poll(()=>delayed).toBe(true);
 await page.getByRole('link',{name:'查看终端 00000000015800000002',exact:true}).click();await expect(page.getByRole('heading',{name:'00000000015800000002',exact:true})).toBeVisible();await packetDetails(page);release();
 await page.getByRole('tablist',{name:'报文详情内容',exact:true}).getByRole('tab',{name:'原始 Hex',exact:true}).click();await expect(page.getByRole('textbox',{name:'报文原始 Hex',exact:true})).toBeVisible();await expect(page.locator('.monitor-traffic-table [data-selected="true"] .monitor-message')).toHaveCount(1);await expect(page.locator('.monitor-traffic-table .monitor-time-cell time').first()).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/);await page.waitForTimeout(150);await expect(page.getByRole('heading',{name:'00000000015800000002',exact:true})).toBeVisible();expect(released).toBe(true);
 await page.getByRole('button',{name:'暂停显示',exact:true}).click();const before=await page.getByLabel('终端收发列表').innerText();const sent=(await rpc(page,'runMonitor',{runId:aRun})).snapshot.metrics.total.traffic.sentMessages;
 await expect.poll(async()=>(await rpc(page,'runMonitor',{runId:aRun})).snapshot.metrics.total.traffic.sentMessages).toBeGreaterThan(sent);expect(await page.getByLabel('终端收发列表').innerText()).toBe(before);
 await page.getByRole('button',{name:'继续实时',exact:true}).click();await page.getByRole('button',{name:'时间筛选',exact:true}).click();const startPicker=page.locator('.monitor-date-picker').first();for(const [segment,value] of [['year','2026'],['month','11'],['day','01'],['hour','12'],['minute','00'],['second','00']]){const input=startPicker.locator(`[data-type="${segment}"]`);await input.click();await input.pressSequentially(value);}await expect(startPicker.locator('[data-type="year"]')).toHaveAttribute('aria-valuenow','2026');
 await page.getByRole('treeitem',{name:'UDP 同号'}).click();await page.locator('.current-project').getByRole('button',{name:'终端监控',exact:true}).click();const runDrawer=await runDetails(page);await expect(runDrawer).toContainText(bRun);await closeRunDetails(page);await packetDetails(page);await page.getByRole('tablist',{name:'报文详情内容',exact:true}).getByRole('tab',{name:'原始 Hex',exact:true}).click();await expect(page.getByRole('textbox',{name:'报文原始 Hex',exact:true})).toBeVisible();
 await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'stop-traffic',projectIds:[a.summary.id,b.summary.id]});
});

test('initialization claim UI imports real legacy files once into only the claiming account',async({page})=>{
 await register(page,`claim-${Date.now()}`);await page.getByRole('button',{name:'认领旧数据',exact:true}).click();await page.getByLabel('原部署共享密码',{exact:true}).fill('legacy-test-password');await page.getByRole('button',{name:'认领到当前账号',exact:true}).click();await expect(page.getByRole('treeitem')).toHaveCount(1);
 const projects=await rpc(page,'projectList',{offset:0,limit:50});expect(projects[0].activeRun).toBeNull();expect(projects[0].autoRunOnHostStart).toBe(false);const imported=await rpc(page,'projectGet',{projectId:projects[0].id});expect(imported.revision.config.profile.groups[2].range.start).toBe('00000000015800000001');
 await page.reload();await expect(page.getByRole('treeitem')).toHaveCount(1);await expect(page.getByRole('button',{name:'认领旧数据',exact:true})).toHaveCount(0);await accountAction(page,'退出登录');await register(page,`claim-other-${Date.now()}`);await expect(page.getByRole('treeitem')).toHaveCount(0);
});

test('CLI compatibility export downloads an actual mixed profile readable by the account-free CLI',async({page})=>{
 await register(page,`cli-export-${Date.now()}`);await rpc(page,'projectCreate',{name:'CLI 交换',description:'',config:config()});await page.getByRole('treeitem',{name:'CLI 交换'}).click();
 await revisionAction(page,'导出 CLI profile 与兼容提示');await expect(page.locator('.cli-export')).toContainText('--continuous');
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'下载 CLI profile',exact:true}).click();const file=await pending;const path=(await file.path())!;const profile=JSON.parse(await readFile(path,'utf8'));expect(profile.groups[2].range.start).toBe('00000000015800000001');
 const {stdout}=await promisify(execFile)('target/debug/jt808-simulator',['load','--profile',path,'--continuous','--dry-run']);const preview=JSON.parse(stdout);expect(preview.plan.totalTerminals).toBe(100);
});

test('anomaly navigation uses its terminal and time; retained gaps never invent packet details',async({page})=>{
 await register(page,`anomaly-ui-${Date.now()}`);const c=config();c.profile.groups=[{...c.profile.groups[2],count:2}];const p=await rpc(page,'projectCreate',{name:'异常定位',description:'',config:c});const group=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'anomaly-run',projects:[{projectId:p.summary.id,revision:1}]});const runId=group.members[0].runId;
 try{
 await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.length).toBe(2);
 const state=await rpc(page,'runMonitor',{runId});const terminalId=state.snapshot.terminals[1].id;
 // This UI contract fixture models already evicted evidence. Backend retention,
 // corruption and actual anomaly capture have separate Rust integration tests.
 await page.route('**/api/v1/rpc',async route=>{const call=route.request().postDataJSON();switch(call.operation){case 'runAnomalies':await route.fulfill({json:{entries:[{id:'retained-anomaly',terminalId,kind:'timeout',firstAt:'2026-11-04T01:02:03Z',lastAt:'2026-11-04T01:02:04Z',occurrences:2,retainedEvents:0,omittedEvents:4,truncated:true}],next:null,gaps:[]}});break;case 'runAnomaly':await route.fulfill({json:{state:'gap',reason:'anomalyRetention'}});break;case 'runPacket':await route.fulfill({json:{state:'gap',reason:'retention'}});break;default:await route.continue();}});
 await page.getByRole('treeitem',{name:'异常定位'}).click();await page.locator('.current-project').getByRole('button',{name:'终端监控',exact:true}).click();await packetDetails(page);await expect(page.getByRole('status').filter({hasText:'无法读取报文详情'})).toBeVisible();await expect(page.getByRole('textbox',{name:'报文原始 Hex',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'在实验室中分析'})).toHaveCount(0);
 await runDetails(page,'异常上下文');await page.getByRole('button',{name:terminalId,exact:true}).click();await expect(page.getByRole('heading',{name:'00000000015800000002',exact:true})).toBeVisible();await expect(page.locator('.monitor-date-picker').first().locator('[data-type="year"]')).toHaveAttribute('aria-valuenow','2026');await expect(page.getByRole('dialog',{name:'运行详情',exact:true})).toHaveCount(0);
 await runDetails(page,'异常上下文');await page.getByRole('button',{name:'查看前后文',exact:true}).click();await expect(page.locator('.monitor-data-notice[title="anomalyRetention"]')).toContainText('异常证据已按保留策略清理');await expect(page.getByText('已保留上下文',{exact:true})).toHaveCount(0);await closeRunDetails(page);
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'stop-anomaly',projectIds:[p.summary.id]});}
});

test('protocol lab opens all frames from a clipped anomaly preview with the matching terminal edition',async({page})=>{
 await register(page,'lab-anomaly-'+Date.now());
 const c=config([1,1,1]);
 const p=await rpc(page,'projectCreate',{name:'分包证据',description:'',config:c});
 const start=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'lab-evidence',projects:[{projectId:p.summary.id,revision:1}]});
 const runId=start.members[0].runId;
 try{
  await expect.poll(async()=>(await rpc(page,'runTerminals',{runId,query:{offset:0,limit:3}})).entries.length).toBe(3);
  const terminal=(await rpc(page,'runTerminals',{runId,query:{offset:0,limit:3}})).entries.find((t:any)=>t.version==='2013');
  const message={...createCodecTemplate('2013',0x0200),maxBodyBytesPerFrame:5};
  const {frames}=await rpc(page,'codecEncode',{message});expect(frames.length).toBeGreaterThan(4);
  const timestamp='2026-11-04T01:02:03Z';
  const summary={id:'anomaly',terminalId:terminal.id,kind:'timeout',firstAt:timestamp,lastAt:timestamp,occurrences:1,retainedEvents:1,omittedEvents:0,truncated:false};
  const event={id:'evidence',taskId:runId,source:'terminal',terminalId:terminal.id,direction:'send',status:'sent',messageId:512,timestamp,detail:{frames}};
  await page.route('**/api/v1/rpc',route=>{
   const {operation}=route.request().postDataJSON();
   if(operation==='runAnomalies')return route.fulfill({json:{entries:[summary],next:null,gaps:[]}});
   if(operation==='runAnomaly')return route.fulfill({json:{state:'available',context:{summary,events:[event]}}});
   return route.continue();
  });
  await page.getByRole('treeitem',{name:'分包证据'}).click();await page.keyboard.press('Alt+4');
  const drawer=await runDetails(page,'异常上下文');
  await drawer.getByRole('button',{name:'查看前后文'}).click();
  await drawer.getByRole('button',{name:'查看事件'}).click();
  await expect(drawer.locator('.monitor-wire')).toHaveCount(4);
  await drawer.getByRole('button',{name:'在实验室中分析'}).click();
  await expect(page.getByRole('textbox',{name:'原始 Hex',exact:true})).toHaveText(frames.join('\n'),{useInnerText:true});
  await expect(page.locator('.codec-result-context')).toContainText('2013');
  await page.getByRole('tab',{name:'分包证据 / 终端监控'}).click();
  await expect(drawer.locator('.monitor-wire')).toHaveCount(4);
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'lab-evidence-stop',projectIds:[p.summary.id]});}
});

test('file picker imports a second self-contained project while another project is selected',async({page})=>{
 await register(page,`file-import-${Date.now()}`);const a=await rpc(page,'projectCreate',{name:'现有项目',description:'',config:config()});
 await page.getByRole('treeitem',{name:'现有项目'}).click();
 const doc={formatVersion:1,documentType:'project',name:'外部项目',description:'',config:config()};
 const chooser=page.waitForEvent('filechooser');await page.getByLabel('导入项目',{exact:true}).click();
 await (await chooser).setFiles({name:'second-project.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
 await expect(page.getByRole('treeitem',{name:'second-project'})).toBeVisible();
 const projects=await rpc(page,'projectList',{offset:0,limit:50});expect(projects).toHaveLength(2);expect(projects.every((p:any)=>p.activeRun===null&&p.autoRunOnHostStart===false)).toBe(true);
 expect((await rpc(page,'projectGet',{projectId:a.summary.id})).revision.revision).toBe(1);
 const imported=projects.find((p:any)=>p.name==='second-project');expect((await rpc(page,'projectGet',{projectId:imported.id})).revision.config.profile.groups[2].range.start).toBe('00000000015800000001');
});

test('ten thousand historical segments load only one page and recovery links remain visible',async({page})=>{
 await register(page,`history-${Date.now()}`);const p=await rpc(page,'projectCreate',{name:'长期项目历史',description:'',config:config()});
 const at=new Date().toISOString();const history=Array.from({length:10000},(_,i)=>({id:`history-${i}`,projectId:p.summary.id,revision:1,requestId:`request-${i}`,lifecycle:'finished',outcome:i===0?'passed':'interrupted',health:{state:'degraded',reasons:i===0?['observation queue overflow']:['host interrupted'],lastSentAt:null,lastReceivedAt:null,lastPersistedAt:at,droppedObservations:i===0?36:0},createdAt:at,updatedAt:at,deadlineAt:null,resumedFromRunId:i<9999?`history-${i+1}`:null}));
 const requests:{offset:number;limit:number;bytes:number}[]=[],detailReads:string[]=[];
 await page.route('**/api/v1/rpc',async route=>{const {operation,input}=route.request().postDataJSON();if(['runGet','runFrozen','runReport'].includes(operation))detailReads.push(operation);if(operation==='runGet'&&history.some(run=>run.id===input.runId)){await route.fulfill({json:history.find(run=>run.id===input.runId)});return;}if(operation!=='runHistory'){await route.fallback();return;}expect(input.limit).toBe(20);const rows=history.slice(input.offset,input.offset+input.limit);requests.push({...input,bytes:Buffer.byteLength(JSON.stringify(rows))});await route.fulfill({json:{entries:rows,total:history.length,offset:input.offset,limit:input.limit}});});
 await page.getByRole('treeitem',{name:'长期项目历史'}).click();await page.locator('.current-project').getByRole('button',{name:'运行历史',exact:true}).click();await expect(page.locator('.project-history tbody tr')).toHaveCount(20);await expect(page.locator('.project-history tbody tr').first()).toContainText('history-0');await expect(page.locator('.project-history tbody tr').first().getByRole('link',{name:'查看恢复来源 history-1',exact:true})).toBeVisible();await expect(page.getByRole('navigation',{name:'运行历史分页'})).toContainText('共 1,0000 条 · 第 1 / 500 页 · 每页 20 条');
 const firstRow=page.locator('.project-history tbody tr').first();await expect(firstRow.getByText('通过',{exact:true})).toBeVisible();await expect(firstRow.getByText('记录不完整',{exact:true})).toBeVisible();
 await firstRow.click({position:{x:12,y:20}});const details=page.getByRole('dialog',{name:'历史运行详情',exact:true});await expect(details).toBeVisible();await expect(details.getByRole('tabpanel')).toContainText('request-0');expect(detailReads).toEqual([]);await details.getByRole('button',{name:'关闭历史运行详情',exact:true}).click();await expect(details).toHaveCount(0);
 await firstRow.getByRole('link',{name:'查看恢复来源 history-1',exact:true}).click();await expect(details.getByRole('tabpanel')).toContainText('request-1');await details.getByRole('button',{name:'关闭历史运行详情',exact:true}).click();await expect(details).toHaveCount(0);
 const scroll=page.locator('.project-history-table>.table__scroll-container');await scroll.evaluate(element=>{element.scrollTop=240;});await expect.poll(()=>page.locator('.project-history-table .table__header').evaluate(element=>Math.abs(element.getBoundingClientRect().top-element.closest('.table__scroll-container')!.getBoundingClientRect().top))).toBeLessThanOrEqual(1);await scroll.evaluate(element=>{element.scrollTop=0;});
 await page.locator('.project-history').getByRole('button',{name:'下一页',exact:true}).click();await expect(page.locator('.project-history tbody tr').first()).toContainText('history-20');expect(requests.some(r=>r.offset===20)).toBe(true);expect(requests.every(r=>r.limit===20)).toBe(true);await expect(page.getByRole('navigation',{name:'运行历史分页'})).toContainText('第 2 / 500 页');await page.getByRole('navigation',{name:'运行历史分页'}).getByRole('button',{name:'第 500 页',exact:true}).click();await expect(page.locator('.project-history tbody tr').first()).toContainText('history-9980');await expect(page.getByRole('navigation',{name:'运行历史分页'}).getByRole('button',{name:'下一页',exact:true})).toBeDisabled();
 const dom=await page.locator('*').count();expect(dom).toBeLessThan(1500);await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await expect(page.getByLabel('公共主机')).toHaveValue('127.0.0.1');
 await mkdir('artifacts/validation',{recursive:true});await writeFile('artifacts/validation/project-history-scale.json',JSON.stringify({historicalSegments:10000,renderedRows:20,dom,requests,source:'UI contract fixture; no claim of 10000 actual executions'},null,2));
});

test('monitor, expanded preflight and run drawer fit resized windows without outer scrolling',async({page})=>{
 await register(page,`layout-${Date.now()}`);const p=await rpc(page,'projectCreate',{name:'布局回归百终端',description:'',config:config()});
 await page.getByRole('treeitem',{name:'布局回归百终端'}).click();await projectAction(page,'预检');
 await expect(page.locator('.project-main>.project-bottom')).toBeVisible();
 await page.getByRole('button',{name:'启动已保存修订',exact:true}).click();await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(20);
 try{const preview=page.locator('.project-main>.project-bottom').filter({hasText:'运行预检'});await expect(preview).toBeVisible();await expect(preview.locator('.json-view')).toBeVisible();
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  for(const [width,height] of [[1440,960],[1440,600],[1440,1080],[800,900]]){
   await page.setViewportSize({width,height});await expectFit(page);
   await expect.poll(()=>page.locator('.project-main').evaluate(main=>main.scrollHeight-main.clientHeight)).toBeLessThanOrEqual(1);
   const workspace=page.locator('.monitor-workspace');await expect(workspace).toBeVisible();expect((await workspace.boundingBox())!.height).toBeGreaterThan(150);
   const table=page.locator('.terminal-state-table .monitor-table-scroll');if(await table.isVisible()){expect(await table.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;})).toBeGreaterThan(0);await table.evaluate(el=>{el.scrollTop=0;});}
   await expect(preview.locator('[data-slot=disclosure-trigger]')).toBeInViewport();expect(await preview.locator('[data-slot=disclosure-trigger]').evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+10,r.top+r.height/2));})).toBe(true);
   const drawer=await runDetails(page,'控制结果');const raw=drawer.locator('[data-slot=disclosure-trigger]');if(await raw.getAttribute('aria-expanded')!=='true')await raw.click();await expect(drawer.locator('.json-view')).toBeVisible();await expect(drawer.getByRole('button',{name:'关闭运行详情',exact:true})).toBeInViewport();await closeRunDetails(page);
  }
  await page.setViewportSize({width:1440,height:960});await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-expanded-preflight-${theme}.png`});
 }
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'layout-stop',projectIds:[p.summary.id]});}
});

test('run details load recording, frozen and anomaly tools on demand and stop hidden polling',async({page})=>{
 await register(page,`tools-${Date.now()}`);const c=config();c.profile.groups=[{...c.profile.groups[2],count:2}];
 const project=await rpc(page,'projectCreate',{name:'终端工具页签',description:'',config:c});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'tool-tabs-start',projects:[{projectId:project.summary.id,revision:1}]});
 const runId=started.members[0].runId,reads:Record<string,number>={};
 page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')){const operation=request.postDataJSON()?.operation;if(['runAnomalies','runFrozen','runScenario','runMetrics','requestResult','runGroup'].includes(operation))reads[operation]=(reads[operation]??0)+1;}});
 try{
  await page.getByRole('treeitem',{name:'终端工具页签',exact:true}).click();await page.keyboard.press('Alt+4');
  await expect(page.getByRole('link',{name:'查看终端 00000000015800000002',exact:true})).toBeVisible();expect(Object.keys(reads)).toHaveLength(0);
  const tools=await runDetails(page,'保留与落盘'),tabs=tools.getByRole('tablist',{name:'运行详情工具',exact:true});await expect(tabs.getByRole('tab')).toHaveCount(5);
  await expect(tools.locator('.drawer__header .hint')).toHaveText('终端工具页签 · 本次运行 · 所有终端');
  const recording=tools.getByRole('region',{name:'本次运行记录保存状态',exact:true}),recordingTabs=recording.getByRole('tablist',{name:'记录保存显示方式',exact:true});
  await expect(recordingTabs.getByRole('tab')).toHaveCount(2);await expect(recordingTabs.getByRole('tab',{name:'可视化',exact:true})).toHaveAttribute('aria-selected','true');
  for(const title of ['记录完整性','近期显示缓存','后台保存'])await expect(recording).toContainText(title);
  await expect(tools.getByRole('region',{name:'记录保存原始数据编辑器',exact:true})).toHaveCount(0);
  await recordingTabs.getByRole('tab',{name:'原始 JSON',exact:true}).click();await expect(recording).toContainText('packetPersistence');await expect(recording.locator('.recording-status-sections')).toHaveCount(0);
  await recordingTabs.getByRole('tab',{name:'可视化',exact:true}).click();await expect(recording).toContainText('记录完整性');
  await tabs.getByRole('tab',{name:'异常上下文',exact:true}).click();await expect.poll(()=>reads.runAnomalies??0).toBeGreaterThan(0);
  await tabs.getByRole('tab',{name:'冻结配置',exact:true}).click();await expect.poll(()=>reads.runFrozen??0).toBe(1);await page.waitForTimeout(100);const counts={...reads};await page.waitForTimeout(2200);expect(reads).toEqual(counts);
  await tabs.getByRole('tab',{name:'控制结果',exact:true}).click();await expect(tools).toContainText('还没有此项目的启动或停止返回结果');expect(reads.requestResult??0).toBe(0);expect(reads.runGroup??0).toBe(0);
  await tabs.getByRole('tab',{name:'运行摘要',exact:true}).focus();await page.keyboard.press('End');await expect(tabs.getByRole('tab',{name:'控制结果',exact:true})).toHaveAttribute('aria-selected','true');
  await closeRunDetails(page);const hidden={...reads};await page.waitForTimeout(1200);expect(reads).toEqual(hidden);
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'tool-tabs-stop',projectIds:[project.summary.id]});}
});

test('monitor visual tools explain checkpoints and retained evidence without requiring raw JSON',async({page})=>{
 await register(page,`visual-tools-${Date.now()}`);
 const c=config();c.profile.groups=[{...c.profile.groups[2],count:1}];
 const p=await rpc(page,'projectCreate',{name:'可视化监控工具',description:'',config:c});
 const group=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'visual-tools-start',projects:[{projectId:p.summary.id,revision:1}]});
 const runId=group.members[0].runId;
 await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.length).toBe(1);
 const terminalId=(await rpc(page,'runMonitor',{runId})).snapshot.terminals[0].id;
 const at='2026-11-06T12:44:47.703Z';let evidencePacketReads=0;let showSteps=false;
 const event={id:'independent-evidence',taskId:runId,source:'terminal',terminalId,messageId:2,direction:'send',status:'sent',timestamp:at,requestId:'evidence-request',detail:{frames:['7E007E'],serial:1}};
 const anomaly={id:'visual-anomaly',terminalId,kind:'requestTimeout',firstAt:at,lastAt:at,occurrences:2,retainedEvents:1,omittedEvents:3,truncated:true};
 await page.route('**/api/v1/rpc',async route=>{
  const {operation,input}=route.request().postDataJSON();
  switch(operation){
   case 'runScenario':await route.fulfill({json:{progress:{scenarioName:'长跑摘要',completedSteps:187,failedSteps:0,droppedSteps:110,retainedSteps:77,finished:true,outcome:'passed'},steps:showSteps?[{stepId:'assert-ack',stepPath:'loop[3].assert',startedAt:at,endedAt:'2026-11-06T12:44:47.706Z',outcome:'passed',expected:{result:'success'},actual:{result:'success'},error:null}]:[],total:showSteps?1:0,offset:0,dropped:110,historyGap:true}});return;
   case 'runMetrics':await route.fulfill({json:{buckets:[{terminalId,bucketAt:at,bucketSeconds:60,counts:{sentMessages:7,receivedMessages:6,successfulOperations:6,failedOperations:0,timedOutOperations:1,retries:0,confirmedPositionPoints:5}}],cumulative:{[terminalId]:{sentMessages:999,receivedMessages:998,successfulOperations:997,failedOperations:0,timedOutOperations:1,decodeErrors:0,retries:0,confirmedPositionPoints:990}},next:null,gaps:[{reason:'metricRetention',firstAt:at,lastAt:at,affectedEvents:10}]}});return;
   case 'runAnomalies':await route.fulfill({json:{entries:[anomaly],next:null,gaps:[]}});return;
   case 'runAnomaly':await route.fulfill({json:{state:'available',context:{summary:anomaly,events:[event]}}});return;
   case 'runPacket':if(input.eventId==='independent-evidence')evidencePacketReads++;break;
  }
  await route.continue();
 });
 await page.getByRole('treeitem',{name:'可视化监控工具',exact:true}).click();await page.locator('.current-project').getByRole('button',{name:'终端监控',exact:true}).click();
 let tools=page.locator('.monitor-terminal-session');const tabs=tools.getByRole('tablist',{name:'所选终端工作区',exact:true});
 await tabs.getByRole('tab',{name:'场景执行',exact:true}).click();
 await expect(tools.getByRole('heading',{name:'长跑摘要',exact:true})).toBeVisible();
 await expect(tools.locator('.recording-fact').filter({hasText:'累计完成步骤'})).toContainText('187');
 await expect(tools).toContainText('此快照未提供可查询的步骤明细，不代表场景没有执行');
 await expect(tools.locator('.json-view')).toHaveCount(0);
 showSteps=true;await tools.getByRole('button',{name:'loop[3].assert',exact:true}).click();await expect(tools.locator('.monitor-data-detail-row')).toContainText('步骤详情 · loop[3].assert');await expect(tools.locator('.monitor-data-detail-row')).toContainText('实际');
 const stepRow=tools.getByRole('grid',{name:'场景执行步骤',exact:true}).locator('.expandable-table-row').first();
 await stepRow.getByRole('gridcell').first().click();await expect(tools.locator('.monitor-data-detail-row')).toHaveCount(0);
 await stepRow.getByRole('gridcell').first().click();await expect(tools.locator('.monitor-data-detail-row')).toContainText('步骤详情 · loop[3].assert');
 await tools.getByRole('tablist',{name:'场景执行显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true}).click();await expect(tools.locator('.json-view')).toContainText('completedSteps');
 await tabs.getByRole('tab',{name:'指标历史',exact:true}).click();
 await expect(tools.locator('.recording-fact').filter({hasText:'发送消息'})).toContainText('999');
 await expect(tools.getByRole('grid',{name:'终端指标时间桶',exact:true})).toContainText('7 / 6');
 await expect(tools).toContainText('早期指标已按保存期限清理');await expect(tools.locator('.json-view')).toHaveCount(0);
 await tools.getByRole('tablist',{name:'指标历史显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true}).click();await expect(tools.locator('.json-view')).toContainText('cumulative');
 tools=await runDetails(page,'冻结配置');await expect(tools.getByRole('grid',{name:'冻结终端分组',exact:true})).toContainText('00000000015800000001');await expect(tools).toContainText('启动时快照 · 只读');await expect(tools.locator('.json-view')).toHaveCount(0);
 await tools.getByRole('tablist',{name:'冻结配置显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true}).click();await tools.getByRole('textbox',{name:'冻结配置原始数据',exact:true}).press('ControlOrMeta+End');await expect(tools.locator('.json-view')).toContainText('recentSeconds');
 await tools.getByRole('tab',{name:'异常上下文',exact:true}).click();await tools.getByRole('button',{name:'查看前后文',exact:true}).click();await expect(tools).toContainText('上下文不完整');await tools.getByRole('button',{name:'查看事件',exact:true}).click();await expect(tools.locator('.monitor-wire code')).toHaveText('7E007E');expect(evidencePacketReads).toBe(0);await expect(tools.locator('.json-view')).toHaveCount(0);
 const evidenceRow=tools.getByRole('grid',{name:'异常证据事件',exact:true}).locator('.expandable-table-row').first();
 await evidenceRow.getByRole('gridcell').first().click();await expect(tools.locator('.monitor-wire code')).toHaveCount(0);
 await evidenceRow.getByRole('gridcell').first().click();await expect(tools.locator('.monitor-wire code')).toHaveText('7E007E');
 const anomalyRow=tools.getByRole('grid',{name:'异常上下文',exact:true}).locator('.expandable-table-row').first();
 await anomalyRow.getByRole('gridcell').first().click();await expect(tools.getByRole('grid',{name:'异常证据事件',exact:true})).toHaveCount(0);
 await anomalyRow.getByRole('gridcell').first().click();await expect(tools.getByRole('grid',{name:'异常证据事件',exact:true})).toBeVisible();
 await tools.getByRole('tablist',{name:'异常上下文显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true}).click();await expect(tools.getByRole('region',{name:'所选异常原始数据编辑器',exact:true})).toContainText('requestTimeout');
 await closeRunDetails(page);await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'visual-tools-stop',projectIds:[p.summary.id]});
});

test('run details show each project control receipt independently of terminals',async({page})=>{
 await register(page,`control-tabs-${Date.now()}`);
 const c=config();c.profile.groups=[{...c.profile.groups[2],count:2}];
 const a=await rpc(page,'projectCreate',{name:'控制项目 A',description:'',config:c});
 const other=structuredClone(c);other.profile.groups[0].range={start:'00000000025800000001',end:'00000000025800000002'};
 const b=await rpc(page,'projectCreate',{name:'控制项目 B',description:'',config:other});
 const responses:{operation:string;group:any}[]=[];
 await page.route('**/api/v1/rpc',async route=>{const call=route.request().postDataJSON();if(!['projectsStart','projectsStop'].includes(call.operation)){await route.continue();return;}const response=await route.fetch();responses.push({operation:call.operation,group:await response.json()});await route.fulfill({response});});
 const panel=page.getByRole('region',{name:'项目控制结果',exact:true});
 async function openControl(name:string,active=false){
  if(await page.getByRole('dialog',{name:'运行详情',exact:true}).count())await closeRunDetails(page);
  await page.getByRole('treeitem',{name,exact:true}).click();await page.locator('.current-project').getByRole('button',{name:'终端监控',exact:true}).click();
  if(active)await runDetails(page,'控制结果');else{const button=page.getByRole('button',{name:'控制结果',exact:true});await expect(button).toBeVisible();if(await button.getAttribute('aria-expanded')!=='true')await button.click();}
 }
 try{await openControl('控制项目 A');await expect(page.locator('.project-control-panel')).toContainText('还没有此项目的启动或停止返回结果');
 await stopProject(page);await expect(panel).toContainText('本次请求没有需要停止的活动运行');
 await setChecked(page,'选中项目 控制项目 A');await setChecked(page,'选中项目 控制项目 B');
 await page.locator('.explorer-context').getByRole('button',{name:'启动',exact:true}).click();
 await expect.poll(()=>responses.filter(r=>r.operation==='projectsStart').length).toBe(1);
 const started=responses.find(r=>r.operation==='projectsStart')!.group;expect(started.members).toHaveLength(2);
 const runA=started.members.find((m:any)=>m.projectId===a.summary.id).runId,runB=started.members.find((m:any)=>m.projectId===b.summary.id).runId;
 await openControl('控制项目 A',true);await expect(panel).toContainText(started.requestId);await expect(panel).toContainText(runA);await expect(panel).not.toContainText(runB);await expect(panel).toContainText('启动 · 已接受');
 await expect(page.getByRole('tablist',{name:'运行详情工具',exact:true}).getByRole('tab')).toHaveCount(5);
 await closeRunDetails(page);await expect(page.locator('.monitor-run-actions').getByRole('button',{name:'下载报告',exact:true})).toBeVisible();
 await page.getByRole('link',{name:'查看终端 00000000015800000002',exact:true}).click();await runDetails(page,'控制结果');await expect(panel).toContainText(started.requestId);
 await closeRunDetails(page);await runDetails(page,'控制结果');await expect(panel).toContainText(started.requestId);
 await openControl('控制项目 B',true);await expect(panel).toContainText(started.requestId);await expect(panel).toContainText(runB);await expect(panel).not.toContainText(runA);
 await closeRunDetails(page);await setChecked(page,'选中项目 控制项目 A',false);await setChecked(page,'选中项目 控制项目 B',false);
 await stopProject(page);await expect(page.getByRole('status').filter({hasText:'停止意图已提交'})).toBeVisible();await expect.poll(async()=>(await rpc(page,'runGet',{runId:runB})).lifecycle).toBe('finished');await openControl('控制项目 B');await expect(panel).toContainText('停止 · 已接受');
 const stopped=responses.filter(r=>r.operation==='projectsStop').at(-1)!.group;await expect(panel).toContainText(stopped.requestId);
 await openControl('控制项目 A',true);await expect(panel).toContainText(started.requestId);await expect(panel).not.toContainText(stopped.requestId);
 await panel.locator('[data-slot=disclosure-trigger]').click();await expect(panel.locator('.json-view')).toContainText(a.summary.id);await expect(panel.locator('.json-view')).not.toContainText(b.summary.id);
 await closeRunDetails(page);await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await expect(page.locator('.project-control-result')).toHaveCount(0);await expect(page.locator('.project-main>.project-bottom')).toHaveCount(0);
 expect((await rpc(page,'runGet',{runId:runA})).lifecycle).toBe('running');
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'control-tabs-cleanup',projectIds:[a.summary.id,b.summary.id]});}
});

test('project branches expand independently of selection, tabs and group controls',async({page})=>{
 await register(page,`branches-${Date.now()}`);
 await rpc(page,'projectCreate',{name:'分支 A',description:'',config:config()});
 await rpc(page,'projectCreate',{name:'分支 B',description:'',config:config()});
 const a=page.getByRole('treeitem',{name:'分支 A',exact:true});
 const b=page.getByRole('treeitem',{name:'分支 B',exact:true});
 const aViews=page.getByRole('group',{name:'分支 A 的项目视图',exact:true});
 const bViews=page.getByRole('group',{name:'分支 B 的项目视图',exact:true});
 await a.click();await aViews.getByRole('button',{name:'终端配置',exact:true}).click();
 await page.getByLabel('公共主机').fill('a-draft.example.test');
 const aTab=page.getByRole('tab',{name:'分支 A / 终端配置',exact:true});
 const tabCount=await page.getByRole('tab').count();
 await page.getByRole('button',{name:'展开项目 分支 B',exact:true}).click();
 await expect(a).toHaveAttribute('aria-expanded','true');await expect(b).toHaveAttribute('aria-expanded','true');
 await expect(aViews).toBeVisible();await expect(bViews).toBeVisible();
 await expect(a).toHaveAttribute('aria-selected','true');await expect(aTab).toHaveAttribute('aria-selected','true');
 await expect(page.getByRole('tab')).toHaveCount(tabCount);await expect(page.getByLabel('公共主机')).toHaveValue('a-draft.example.test');
 // A child of another expanded project must open that project's view.
 await bViews.getByRole('button',{name:'终端配置',exact:true}).click();
 await expect(page.getByLabel('公共主机')).toHaveValue('127.0.0.1');
 await page.getByLabel('公共主机').fill('b-draft.example.test');
 await expect(aViews.locator('[aria-current="page"]')).toHaveCount(0);
 await expect(bViews.locator('[aria-current="page"]')).toHaveText('终端配置');
 await aTab.click();await expect(page.getByLabel('公共主机')).toHaveValue('a-draft.example.test');
 await expect(b).toHaveAttribute('aria-expanded','true');
 await page.getByRole('button',{name:'收起项目 分支 A',exact:true}).click();
 await expect(aViews).toBeHidden();await expect(bViews).toBeVisible();
 await expect(aTab).toHaveAttribute('aria-selected','true');await expect(page.getByLabel('公共主机')).toHaveValue('a-draft.example.test');
 await page.getByRole('tab',{name:'分支 B / 终端配置',exact:true}).click();await aTab.click();
 await expect(a).toHaveAttribute('aria-expanded','false');
 // The disclosure control also works by keyboard without selecting a project.
 await page.getByRole('button',{name:'展开项目 分支 A',exact:true}).focus();await page.keyboard.press('Enter');
 await expect(aViews).toBeVisible();await expect(bViews).toBeVisible();
 await setChecked(page,'选中项目 分支 B');
 await expect(aTab).toHaveAttribute('aria-selected','true');await expect(b).toHaveAttribute('aria-expanded','true');
 await page.getByRole('button',{name:'收起项目 分支 B',exact:true}).click();await b.click();
 await expect(aViews).toBeVisible();await expect(bViews).toBeVisible();
 await expect(b).toHaveAttribute('aria-selected','true');
 await expect(page.getByRole('tab',{name:'分支 B / 项目概览',exact:true})).toHaveAttribute('aria-selected','true');
 await bViews.getByRole('button',{name:'终端配置',exact:true}).click();await expect(page.getByLabel('公共主机')).toHaveValue('b-draft.example.test');
 for(const theme of ['dark','light']){await choose(page,'主题',theme);await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-expanded-branches.png`});}
});

test('project tree only shows pagination and batch controls when needed, with visible checkboxes',async({page})=>{
 await register(page,`tree-footer-${Date.now()}`);
 const tree=page.getByRole('complementary',{name:'项目资源管理器',exact:true});
 const pagination=tree.getByRole('navigation',{name:'项目列表分页',exact:true});
 const batch=tree.getByRole('group',{name:'已选项目批量操作',exact:true});
 await expect(pagination).toHaveCount(0);await expect(batch).toHaveCount(0);
 await rpc(page,'projectCreate',{name:'勾选项目',description:'',config:config()});
 await tree.getByRole('treeitem',{name:'勾选项目',exact:true}).click();
 await expect(page.getByRole('toolbar',{name:'项目操作',exact:true})).toBeVisible();
 await expect(pagination).toHaveCount(0);await expect(batch).toHaveCount(0);
 const checkbox=tree.getByRole('checkbox',{name:'选中项目 勾选项目',exact:true});
 const control=page.locator('[data-slot=checkbox]').filter({has:page.getByRole('checkbox',{name:'选中项目 勾选项目',exact:true})}).locator('[data-slot=checkbox-control]');
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);await expect(control).toBeVisible();
  await setChecked(page,'选中项目 勾选项目');await expect(batch).toBeVisible();
  await checkbox.focus();await page.keyboard.press('Space');await expect(checkbox).not.toBeChecked();await expect(batch).toHaveCount(0);
 }
 await setChecked(page,'选中项目 勾选项目');await expect(batch).toContainText('已选 1 个项目');
 await expect(batch.getByRole('button',{name:'启动',exact:true})).toBeEnabled();
 await expect(batch.getByRole('button',{name:'停止',exact:true})).toBeEnabled();
 await expect(batch.getByRole('button',{name:'启动',exact:true})).toHaveClass(/(?:^|\s)button--primary(?:\s|$)/);
 await expect(batch.getByRole('button',{name:'停止',exact:true})).toHaveClass(/(?:^|\s)button--danger(?:\s|$)/);
 await checkbox.focus();await page.keyboard.press('Space');await expect(checkbox).not.toBeChecked();await expect(batch).toHaveCount(0);
 await Promise.all(Array.from({length:49},(_,index)=>rpc(page,'projectCreate',{name:`分页项目 ${index}`,description:'',config:config()})));
 await expect(tree.getByRole('treeitem')).toHaveCount(50);await expect(pagination).toHaveCount(0);
 const last=await rpc(page,'projectCreate',{name:'最后一页项目',description:'',config:config()});
 await expect(pagination).toBeVisible();await setChecked(page,'选中项目 勾选项目');
 await pagination.getByRole('button',{name:'下一页',exact:true}).click();
 await expect(tree.getByRole('treeitem',{name:'最后一页项目',exact:true})).toBeVisible();
 await expect(tree.getByRole('treeitem')).toHaveCount(1);await expect(batch).toHaveCount(0);
 await rpc(page,'projectDelete',{projectId:last.summary.id});
 await expect(tree.getByRole('treeitem')).toHaveCount(50);await expect(pagination).toHaveCount(0);await expect(batch).toHaveCount(0);
});

test('project view tabs deduplicate, preserve drafts and runs, close independently and support keyboard navigation',async({page})=>{
 await register(page,`tabs-${Date.now()}`);
 const c=config();c.profile.groups=c.profile.groups.map(g=>({...g,count:1,range:{start:g.range.start,end:g.range.start}}));
 const a=await rpc(page,'projectCreate',{name:'联调项目 A',description:'标签与草稿',config:c});
 await rpc(page,'projectCreate',{name:'联调项目 B',description:'',config:c});
 const start=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'tabs-running',projects:[{projectId:a.summary.id,revision:1}]});
 await page.getByRole('treeitem',{name:'联调项目 A',exact:true}).click();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await page.getByLabel('公共主机').fill('a-draft.example.test');
 await page.getByRole('treeitem',{name:'联调项目 B',exact:true}).click();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();
 const aTab=page.getByRole('tab',{name:'联调项目 A / 终端配置',exact:true});await aTab.click();await expect(page.getByLabel('公共主机')).toHaveValue('a-draft.example.test');
 const projectTabs=page.getByRole('tablist',{name:'已打开的项目视图',exact:true}).getByRole('tab').filter({has:page.locator('.project-tab-close')});
 const count=await projectTabs.count();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await expect(projectTabs).toHaveCount(count);
 await page.getByRole('button',{name:'关闭标签：联调项目 B / 终端配置',exact:true}).click();await expect(aTab).toHaveAttribute('aria-selected','true');
 await aTab.focus();await page.keyboard.press('Home');await expect(page.getByRole('tab',{name:'首页仪表盘',exact:true})).toHaveAttribute('aria-selected','true');await page.keyboard.press('End');await expect(projectTabs.last()).toHaveAttribute('aria-selected','true');
 while(await projectTabs.count())await page.locator('.project-tab-close').last().click();
 await expect(projectTabs).toHaveCount(0);await expect(page.getByRole('tab',{name:'首页仪表盘',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.getByRole('main',{name:'首页仪表盘',exact:true})).toBeVisible();
 expect((await rpc(page,'runGet',{runId:start.members[0].runId})).lifecycle).toBe('running');
 await page.getByRole('treeitem',{name:'联调项目 A',exact:true}).click();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await expect(page.getByLabel('公共主机')).toHaveValue('a-draft.example.test');
 await page.setViewportSize({width:1000,height:800});
 for(const view of ['场景资源','终端监控','运行历史'])await page.locator('.current-project').getByRole('button',{name:view,exact:true}).click();
 await expect.poll(()=>page.locator('.project-tab.selected .project-tab-close').evaluate(button=>{const close=button.getBoundingClientRect(),list=button.closest('[role="tablist"]')!.parentElement!.getBoundingClientRect();return close.left>=list.left&&close.right<=list.right+1;})).toBe(true);
 await page.setViewportSize({width:1440,height:1000});
 await aTab.click();await expect(page.getByLabel('公共主机')).toHaveValue('a-draft.example.test');
 for(const theme of ['dark','light']){await choose(page,'主题',theme);await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-tabs.png`});}
 await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'tabs-stop',projectIds:[a.summary.id]});
});


test('execution settings preserve policy drafts and select exact project recovery resources without starting runs',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await register(page,`execution-${Date.now()}`);
 const source='{\n  "formatVersion": 1, "name": "独立恢复入口", "variables": {"seed":18446744073709551615}, "steps": []\n}';
 const c=config();c.execution.duration={mode:'finite',duration:'60s'};c.profile.groups=c.profile.groups.map(group=>({...group,count:1}));c.resources['scenarios/resume.json']=source;c.resources['scenarios/other.json']=source;c.profile.scenario='scenarios/resume.json';
 const a=await rpc(page,'projectCreate',{name:'运行策略 A',description:'',config:c});
 const missing=config();missing.execution.recovery={source:'scenario',reference:'scenarios/missing.json'};
 await rpc(page,'projectCreate',{name:'运行策略 B',description:'',config:missing});
 const mutations:string[]=[];page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')){const operation=request.postDataJSON()?.operation;if(['projectSave','projectsStart','projectsStop','projectAutoRun'].includes(operation))mutations.push(operation);}});
 await page.getByRole('treeitem',{name:'运行策略 A',exact:true}).click();await page.keyboard.press('Alt+2');
 const tabs=page.getByRole('tablist',{name:'终端配置工具',exact:true});await tabs.getByRole('tab',{name:'运行与恢复',exact:true}).click();
 for(const name of ['启动与时长','断线与失败','宿主恢复入口'])await expect(page.getByRole('region',{name,exact:true})).toBeVisible();
 await expect(page.getByRole('region',{name:'宿主恢复入口',exact:true})).toContainText('当前分组使用了自定义场景');
 const helpTip=page.getByRole('tooltip'),durationInput=page.getByRole('textbox',{name:'运行时长',exact:true});
 await durationInput.focus();await page.mouse.move(5,5);await page.getByRole('button',{name:'运行时长说明',exact:true}).hover();await expect(helpTip).toContainText('时限包含渐进接入阶段');await expect(durationInput).toBeFocused();await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
 await page.getByRole('button',{name:'运行方式说明',exact:true}).focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');await expect(helpTip).toContainText('不会循环重跑');await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
 for(const [label,note] of [['运行方式','周期活动'],['运行时长','原截止时间'],['渐进接入','100 个终端'],['重连策略','可恢复的连接故障'],['重连次数','成功重连后也不会归零'],['局部失败','不会停止其他项目'],['安全恢复入口','仅选择入口不会启动项目']]){
  await page.getByRole('button',{name:`${label}说明`,exact:true}).click();await expect(helpTip).toContainText(note);await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
 }
 await expect(page.getByRole('button',{name:'保存',exact:true})).toBeDisabled();expect(mutations).toEqual([]);
 await page.locator('.execution-field').filter({has:durationInput}).locator('.field-help-label>.label').click();await expect(durationInput).toBeFocused();
 await page.locator('.execution-field').filter({has:page.getByRole('spinbutton',{name:'重连次数',exact:true})}).locator('.field-help-label>.label').click();await expect(page.getByRole('spinbutton',{name:'重连次数',exact:true})).toBeFocused();
 await choose(page,'运行方式','finite');await page.getByRole('textbox',{name:'运行时长',exact:true}).fill('125');await chooseDurationUnit(page,'运行时长','m');await expect(page.getByRole('textbox',{name:'运行时长',exact:true})).toHaveValue('125');await expect(page.getByRole('button',{name:'运行时长单位',exact:true})).toHaveText('m');await chooseDurationUnit(page,'运行时长','s');await choose(page,'运行方式','continuous');
 await page.getByRole('spinbutton',{name:'重连次数',exact:true}).fill('8');await choose(page,'重连策略','continuous');
 await page.getByRole('textbox',{name:'渐进接入',exact:true}).fill('10');await chooseDurationUnit(page,'渐进接入','ms');await expect(page.getByRole('button',{name:'渐进接入单位',exact:true})).toHaveText('ms');await chooseDurationUnit(page,'渐进接入','s');await choose(page,'局部失败','stopProject');
 await choose(page,'安全恢复入口','scenario');await expect(page.getByRole('region',{name:'宿主恢复入口',exact:true})).toContainText('请选择项目中的独立恢复场景');
 await page.getByRole('button',{name:'恢复场景说明',exact:true}).click();await expect(helpTip).toContainText('所有分组的共同入口');await expect(page.getByRole('listbox')).toHaveCount(0);await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
 const recoverySelect=page.locator('button[aria-label="恢复场景引用"]');await page.locator('.execution-field').filter({has:recoverySelect}).locator('.field-help-label>.label').click();await expect(recoverySelect).toBeFocused();await page.keyboard.press('Escape');
 await choose(page,'恢复场景引用','scenarios/resume.json');await choose(page,'安全恢复入口','disabled');
 await page.getByRole('treeitem',{name:'运行策略 B',exact:true}).click();await page.keyboard.press('Alt+2');await tabs.getByRole('tab',{name:'运行与恢复',exact:true}).click();
 await choose(page,'运行方式','finite');await expect(page.getByRole('textbox',{name:'运行时长',exact:true})).toHaveValue('60');await page.getByRole('textbox',{name:'运行时长',exact:true}).fill('9m');await expect(page.getByRole('textbox',{name:'运行时长',exact:true})).toHaveValue('9');await expect(page.getByRole('button',{name:'运行时长单位',exact:true})).toHaveText('m');
 await expect(page.getByRole('spinbutton',{name:'重连次数',exact:true})).toHaveValue('3');
 await expect(page.locator('button[aria-label="恢复场景引用"]')).toContainText('scenarios/missing.json（资源缺失）');
 await expect(page.getByRole('region',{name:'宿主恢复入口',exact:true})).toContainText('项目中没有这个场景资源');
 await page.locator('button[aria-label="恢复场景引用"]').click();await expect(page.getByRole('listbox').locator('[data-value="scenarios/missing.json"]')).toHaveAttribute('aria-disabled','true');await page.keyboard.press('Escape');
 await expect(page.getByRole('region',{name:'宿主恢复入口',exact:true})).toContainText('先在“场景资源”中添加一份独立的恢复场景');
 await page.getByRole('tab',{name:'运行策略 A / 终端配置',exact:true}).click();await expect(tabs.getByRole('tab',{name:'运行与恢复',exact:true})).toHaveAttribute('aria-selected','true');
 await choose(page,'运行方式','finite');await expect(page.getByRole('textbox',{name:'运行时长',exact:true})).toHaveValue('125');await expect(page.getByRole('button',{name:'运行时长单位',exact:true})).toHaveText('s');
 await choose(page,'重连策略','finite');await expect(page.getByRole('spinbutton',{name:'重连次数',exact:true})).toHaveValue('8');
 await choose(page,'安全恢复入口','scenario');await expect(page.locator('button[aria-label="恢复场景引用"]')).toContainText('独立恢复入口 · scenarios/resume.json');
 await expect(page.getByRole('textbox',{name:'渐进接入',exact:true})).toHaveValue('10');await expect(page.getByRole('radiogroup',{name:'局部失败',exact:true}).getByRole('radio',{name:'停止当前项目',exact:true})).toBeChecked();
 // Switching inner tools also retains inactive policy values and performs no writes.
 await choose(page,'运行方式','continuous');await tabs.getByRole('tab',{name:'连接与生成',exact:true}).click();await tabs.getByRole('tab',{name:'运行与恢复',exact:true}).click();
 await choose(page,'运行方式','finite');await expect(page.getByRole('textbox',{name:'运行时长',exact:true})).toHaveValue('125');expect(mutations).toEqual([]);
 await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('status')).toContainText('已保存新修订');
 const saved=await rpc(page,'projectGet',{projectId:a.summary.id});expect(saved.revision.config.execution).toEqual({duration:{mode:'finite',duration:'125s'},reconnect:{mode:'finite',attempts:8},failure:'stopProject',recovery:{source:'scenario',reference:'scenarios/resume.json'}});
 expect(saved.revision.config.profile.rampUp).toBe('10s');expect(saved.revision.config.resources).toEqual(c.resources);expect(saved.summary.autoRunOnHostStart).toBe(false);expect(saved.summary.activeRun).toBeNull();expect(mutations).toEqual(['projectSave']);
 const reconnect=page.getByRole('radiogroup',{name:'重连策略',exact:true});await reconnect.getByRole('radio',{name:'有限次数',exact:true}).focus();await page.keyboard.press('ArrowRight');await expect(reconnect.getByRole('radio',{name:'持续尝试',exact:true})).toBeChecked();await expect(page.getByRole('spinbutton',{name:'重连次数',exact:true})).toHaveCount(0);await page.keyboard.press('ArrowLeft');await expect(page.getByRole('spinbutton',{name:'重连次数',exact:true})).toHaveValue('8');
 const success=page.getByRole('region',{name:'操作通知',exact:true}).locator('.toast--success'),closeSuccess=success.getByRole('button',{name:'关闭通知',exact:true});await closeSuccess.focus();await closeSuccess.press('Enter');await expect(success).toHaveCount(0);
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);await page.locator('#project-workspace').evaluate(element=>element.scrollTo(0,0));
  const field=page.getByRole('textbox',{name:'运行时长',exact:true}),label=page.locator('.execution-field').filter({has:field}).locator('.field-help-label>.label');
  const controlBox=await field.boundingBox(),labelBox=await label.boundingBox();expect(labelBox!.x+labelBox!.width).toBeLessThan(controlBox!.x);expect(Math.abs(labelBox!.y+labelBox!.height/2-controlBox!.y-controlBox!.height/2)).toBeLessThan(2);
  await page.screenshot({animations:'disabled',path:`artifacts/ui/execution-settings-${theme}.png`});
  await page.getByRole('button',{name:'重连次数说明',exact:true}).click();await expect(helpTip).toBeInViewport();await page.screenshot({animations:'disabled',path:`artifacts/ui/execution-help-${theme}.png`});await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
  await page.setViewportSize({width:800,height:1000});await page.getByRole('button',{name:'项目窗口',exact:true}).click();await expectFit(page);
  const start=await page.getByRole('region',{name:'启动与时长',exact:true}).boundingBox(),failure=await page.getByRole('region',{name:'断线与失败',exact:true}).boundingBox();expect(failure!.y).toBeGreaterThan(start!.y+start!.height);
  await page.getByRole('button',{name:'查看恢复场景',exact:true}).scrollIntoViewIfNeeded();await expect(page.getByRole('button',{name:'查看恢复场景',exact:true})).toBeInViewport();await page.locator('#project-workspace').evaluate(element=>element.scrollTo(0,0));await page.screenshot({animations:'disabled',path:`artifacts/ui/execution-settings-${theme}-narrow.png`});await page.setViewportSize({width:1440,height:1000});await page.getByRole('button',{name:'项目窗口',exact:true}).click();
 }
 await page.getByRole('button',{name:'查看恢复场景',exact:true}).click();await expectProjectScenePath(page,'scenarios/resume.json');await expect.poll(async()=>(await sceneSource(page)).innerText()).toBe(source);
 expect(mutations).toEqual(['projectSave']);expect(errors).toEqual([]);
});

test('advanced settings sync forms and exact JSON, preserve invalid drafts and never start a project',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await register(page,`advanced-${Date.now()}`);
 const a=await rpc(page,'projectCreate',{name:'通信配置 A',description:'',config:config()});await rpc(page,'projectCreate',{name:'通信配置 B',description:'',config:config()});
 const writes:string[]=[];page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')){const operation=request.postDataJSON()?.operation;if(['projectSave','projectsStart','projectsStop','projectAutoRun'].includes(operation))writes.push(operation);}});
 await page.getByRole('treeitem',{name:'通信配置 A',exact:true}).click();await page.keyboard.press('Alt+2');
 const configTabs=page.getByRole('tablist',{name:'终端配置工具',exact:true});await configTabs.getByRole('tab',{name:'连接与生成',exact:true}).click();
 const modes=page.getByRole('tablist',{name:'连接与生成编辑方式',exact:true}),form=()=>modes.getByRole('tab',{name:'可视化配置',exact:true}).click(),json=()=>modes.getByRole('tab',{name:'JSON 高级编辑',exact:true}).click();
 for(const name of ['连接与应答','重连与收尾','分包与执行缓存','数据生成'])await expect(page.getByRole('region',{name,exact:true})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'连接超时',exact:true})).toHaveValue('5');await expect(page.getByRole('textbox',{name:'重组容量',exact:true})).toHaveValue('4');await expect(page.getByRole('button',{name:'重组容量单位',exact:true})).toHaveText('MiB');
 await expect(page.getByRole('button',{name:'保存',exact:true})).toBeDisabled();await expect(page.getByLabel('连接限制 JSON',{exact:true})).toHaveCount(0);expect(writes).toEqual([]);
 await page.getByRole('button',{name:'事件记录说明',exact:true}).click();await expect(page.getByRole('tooltip')).toContainText('单终端事件队列最多 1024 条');await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'前往设置',exact:true}).click();await expect(configTabs.getByRole('tab',{name:'运行与恢复',exact:true})).toHaveAttribute('aria-selected','true');await configTabs.getByRole('tab',{name:'连接与生成',exact:true}).click();
 await page.getByRole('textbox',{name:'连接超时',exact:true}).fill('');await expect(page.getByRole('textbox',{name:'连接超时',exact:true})).toHaveAttribute('aria-invalid','true');
 await json();await expect(page.getByRole('region',{name:'连接限制 JSON编辑器',exact:true})).toHaveAttribute('data-readonly','true');await expect(page.getByText('此组表单有未完成输入',{exact:true})).toBeVisible();
 await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('alert')).toContainText('连接与生成有未完成或无效的输入');expect(writes).toEqual([]);
 const notice=page.getByRole('region',{name:'操作通知',exact:true}).locator('.toast--danger'),close=notice.getByRole('button',{name:'关闭通知',exact:true});await close.focus();await close.press('Enter');await expect(notice).toHaveCount(0);
 await page.getByRole('treeitem',{name:'通信配置 B',exact:true}).click();await page.keyboard.press('Alt+2');await configTabs.getByRole('tab',{name:'连接与生成',exact:true}).click();await expect(page.getByRole('textbox',{name:'连接超时',exact:true})).toHaveValue('5');
 await page.getByRole('tab',{name:'通信配置 A / 终端配置',exact:true}).click();await expect(modes.getByRole('tab',{name:'JSON 高级编辑',exact:true})).toHaveAttribute('aria-selected','true');await form();await expect(page.getByRole('textbox',{name:'连接超时',exact:true})).toHaveValue('');
 await page.getByRole('textbox',{name:'连接超时',exact:true}).fill('9');await page.getByRole('textbox',{name:'待应答请求',exact:true}).fill('64');await page.getByRole('textbox',{name:'重组容量',exact:true}).fill('8');
 await page.getByRole('textbox',{name:'最大退避',exact:true}).fill('0');await expect(page.getByRole('textbox',{name:'最大退避',exact:true})).toHaveAttribute('aria-invalid','true');await page.getByRole('textbox',{name:'最大退避',exact:true}).fill('30');
 await choose(page,'随机种子','custom');await page.getByRole('textbox',{name:'种子值',exact:true}).fill('');await choose(page,'随机种子','default');await choose(page,'随机种子','custom');await expect(page.getByRole('textbox',{name:'种子值',exact:true})).toHaveValue('0');await page.getByRole('textbox',{name:'种子值',exact:true}).fill('00018446744073709551615');
 await choose(page,'时间起点','fixed');await page.getByRole('button',{name:'固定起点说明',exact:true}).click();await expect(page.getByRole('tooltip')).toContainText('协议时间再按下方的生成时区转换');await expect(page.getByRole('dialog')).toHaveCount(0);await page.keyboard.press('Escape');await page.getByRole('button',{name:'选择生成固定时间',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.keyboard.press('Escape');await page.getByRole('button',{name:'清除生成固定时间',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.locator('.advanced-input-error')).toBeVisible();await choose(page,'时间起点','current');await choose(page,'时间起点','fixed');
 await json();const generatedSource=page.getByLabel('随机生成 JSON',{exact:true});await expect(generatedSource).toContainText('00018446744073709551615');
 const exact='{\n  "seed":"00018446744073709551615", "fixedTime":"2026-11-12T10:20:30.123456+08:00", "timezone":"+09:30"\n}';await generatedSource.fill(exact);
 await form();await expect(page.getByRole('textbox',{name:'种子值',exact:true})).toHaveValue('00018446744073709551615');await expect(page.getByRole('textbox',{name:'生成时区',exact:true})).toHaveValue('+09:30');await page.getByRole('textbox',{name:'生成时区',exact:true}).fill('+08:00');
 await json();await expect.poll(()=>generatedSource.innerText()).toBe(exact.replace('"timezone":"+09:30"','"timezone":"+08:00"'));
 const unsafe='{"seed":18446744073709551615}';await generatedSource.fill(unsafe);await expect(page.getByText('尚未写入配置',{exact:true})).toBeVisible();await form();await expect(page.getByRole('textbox',{name:'生成时区',exact:true})).toBeDisabled();await json();await expect.poll(()=>generatedSource.innerText()).toBe(unsafe);await generatedSource.fill(exact);
 const limitSource=page.getByLabel('连接限制 JSON',{exact:true}),validLimits=await limitSource.innerText();await limitSource.fill('{ unfinished');await configTabs.getByRole('tab',{name:'观测保留',exact:true}).click();await expect(configTabs.getByRole('tab',{name:'连接与生成',exact:true})).toHaveAttribute('data-invalid','true');await configTabs.getByRole('tab',{name:'连接与生成',exact:true}).click();await expect(limitSource).toHaveText('{ unfinished');await form();await expect(page.getByRole('textbox',{name:'连接超时',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'连接超时单位',exact:true})).toBeDisabled();await json();await limitSource.fill(validLimits);await form();
 await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('status')).toContainText('已保存新修订');const saved=await rpc(page,'projectGet',{projectId:a.summary.id});expect(saved.revision.config.profile.limits).toMatchObject({connectTimeout:'9s',maxInflightRequests:64,maxReassembledBytes:8388608});expect(saved.revision.config.profile.generation).toEqual({seed:'00018446744073709551615',fixedTime:'2026-11-12T10:20:30.123456+08:00',timezone:'+09:30'});expect(saved.revision.config.execution).toEqual(a.revision.config.execution);expect(saved.revision.config.resources).toEqual(a.revision.config.resources);expect(saved.summary.activeRun).toBeNull();expect(writes).toEqual(['projectSave']);
 const success=page.getByRole('region',{name:'操作通知',exact:true}).locator('.toast--success'),closeSuccess=success.getByRole('button',{name:'关闭通知',exact:true});await closeSuccess.focus();await closeSuccess.press('Enter');await expect(success).toHaveCount(0);
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);await page.locator('#project-workspace').evaluate(element=>element.scrollTo(0,0));await expectFit(page);await page.screenshot({animations:'disabled',path:`artifacts/ui/advanced-settings-${theme}.png`});
  await page.getByRole('region',{name:'数据生成',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({animations:'disabled',path:`artifacts/ui/advanced-generation-${theme}.png`});
  await json();await expectFit(page);await page.screenshot({animations:'disabled',path:`artifacts/ui/advanced-json-${theme}.png`});await form();
  await page.setViewportSize({width:800,height:1000});await page.getByRole('button',{name:'项目窗口',exact:true}).click();await page.locator('#project-workspace').evaluate(element=>element.scrollTo(0,0));await expectFit(page);await page.screenshot({animations:'disabled',path:`artifacts/ui/advanced-settings-${theme}-narrow.png`});await page.getByRole('region',{name:'数据生成',exact:true}).scrollIntoViewIfNeeded();await expectFit(page);await page.screenshot({animations:'disabled',path:`artifacts/ui/advanced-generation-${theme}-narrow.png`});await page.setViewportSize({width:1440,height:1000});await page.getByRole('button',{name:'项目窗口',exact:true}).click();
 }
 expect(errors).toEqual([]);expect(writes).toEqual(['projectSave']);
});

test('retention settings group budgets, convert exact units and isolate unfinished drafts before saving',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await register(page,`retention-form-${Date.now()}`);
 const c=config(),a=await rpc(page,'projectCreate',{name:'观测策略 A',description:'',config:c});await rpc(page,'projectCreate',{name:'观测策略 B',description:'',config:config()});
 const writes:string[]=[];page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')){const operation=request.postDataJSON()?.operation;if(['projectSave','projectsStart','projectsStop','projectAutoRun'].includes(operation))writes.push(operation);}});
 await page.getByRole('treeitem',{name:'观测策略 A',exact:true}).click();await page.keyboard.press('Alt+2');
 const tabs=page.getByRole('tablist',{name:'终端配置工具',exact:true});await tabs.getByRole('tab',{name:'观测保留',exact:true}).click();
 for(const name of ['近期报文','异常上下文','指标与运行历史'])await expect(page.getByRole('region',{name,exact:true})).toBeVisible();
 for(const [label,amount,unit] of [['报文保留','1','d'],['报文容量','256','MiB'],['异常前文','30','s'],['异常后文','30','s'],['证据容量','64','MiB'],['聚合间隔','1','m'],['指标保留','30','d']]){
  await expect(page.getByRole('textbox',{name:label,exact:true})).toHaveValue(amount);await expect(page.getByRole('button',{name:`${label}单位`,exact:true})).toHaveText(unit);
 }
 await expect(page.getByRole('button',{name:'保存',exact:true})).toBeDisabled();expect(writes).toEqual([]);
 // Field help stays outside the input label and does not turn a clean project into a draft.
 const helpTip=page.getByRole('tooltip');
 await page.getByRole('textbox',{name:'报文保留',exact:true}).focus();await page.mouse.move(5,5);await page.getByRole('button',{name:'报文保留说明',exact:true}).hover();await expect(helpTip).toContainText('容量先满时可能查不到完整一天');await expect(page.getByRole('textbox',{name:'报文保留',exact:true})).toBeFocused();
 await helpTip.hover();await expect(helpTip).toBeVisible();await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);await page.mouse.move(5,5);
 await page.getByRole('button',{name:'报文保留单位',exact:true}).focus();await page.keyboard.press('Tab');await expect(page.getByRole('button',{name:'报文容量说明',exact:true})).toBeFocused();await expect(helpTip).toContainText('不会提前占满');await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
 for(const [label,note] of [['报文保留','至少 1 秒'],['报文容量','至少 1 字节'],['异常前文','当时仍在缓存'],['异常后文','数据到来'],['证据容量','64 MiB'],['聚合间隔','不改变心跳或位置上报频率'],['指标保留','原始报文'],['保留运行','不是终端数量']]){
  await page.getByRole('button',{name:`${label}说明`,exact:true}).click();await expect(helpTip).toContainText(note);await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
 }
 const retentionInput=page.getByRole('textbox',{name:'报文保留',exact:true});await page.locator('.retention-field').filter({has:retentionInput}).locator('.retention-field-label>.label').click();await expect(retentionInput).toBeFocused();await expect(page.getByRole('button',{name:'保存',exact:true})).toBeDisabled();expect(writes).toEqual([]);
 // Invalid text stays visible across projects and tabs; saving cannot silently submit the prior value.
 await page.getByRole('textbox',{name:'报文容量',exact:true}).fill('');await expect(page.getByRole('textbox',{name:'报文容量',exact:true})).toHaveAttribute('aria-invalid','true');
 await expect(page.getByRole('region',{name:'近期报文',exact:true})).toContainText('请输入完整的非负数值');
 await tabs.getByRole('tab',{name:'运行与恢复',exact:true}).click();await expect(tabs.getByRole('tab',{name:'观测保留',exact:true})).toHaveAttribute('data-invalid','true');
 await page.getByRole('treeitem',{name:'观测策略 B',exact:true}).click();await page.keyboard.press('Alt+2');await tabs.getByRole('tab',{name:'观测保留',exact:true}).click();await expect(page.getByRole('textbox',{name:'报文容量',exact:true})).toHaveValue('256');
 await page.getByRole('tab',{name:'观测策略 A / 终端配置',exact:true}).click();await tabs.getByRole('tab',{name:'观测保留',exact:true}).click();await expect(page.getByRole('textbox',{name:'报文容量',exact:true})).toHaveValue('');
 await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('alert')).toContainText('观测保留有未完成或超出范围的输入');expect(writes).toEqual([]);
 const notice=page.getByRole('region',{name:'操作通知',exact:true}).locator('.toast--danger'),closeError=notice.getByRole('button',{name:'关闭通知',exact:true});await closeError.focus();await closeError.press('Enter');await expect(notice).toHaveCount(0);
 await page.getByRole('textbox',{name:'报文容量',exact:true}).fill('128');
 await chooseDurationUnit(page,'报文保留','h');await page.getByRole('textbox',{name:'报文保留',exact:true}).fill('0.5');
 await chooseDurationUnit(page,'证据容量','KiB');await page.getByRole('textbox',{name:'证据容量',exact:true}).fill('1024');
 await page.getByRole('textbox',{name:'异常前文',exact:true}).fill('0');await page.getByRole('textbox',{name:'异常后文',exact:true}).fill('0');
 await page.getByRole('textbox',{name:'聚合间隔',exact:true}).fill('0.5');await page.getByRole('textbox',{name:'指标保留',exact:true}).fill('7');await page.getByRole('textbox',{name:'保留运行',exact:true}).fill('20');
 await expect(tabs.getByRole('tab',{name:'观测保留',exact:true})).not.toHaveAttribute('data-invalid','true');
 await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('status')).toContainText('已保存新修订');
 const saved=await rpc(page,'projectGet',{projectId:a.summary.id});expect(saved.revision.config.retention).toEqual({recentSeconds:1800,recentBytes:134217728,anomalyBeforeSeconds:0,anomalyAfterSeconds:0,anomalyBytes:1048576,metricBucketSeconds:30,metricRetentionSeconds:604800,historyRuns:20});
 expect(saved.revision.config.profile).toEqual(a.revision.config.profile);expect(saved.summary.activeRun).toBeNull();expect(saved.summary.autoRunOnHostStart).toBe(false);expect(writes).toEqual(['projectSave']);
 const success=page.getByRole('region',{name:'操作通知',exact:true}).locator('.toast--success'),closeSuccess=success.getByRole('button',{name:'关闭通知',exact:true});await closeSuccess.focus();await closeSuccess.press('Enter');await expect(success).toHaveCount(0);
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);await page.locator('#project-workspace').evaluate(element=>element.scrollTo(0,0));await expectFit(page);await page.screenshot({animations:'disabled',path:`artifacts/ui/retention-settings-${theme}.png`});
  await page.getByRole('button',{name:'报文容量说明',exact:true}).click();await expect(helpTip).toBeInViewport();await page.screenshot({animations:'disabled',path:`artifacts/ui/retention-help-${theme}.png`});await page.keyboard.press('Escape');await expect(helpTip).toHaveCount(0);
  await page.setViewportSize({width:800,height:1000});await page.getByRole('button',{name:'项目窗口',exact:true}).click();await expectFit(page);await page.getByRole('textbox',{name:'保留运行',exact:true}).scrollIntoViewIfNeeded();await expect(page.getByRole('textbox',{name:'保留运行',exact:true})).toBeInViewport();await page.getByRole('button',{name:'保留运行说明',exact:true}).click();await expect(helpTip).toBeInViewport();await page.screenshot({animations:'disabled',path:`artifacts/ui/retention-help-${theme}-narrow.png`});await page.keyboard.press('Escape');await page.locator('#project-workspace').evaluate(element=>element.scrollTo(0,0));await page.screenshot({animations:'disabled',path:`artifacts/ui/retention-settings-${theme}-narrow.png`});await page.setViewportSize({width:1440,height:1000});await page.getByRole('button',{name:'项目窗口',exact:true}).click();
 }
 // An unchanged imported budget that is not divisible by MiB must retain its exact bytes.
 const exact=config();exact.retention.recentSeconds=61;exact.retention.recentBytes=1048577;
 await rpc(page,'projectCreate',{name:'精确保留单位',description:'',config:exact});await page.getByRole('treeitem',{name:'精确保留单位',exact:true}).click();await page.keyboard.press('Alt+2');await tabs.getByRole('tab',{name:'观测保留',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'报文容量',exact:true})).toHaveValue('1048577');await expect(page.getByRole('button',{name:'报文容量单位',exact:true})).toHaveText('B');await expect(page.getByRole('textbox',{name:'报文保留',exact:true})).toHaveValue('61');
 await expect(page.getByRole('button',{name:'保存',exact:true})).toBeDisabled();expect(errors).toEqual([]);
});

test('configuration and resource tool tabs retain per-project drafts, exact source and reference navigation',async({page})=>{
 await register(page,`page-tools-${Date.now()}`);
 const c=config();const source='{\n  "formatVersion": 1, "name": "exact", "variables": {"seed":18446744073709551615}, "steps": []\n}';
 c.resources['scenarios/main.json']=source;c.profile.scenario='scenarios/main.json';c.profile.groups=c.profile.groups.map(g=>({...g,count:1}));
 const a=await rpc(page,'projectCreate',{name:'配置与资源页签 A',description:'分组与场景',config:c});
 await rpc(page,'projectCreate',{name:'配置与资源页签 B',description:'独立设置',config:config()});
 await page.getByRole('treeitem',{name:'配置与资源页签 A',exact:true}).click();await page.keyboard.press('Alt+2');
 const configTabs=page.getByRole('tablist',{name:'终端配置工具',exact:true});await expect(configTabs.getByRole('tab')).toHaveCount(4);
 await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();await choose(page,'分组 1 传输','udp');await expect(page.locator('.project-group-table tbody tr').first().locator('.chip')).toHaveText('UDP');await choose(page,'分组 1 传输','tcp');await expect(page.locator('.project-group-table tbody tr').first().locator('.chip')).toHaveText('TCP');await page.getByLabel('公共主机',{exact:true}).fill('localhost');
 await configTabs.getByRole('tab',{name:'运行与恢复',exact:true}).click();await choose(page,'运行方式','finite');await chooseDurationUnit(page,'运行时长','s');await page.getByRole('textbox',{name:'运行时长',exact:true}).fill('125');
 await configTabs.getByRole('tab',{name:'连接与生成',exact:true}).click();await page.getByRole('tablist',{name:'连接与生成编辑方式',exact:true}).getByRole('tab',{name:'JSON 高级编辑',exact:true}).click();await page.getByLabel('连接限制 JSON',{exact:true}).fill('{ unfinished limits');
 await configTabs.getByRole('tab',{name:'观测保留',exact:true}).click();await expect(configTabs.getByRole('tab',{name:'连接与生成',exact:true})).toHaveAttribute('data-invalid','true');
 await configTabs.getByRole('tab',{name:'连接与生成',exact:true}).click();await expect(page.getByLabel('连接限制 JSON',{exact:true})).toHaveText('{ unfinished limits');await page.getByLabel('连接限制 JSON',{exact:true}).fill('{}');
 await configTabs.getByRole('tab',{name:'观测保留',exact:true}).click();await chooseDurationUnit(page,'报文保留','m');await page.getByRole('textbox',{name:'报文保留',exact:true}).fill('30');
 await page.keyboard.press('Alt+3');const resourceTabs=page.getByRole('tablist',{name:'场景资源工具',exact:true});await expect(resourceTabs.getByRole('tab')).toHaveCount(4);await expect.poll(async()=>(await sceneSource(page)).innerText()).toBe(source);
 const unfinished=source+'\n{ incomplete';await (await sceneSource(page)).fill(unfinished);await editProjectScenePath(page,'scenarios/not-applied.json');
 await resourceTabs.getByRole('tab',{name:'内置与规则',exact:true}).click();await resourceTabs.getByRole('tab',{name:'资源编辑',exact:true}).click();await expectProjectScenePath(page,'scenarios/not-applied.json');await expect.poll(async()=>(await sceneSource(page)).innerText()).toBe(unfinished);
 await page.getByRole('treeitem',{name:'配置与资源页签 B',exact:true}).click();await page.keyboard.press('Alt+3');await expect(page.getByText('为项目准备交互场景',{exact:true})).toBeVisible();await expect(page.getByLabel('场景资源原文',{exact:true})).toHaveCount(0);
 await page.getByRole('tab',{name:'配置与资源页签 A / 场景资源',exact:true}).click();await expectProjectScenePath(page,'scenarios/not-applied.json');await expect.poll(async()=>(await sceneSource(page)).innerText()).toBe(unfinished);
 await resourceTabs.getByRole('tab',{name:'场景引用',exact:true}).click();await expect(page.locator('.project-resources tbody tr')).toHaveCount(4);await page.locator('.project-resources tbody tr').first().getByRole('button',{name:'scenarios/main.json',exact:true}).click();await expect.poll(async()=>(await sceneSource(page)).innerText()).toBe(unfinished);
 await (await sceneSource(page)).fill(source);await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('status')).toContainText('已保存新修订');
 const saved=await rpc(page,'projectGet',{projectId:a.summary.id});expect(saved.revision.config.resources['scenarios/main.json']).toBe(source);expect(saved.revision.config.profile.server.host).toBe('localhost');expect(saved.revision.config.execution.duration).toEqual({mode:'finite',duration:'125s'});expect(saved.revision.config.retention.recentSeconds).toBe(1800);
 await page.keyboard.press('Alt+2');await expect(configTabs.getByRole('tab',{name:'观测保留',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.getByRole('textbox',{name:'报文保留',exact:true})).toHaveValue('30');await expect(page.getByRole('button',{name:'报文保留单位',exact:true})).toHaveText('m');
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  for(const width of [1440,800]){await page.setViewportSize({width,height:1000});await configTabs.getByRole('tab',{selected:true}).focus();await page.keyboard.press('End');await expect(page.getByRole('region',{name:'近期报文',exact:true})).toBeVisible();await page.keyboard.press('Home');await expect(page.getByLabel('公共主机',{exact:true})).toHaveValue('localhost');await expectFit(page);}
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-config-tools.png`});await page.keyboard.press('Alt+3');
  for(const width of [1440,800]){await page.setViewportSize({width,height:1000});if(width===800&&await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();for(const section of ['场景引用','内置与规则']){await resourceTabs.getByRole('tab',{name:section,exact:true}).click();await expectFit(page);await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-resource-${section}-${width}.png`});}}
  await page.setViewportSize({width:1440,height:1000});if(await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='false')await page.getByRole('button',{name:'项目窗口',exact:true}).click();await page.keyboard.press('Alt+2');
 }
 // Explicitly discarding the draft also discards the unsaved resource path/text.
 await page.keyboard.press('Alt+3');await resourceTabs.getByRole('tab',{name:'资源编辑',exact:true}).click();await editProjectScenePath(page,'scenarios/discard-me.json');await page.keyboard.press('Alt+1');await revisionAction(page,'放弃草稿并载入最新修订');await expect(page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:'更多项目操作',exact:true})).toBeEnabled();await page.keyboard.press('Alt+3');await expectProjectScenePath(page,'scenarios/main.json');await expect.poll(async()=>(await sceneSource(page)).innerText()).toBe(source);
});

test('history tool tabs load only the selected run, preserve selection and export its real report',async({page})=>{
 await register(page,`history-tools-${Date.now()}`);const c=config();c.profile.groups=[{...c.profile.groups[2],count:1}];
 const project=await rpc(page,'projectCreate',{name:'历史详情页签',description:'真实运行报告',config:c});
 const first=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'history-tools-first',projects:[{projectId:project.summary.id,revision:1}]});const firstId=first.members[0].runId;
 await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'history-tools-stop-first',projectIds:[project.summary.id]});await expect.poll(async()=>(await rpc(page,'runGet',{runId:firstId})).lifecycle).toBe('finished');
 const second=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'history-tools-second',projects:[{projectId:project.summary.id,revision:1}]});const secondId=second.members[0].runId;
 const reads:{operation:string;input:any}[]=[];await page.route('**/api/v1/rpc',async route=>{const call=route.request().postDataJSON();if(['runHistory','runFrozen','runReport','runGet'].includes(call.operation))reads.push(call);await route.continue();});
 await page.getByRole('treeitem',{name:'历史详情页签',exact:true}).click();await page.keyboard.press('Alt+5');
 const history=page.locator('.project-history'),details=page.getByRole('dialog',{name:'历史运行详情',exact:true}),tabs=details.getByRole('tablist',{name:'运行历史工具',exact:true}),panel=details.getByRole('tabpanel');
 const close=async()=>{await details.getByRole('button',{name:'关闭历史运行详情',exact:true}).click();await expect(details).toHaveCount(0);};
 const open=async(id:string)=>{await history.getByRole('link',{name:`查看运行 ${id}`,exact:true}).click();await expect(details).toBeVisible();};
 await expect(history.locator('tbody tr')).toHaveCount(2);await expect(details).toHaveCount(0);expect(reads.filter(r=>['runFrozen','runReport'].includes(r.operation))).toEqual([]);
 // A row is also a keyboard action; the list stays in place behind its detail drawer.
 const newest=history.locator('tbody tr').first();await newest.focus();await page.keyboard.press('Enter');await expect(details).toBeVisible();
 await expect(tabs.getByRole('tab')).toHaveCount(3);await expect(panel).toContainText(secondId);await expect(panel.getByText('history-tools-second',{exact:true})).toBeVisible();await tabs.getByRole('tab',{name:'运行报告',exact:true}).click();await expect(panel).toContainText('最终报告待生成');expect(reads.filter(r=>r.operation==='runReport')).toEqual([]);await tabs.getByRole('tab',{name:'运行摘要',exact:true}).click();
 await close();await open(firstId);await expect(panel).toContainText(firstId);await tabs.getByRole('tab',{name:'运行报告',exact:true}).click();await expect(panel.locator('.json-view')).toContainText(firstId);expect(reads.filter(r=>r.operation==='runReport').map(r=>r.input.runId)).toEqual([firstId]);
 const download=page.waitForEvent('download');await panel.getByRole('button',{name:'下载报告',exact:true}).click();const report=JSON.parse(await readFile((await (await download).path())!,'utf8'));expect(report.runId).toBe(firstId);
 await tabs.getByRole('tab',{name:'冻结配置',exact:true}).click();await panel.getByRole('textbox',{name:'JSON 详情',exact:true}).press('ControlOrMeta+End');await expect(panel.locator('.json-view')).toContainText('7626');expect(reads.filter(r=>r.operation==='runFrozen').map(r=>r.input.runId)).toEqual([firstId]);
 await close();await open(secondId);await expect.poll(()=>reads.filter(r=>r.operation==='runFrozen').map(r=>r.input.runId)).toEqual([firstId,secondId]);await expect(details.locator('.history-run-context')).toContainText(secondId);
 await tabs.getByRole('tab',{name:'运行摘要',exact:true}).click();await expect(panel).toContainText(secondId);await close();
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  for(const width of [1440,800,640]){
   await page.setViewportSize({width,height:1000});const projects=page.getByRole('button',{name:'项目窗口',exact:true});if(width<1000&&await projects.getAttribute('aria-pressed')==='true')await projects.click();
   const layout=await history.evaluate(element=>{const scroll=element.querySelector('.table__scroll-container')!;return {outerOverflow:element.scrollHeight-element.clientHeight,tableScrollable:scroll.scrollWidth>scroll.clientWidth,footerBottom:element.querySelector('.history-pagination')!.getBoundingClientRect().bottom,bottom:element.getBoundingClientRect().bottom};});
   expect(layout.outerOverflow).toBeLessThanOrEqual(1);expect(layout.footerBottom).toBeLessThanOrEqual(layout.bottom+1);
   await open(secondId);await tabs.getByRole('tab',{name:'运行摘要',exact:true}).focus();await page.keyboard.press('End');await expect(tabs.getByRole('tab',{name:'冻结配置',exact:true})).toHaveAttribute('aria-selected','true');await page.keyboard.press('Home');await expect(panel).toContainText(secondId);await expectFit(page);await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-history-details-${width}.png`});await close();
  }
  await page.setViewportSize({width:1440,height:1000});if(await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='false')await page.getByRole('button',{name:'项目窗口',exact:true}).click();await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-history-list.png`});
 }
 await page.keyboard.press('Alt+2');await page.waitForTimeout(100);const hiddenCounts=reads.length;await page.waitForTimeout(3300);expect(reads).toHaveLength(hiddenCounts);await page.getByRole('tab',{name:'历史详情页签 / 运行历史',exact:true}).click();await expect(details).toHaveCount(0);await expect(history.locator('tr.history-row-current')).toContainText(secondId);await open(secondId);await expect(panel).toContainText(secondId);await expect(tabs.getByRole('tab',{name:'运行摘要',exact:true})).toHaveAttribute('aria-selected','true');
 await details.getByRole('button',{name:'打开终端监控',exact:true}).click();await expect(details).toHaveCount(0);await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(1);const drawer=await runDetails(page);await expect(drawer).toContainText(secondId);await closeRunDetails(page);
 await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'history-tools-final-stop',projectIds:[project.summary.id]});
});

// Compare against the installed library's layered CSS, without any application
// selectors. This catches both global legacy leaks and page-level skin overrides.
test('HeroUI official theme and controls retain the library palette and skin in both themes',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await register(page,`heroui-skin-${Date.now()}`);
 const name='迁移的长期运行测试项目 / TCP UDP 2011 2013 2019 / 很长的项目名称';
 await rpc(page,'projectCreate',{name,description:'默认组件外观回归',config:config()});
 await page.getByRole('treeitem',{name,exact:true}).click();await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();
 const evidence=[];
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);await page.mouse.move(0,0);await page.locator('body').click({position:{x:1,y:1}});
  const documentBar=page.locator('.ide-editor>.project-tabs-container');await expect(documentBar).toHaveCount(1);
  await expect(documentBar).toHaveCSS('background-color','rgba(0, 0, 0, 0)');await expect(documentBar).toHaveCSS('border-top-left-radius','0px');
  const documentTab=documentBar.getByRole('tab',{selected:true});await expect(documentTab).toHaveCSS('border-top-left-radius','0px');
  await expect(documentTab.locator('[data-slot="tabs-indicator"]')).toHaveCSS('height','2px');
  const differences=await page.evaluate(async()=>{
   const library=Array.from(document.styleSheets).flatMap(sheet=>Array.from(sheet.cssRules)).filter(rule=>/^@(layer|property)\b/.test(rule.cssText)).map(rule=>rule.cssText).join('\n');
   if(!library.includes('.input'))throw new Error('Missing installed HeroUI component CSS');
   const frame=document.createElement('iframe');frame.style.cssText=`position:fixed;left:0;top:0;width:${innerWidth}px;height:1000px;opacity:0;pointer-events:none;z-index:-1`;document.body.append(frame);
   const ref=frame.contentDocument!;ref.open();ref.write('<!doctype html><html><head></head><body></body></html>');ref.close();
   const style=ref.createElement('style');style.textContent=library;ref.head.append(style);
   ref.documentElement.className=document.documentElement.className;ref.documentElement.dataset.theme=document.documentElement.dataset.theme;
   const root=getComputedStyle(document.documentElement);
   ref.body.style.fontFamily=getComputedStyle(document.body).fontFamily;
   const props=['borderTopLeftRadius','borderBottomRightRadius','borderTopWidth','borderTopColor','backgroundColor','boxShadow','outlineStyle','outlineWidth','outlineColor','outlineOffset','paddingTop','paddingRight','paddingBottom','paddingLeft','fontSize','fontWeight','lineHeight','opacity','color'] as const;
   const result:{component:string;state:string;actual:Record<string,string>;library:Record<string,string>}[]=[];
   const libraryTheme=ref.defaultView!.getComputedStyle(ref.documentElement);
   for(const token of ['background','foreground','surface','surface-secondary','overlay','field-background','field-foreground','field-hover','field-focus','muted','border','default','accent','accent-hover','success','warning','danger']){
    const actual=root.getPropertyValue(`--${token}`).trim(),expected=libraryTheme.getPropertyValue(`--${token}`).trim();
    if(actual!==expected)result.push({component:'theme',state:token,actual:{value:actual},library:{value:expected}});
   }
   for(const [token,official]of Object.entries({background:'background',panel:'surface',foreground:'foreground',muted:'muted',border:'border',raised:'surface-secondary',accent:'accent',input:'field-background'})){
    const actual=root.getPropertyValue(`--wb-${token}`).trim(),expected=libraryTheme.getPropertyValue(`--${official}`).trim();
    if(actual!==expected)result.push({component:'workbench-theme',state:token,actual:{value:actual},library:{value:expected}});
   }
   const samples:[string,string][]=[['input','input[aria-label="公共主机"]'],['button','.project-section-toolbar .wb-button'],['select','.project-connection-settings [data-slot="select-trigger"]'],['tab','.project-tool-tabs [role="tab"][aria-selected="true"]'],['indicator','.project-tool-tabs .tabs__indicator'],['column','.project-group-table thead th'],['cell','.project-group-table tbody td']];
   function skin(el:Element){const css=el.ownerDocument.defaultView!.getComputedStyle(el);return Object.fromEntries(props.map(p=>[p,css[p]]));}
   for(const [component,selector]of samples){
    const actual=document.querySelector<HTMLElement>(selector)!;if(!actual)throw new Error(`Missing ${selector}`);
    const source=(component==='select'?actual.closest('.label'):null)??actual.closest('.table-root, .tabs, .wb-select')??actual;
    const clone=source.cloneNode(true) as HTMLElement;ref.body.append(clone);
    const reference=source===actual?clone:clone.querySelector<HTMLElement>(selector.split(' ').at(-1)!)!;
    // Mirror semantic palette values only; the reference keeps the library skin.
    if(component==='button')for(const token of ['default','default-hover','default-foreground','accent','accent-hover','accent-foreground','accent-soft-foreground'])reference.style.setProperty(`--${token}`,getComputedStyle(actual).getPropertyValue(`--${token}`));
    const compare=(state:string)=>{const a=skin(actual),b=skin(reference);if(JSON.stringify(a)!==JSON.stringify(b))result.push({component,state,actual:a,library:b});};
    compare('normal');
    if(component==='input'){
     (actual as HTMLInputElement).disabled=true;(reference as HTMLInputElement).disabled=true;compare('disabled');(actual as HTMLInputElement).disabled=false;(reference as HTMLInputElement).disabled=false;
     actual.focus();const focused=skin(actual);reference.focus();const referenceFocused=skin(reference);if(JSON.stringify(focused)!==JSON.stringify(referenceFocused))result.push({component,state:'focused',actual:focused,library:referenceFocused});
     actual.blur();reference.blur();
    }
    clone.remove();
   }
   frame.remove();return result;
  });
  expect(differences).toEqual([]);evidence.push({theme,compared:['input:normal/disabled/focused','button','select','tab','indicator','table:column/cell'],differences});
  for(const width of [1440,800]){
   await page.setViewportSize({width,height:1000});
   await page.getByRole('tab',{name:`${name} / 终端配置`,exact:true}).click();
   const tab=page.getByRole('tab',{name:`${name} / 终端配置`,exact:true});
   await expect.poll(()=>tab.evaluate(el=>{const label=el.querySelector<HTMLElement>('.project-tab-name')!,close=el.querySelector('.project-tab-close')!;const l=label.getBoundingClientRect(),c=close.getBoundingClientRect(),t=el.getBoundingClientRect(),s=el.closest('[role="tablist"]')!.parentElement!.getBoundingClientRect();return getComputedStyle(label).whiteSpace==='nowrap'&&label.scrollWidth>label.clientWidth&&l.height<24&&l.top>=t.top&&l.bottom<=t.bottom&&c.right<=s.right+1;})).toBe(true);
   await expectFit(page);
  }
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-heroui-default-${theme}.png`});
 }
 await mkdir('artifacts/validation',{recursive:true});await writeFile('artifacts/validation/heroui-default-skin.json',JSON.stringify({at:new Date().toISOString(),source:'Installed @heroui/styles default theme and layered CSS in an isolated iframe; only button semantic roles are mapped',evidence},null,2));
});

test('group rows expand an adjacent editor and preserve phone strings, overrides, project identity and deletion',async({page})=>{
 await register(page,`group-table-${Date.now()}`);
 const c=config();c.resources['scenarios/location.json']='{"formatVersion":1,"name":"group","steps":[]}';
 const a=await rpc(page,'projectCreate',{name:'分组表格 A',description:'摘要与编辑',config:c});
 await rpc(page,'projectCreate',{name:'分组表格 B',description:'独立草稿',config:config()});
 await page.getByRole('treeitem',{name:'分组表格 A',exact:true}).click();await page.keyboard.press('Alt+2');
 const table=page.locator('.project-group-table');const rows=table.locator('.project-group-row');
 await expect(rows).toHaveCount(3);await expect(table.locator('input')).toHaveCount(0);
 await expect(table.locator('.table-root')).toHaveClass(/table-root--primary/);
 await expect(rows.nth(2)).toContainText('00000000015800000001');
 await expect(page.getByRole('button',{name:/^保存/})).toBeDisabled();
 await rows.first().getByText('2011 TCP',{exact:true}).click();
 await expect(rows.first().locator('xpath=following-sibling::tr[1]')).toHaveClass(/project-group-detail-row/);
 await expect(table.locator('.project-group-detail-row')).toHaveCount(1);
 await expect(table.locator('.project-group-detail-row > td')).toHaveAttribute('colspan','6');
 await expect(page.getByLabel('分组 1 名称',{exact:true})).toHaveValue('2011 TCP');
 await page.getByLabel('分组 1 名称',{exact:true}).click();await page.keyboard.press('ArrowRight');
 await expect(page.locator('.project-group-editor')).toHaveAttribute('aria-label','编辑分组 1');
 await rows.first().getByText('2011 TCP',{exact:true}).click();await expect(page.locator('.project-group-editor')).toHaveCount(0);
 await rows.first().getByText('2011 TCP',{exact:true}).click();await expect(page.locator('.project-group-editor')).toHaveCount(1);
 await page.getByRole('button',{name:'收起分组 1',exact:true}).click();await expect(page.locator('.project-group-editor')).toHaveCount(0);
 await page.getByRole('button',{name:'编辑分组 3',exact:true}).click();
 await expect(rows.nth(2)).toHaveAttribute('data-detail-expanded','true');
 await expect(rows.nth(2).locator('xpath=following-sibling::tr[1]')).toHaveClass(/project-group-detail-row/);
 await expect(page.getByLabel('分组 3 名称',{exact:true})).toBeFocused();
 await expect(page.getByRole('button',{name:/^保存/})).toBeDisabled();
 await page.getByLabel('分组 3 起始号码',{exact:true}).fill('00000000015800000007');
 await page.getByLabel('分组 3 结束号码',{exact:true}).fill('00000000015800000010');
 await page.getByLabel('分组 3 数量',{exact:true}).fill('4');
 await choose(page,'分组 3 服务器来源','custom');await choose(page,'分组 3 传输','udp');await page.getByLabel('分组 3 主机',{exact:true}).fill('198.51.100.23');await page.getByLabel('分组 3 端口',{exact:true}).fill('3730');
 await choose(page,'分组 3 场景','scenarios/location.json');
 await choose(page,'分组 3 传输','tcp');await expect(rows.nth(2).locator('.chip')).toHaveText('TCP');await expect(page.getByLabel('分组 3 端口',{exact:true})).toHaveValue('3730');await choose(page,'分组 3 传输','udp');
 await page.getByRole('treeitem',{name:'分组表格 B',exact:true}).click();await page.keyboard.press('Alt+2');await expect(page.locator('.project-group-editor')).toHaveCount(0);
 await page.getByRole('tab',{name:'分组表格 A / 终端配置',exact:true}).click();await expect(page.getByLabel('分组 3 起始号码',{exact:true})).toHaveValue('00000000015800000007');
 await page.getByRole('button',{name:'添加分组',exact:true}).click();await expect(page.getByLabel('分组 4 名称',{exact:true})).toBeFocused();await page.getByLabel('分组 4 名称',{exact:true}).fill('待删除分组');
 await page.getByRole('button',{name:'删除分组 1',exact:true}).click();await expect(rows).toHaveCount(3);await expect(page.getByLabel('分组 3 名称',{exact:true})).toHaveValue('待删除分组');
 await expect(rows.nth(2).locator('xpath=following-sibling::tr[1]')).toHaveClass(/project-group-detail-row/);
 await page.getByRole('button',{name:'删除分组 3',exact:true}).click();await expect(rows).toHaveCount(2);await expect(page.locator('.project-group-editor')).toHaveCount(0);
 await page.getByRole('button',{name:'编辑分组 2',exact:true}).click();await expect(page.locator('button[aria-label="分组 2 场景"]')).toContainText('group');await expect(page.locator('.project-group-editor .scenario-reference')).toHaveText('scenarios/location.json');await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 await expect(page.locator('.project-group-editor')).toHaveCount(0);await expect(table.locator('input')).toHaveCount(0);
 await page.getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 const saved=(await rpc(page,'projectGet',{projectId:a.summary.id})).revision.config.profile.groups;
 expect(saved[0]).toEqual(c.profile.groups[1]);expect(saved[1]).toEqual({...c.profile.groups[2],count:4,range:{start:'00000000015800000007',end:'00000000015800000010'},server:{transport:'udp',host:'198.51.100.23',port:3730},scenario:'scenarios/location.json'});
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  for(const width of [1440,800]){await page.setViewportSize({width,height:1000});await expectFit(page);await expect(rows.last()).toContainText('00000000015800000010');}
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-group-table.png`});
 }
});

test('group range capacity is explained beside the count and explicit repair preserves phone strings',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await register(page,`range-capacity-${Date.now()}`);
 const c=config();c.profile.groups=[c.profile.groups[2]];
 const project=await rpc(page,'projectCreate',{name:'号段容量校验',description:'',config:c});
 await page.getByRole('treeitem',{name:'号段容量校验',exact:true}).click();await page.keyboard.press('Alt+2');await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();
 const basics=page.getByRole('region',{name:'分组 1基础信息与号段',exact:true});
 const count=page.getByLabel('分组 1 数量',{exact:true}),end=page.getByLabel('分组 1 结束号码',{exact:true});
 await basics.getByText('起始号码',{exact:true}).click();await expect(page.getByLabel('分组 1 起始号码',{exact:true})).toBeFocused();
 await count.fill('100');await count.press('Tab');
 await expect(count).toHaveAttribute('aria-invalid','true');
 await expect(basics).toContainText('当前号段最多容纳 40 个终端，已设置 100 个');
 await expect(page.locator('.project-group-row')).toContainText('号段待检查');
 await expect(end).toHaveValue('00000000015800000040');
 let saves=0;page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')&&request.postDataJSON()?.operation==='projectSave')saves++;});
 await page.getByRole('button',{name:/^保存/}).click();
 await expect(page.getByRole('alert')).toContainText('分组 1（2019 TCP）：当前号段最多容纳 40 个终端，已设置 100 个');
 expect(saves).toBe(0);expect((await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(1);
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);await page.setViewportSize({width:1440,height:1000});await expectFit(page);
  await expect.poll(()=>basics.getByRole('radiogroup',{name:'分组 1 协议版本',exact:true}).locator('[data-slot=radio-content]').evaluateAll(elements=>new Set(elements.map(el=>Math.round(el.getBoundingClientRect().top))).size)).toBe(1);
  await basics.scrollIntoViewIfNeeded();await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-group-range-error.png`});
 }
 await basics.getByRole('button',{name:'按数量计算结束号码',exact:true}).click();
 await expect(end).toHaveValue('00000000015800000100');await expect(count).not.toHaveAttribute('aria-invalid','true');
 await expect(basics.locator('.group-basics-range-state')).toContainText('100 个');
 await expect(basics.locator('.group-basics-allocation')).toContainText('00000000015800000100');
 await choose(page,'分组 1 协议版本','2013');await expect(basics).toContainText('2013 终端号码最多 12 位');await expect(end).toHaveValue('00000000015800000100');
 await choose(page,'分组 1 协议版本','2019');
 for(const width of [800,640]){
  await page.setViewportSize({width,height:1000});await expectFit(page);await end.scrollIntoViewIfNeeded();await expect(end).toBeInViewport();
  await expect.poll(()=>basics.evaluate(el=>{const bounds=el.getBoundingClientRect();return Array.from(el.querySelectorAll('input,[data-slot=number-field-group]')).every(input=>input.getBoundingClientRect().right<=bounds.right+1);})).toBe(true);
 }
 await page.setViewportSize({width:1440,height:1000});
 await page.getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 const saved=await rpc(page,'projectGet',{projectId:project.summary.id});
 expect(saved.revision.config.profile.groups[0]).toEqual({...c.profile.groups[0],count:100,range:{start:'00000000015800000001',end:'00000000015800000100'}});
 expect(saved.revision.config.serverDefaults).toEqual(c.serverDefaults);expect(saved.summary.revision).toBe(2);expect(saves).toBe(1);expect(errors).toEqual([]);
 for(const theme of ['dark','light']){await choose(page,'主题',theme);await basics.scrollIntoViewIfNeeded();await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-${theme}-group-range-valid.png`});}
});

test('inline terminal group fields retain the caret during middle edits across all editions',async({page})=>{
 await register(page,`group-caret-${Date.now()}`);const c=config();
 c.profile.groups=(['2011','2013','2019'] as const).map(version=>({name:`分组-${version}`,version,range:{start:version==='2019'?'00000000015800000001':version==='2013'?'013900000001':'013800000001',end:version==='2019'?'00000000015800000100':version==='2013'?'013900000100':'013800000100'},count:1}));
 const project=await rpc(page,'projectCreate',{name:'分组输入光标',description:'',config:c});await page.getByRole('treeitem',{name:'分组输入光标',exact:true}).click();await page.keyboard.press('Alt+2');
 async function editMiddle(input:Locator,original:string){
  const node=await input.elementHandle();await input.focus();await input.evaluate((element:HTMLInputElement)=>element.setSelectionRange(4,6));
  await page.keyboard.type('98');let value=original.slice(0,4)+'98'+original.slice(6);await expect(input).toHaveValue(value);
  expect(await input.evaluate((element:HTMLInputElement)=>[element.selectionStart,element.selectionEnd])).toEqual([6,6]);
  await page.keyboard.press('Backspace');value=value.slice(0,5)+value.slice(6);await expect(input).toHaveValue(value);expect(await input.evaluate((element:HTMLInputElement)=>element.selectionStart)).toBe(5);
  await page.keyboard.press('Delete');value=value.slice(0,5)+value.slice(6);await expect(input).toHaveValue(value);expect(await input.evaluate((element:HTMLInputElement)=>element.selectionStart)).toBe(5);
  await input.evaluate((element:HTMLInputElement)=>element.setSelectionRange(2,4));await page.keyboard.type('67');value=value.slice(0,2)+'67'+value.slice(4);await expect(input).toHaveValue(value);
  expect(await input.evaluate((element:HTMLInputElement)=>[element.selectionStart,element.selectionEnd])).toEqual([4,4]);await expect(input).toBeFocused();expect(await input.evaluate((element,original)=>element===original,node)).toBe(true);
  await input.fill(original);
 }
 for(const [index,group] of c.profile.groups.entries()){
  await page.getByRole('button',{name:`编辑分组 ${index+1}`,exact:true}).click();
  await editMiddle(page.getByLabel(`分组 ${index+1} 起始号码`,{exact:true}),group.range.start);
  await editMiddle(page.getByLabel(`分组 ${index+1} 结束号码`,{exact:true}),group.range.end);
  await editMiddle(page.getByLabel(`分组 ${index+1} 名称`,{exact:true}),group.name!);
 }
 await choose(page,'分组 3 服务器来源','custom');const host=page.getByLabel('分组 3 主机',{exact:true});await host.fill('example.test');await editMiddle(host,'example.test');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();await page.getByRole('button',{name:'编辑分组 3',exact:true}).click();await expect(page.getByLabel('分组 3 结束号码',{exact:true})).toHaveValue(c.profile.groups[2].range.end);
 await page.getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 const saved=await rpc(page,'projectGet',{projectId:project.summary.id});expect(saved.revision.config.profile.groups.map((group:any)=>group.range)).toEqual(c.profile.groups.map(group=>group.range));
});

test('a long group table opens the editor beside the clicked row and switches without losing draft edits',async({page})=>{
 await register(page,`inline-groups-${Date.now()}`);
 const c=config();c.profile.groups=Array.from({length:30},(_,i)=>({name:`分组-${i+1}`,version:'2019',range:{start:`000000000158${String(i+1).padStart(8,'0')}`,end:`000000000158${String(i+1).padStart(8,'0')}`},count:1}));
 await rpc(page,'projectCreate',{name:'多分组行内编辑',description:'行下展开',config:c});
 await page.getByRole('treeitem',{name:'多分组行内编辑',exact:true}).click();await page.keyboard.press('Alt+2');
 const table=page.locator('.project-group-table'),rows=table.locator('.project-group-row'),editor=table.locator('.project-group-editor');
 await expect(rows).toHaveCount(30);
 await rows.first().getByText('分组-1',{exact:true}).click();await expect(editor).toHaveCount(1);
 await expect(rows.first().locator('xpath=following-sibling::tr[1]')).toContainText('编辑分组 1');
 await expect(page.getByLabel('分组 1 名称',{exact:true})).toBeInViewport();
 await page.getByLabel('分组 1 名称',{exact:true}).fill('首行未保存修改');
 await rows.first().getByText('首行未保存修改',{exact:true}).click();await expect(editor).toHaveCount(0);
 await rows.first().getByText('首行未保存修改',{exact:true}).click();await expect(page.getByLabel('分组 1 名称',{exact:true})).toHaveValue('首行未保存修改');
 await rows.nth(1).getByText('分组-2',{exact:true}).click();await expect(editor).toHaveCount(1);
 await expect(rows.nth(1).locator('xpath=following-sibling::tr[1]')).toContainText('编辑分组 2');
 await expect(rows.first().locator('xpath=following-sibling::tr[1]')).toHaveClass(/project-group-row/);
 await expect(page.getByLabel('分组 2 名称',{exact:true})).toHaveValue('分组-2');
 await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();await expect(page.getByLabel('分组 1 名称',{exact:true})).toHaveValue('首行未保存修改');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();await expect(editor).toHaveCount(0);
 await expect(page.getByRole('button',{name:'编辑分组 1',exact:true})).toBeFocused();
 await page.getByRole('button',{name:'编辑分组 30',exact:true}).click();await expect(editor).toHaveCount(1);
 await expect(rows.last().locator('xpath=following-sibling::tr[1]')).toContainText('编辑分组 30');
 await expect(page.getByLabel('分组 30 名称',{exact:true})).toBeFocused();
 await expect(page.getByLabel('分组 30 名称',{exact:true})).toBeInViewport();
 await expect(page.getByRole('button',{name:'收起分组 30',exact:true})).toHaveAttribute('aria-expanded','true');
 await expectFit(page);
});


test('scenario picker explains built-ins, respects inherited editions and links exact project resources',async({page})=>{
 await register(page,`scenario-picker-${Date.now()}`);
 const c=config();
 const source='{ "formatVersion": 1, "name": "自定义位置", "variables": {"seed":18446744073709551615}, "steps": [] }';
 c.resources['scenarios/location.json']=source;
 const p=await rpc(page,'projectCreate',{name:'场景选择验证',description:'可发现的场景',config:c});
 await page.getByRole('treeitem',{name:'场景选择验证',exact:true}).click();await page.keyboard.press('Alt+2');
 const common=page.locator('.project-scenario-settings');
 await expect(common.locator('button[aria-label="公共场景"]')).toContainText('注册、鉴权与位置上报');
 await expect(common).toContainText('每秒上报 1 个位置点');
 await expect(page.getByRole('button',{name:/^保存/})).toBeDisabled();
 await common.locator('button[aria-label="公共场景"]').click();
 const batch=page.getByRole('listbox').locator('[data-value="builtin:batch-location-normal"]');
 await expect(batch).toHaveAttribute('aria-disabled','true');await expect(batch).toContainText('2011 不支持 0x0704');
 await expect(page.getByRole('listbox').getByRole('group',{name:'项目场景 · 当前项目资源',exact:true})).toContainText('自定义位置');
 await page.getByRole('listbox').press('Escape');await expect(page.getByRole('listbox')).toHaveCount(0);await expect(page.getByRole('button',{name:/^保存/})).toBeDisabled();
 // Once 2011 has its own single-position scene, the inherited public scene may use 0x0704.
 await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();
 await choose(page,'分组 1 场景','builtin:register-location');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 await choose(page,'公共场景','builtin:batch-location-normal');
 await expect(common).toContainText('每批 10 点');
 const rows=page.locator('.project-group-row');await expect(rows.first()).toContainText('注册、鉴权与位置上报');await expect(rows.nth(1)).toContainText('批量位置上报');
 await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();
 const groupScenario=page.locator('.project-group-editor .project-scenario-settings');
 await expect(groupScenario).toContainText('独立选择');await expect(groupScenario.getByRole('button',{name:'恢复继承',exact:true})).toBeDisabled();await expect(groupScenario).toContainText('无法继承项目默认场景');await expect(groupScenario).toContainText('2011 不支持 0x0704');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 await page.getByRole('button',{name:'编辑分组 2',exact:true}).click();
 await expect(page.locator('button[aria-label="分组 2 场景"]')).toContainText('继承 · 批量位置上报');
 await expect(groupScenario).toContainText('继承默认');await expect(groupScenario.getByRole('button',{name:'恢复继承',exact:true})).toHaveCount(0);
 await choose(page,'分组 2 场景','scenarios/location.json');
 await expect(groupScenario).toContainText('独立选择');
 await groupScenario.locator('.scenario-picker-heading').getByRole('button',{name:'编辑此场景',exact:true}).click();
 await expectProjectScenePath(page,'scenarios/location.json');
 await expect((await sceneSource(page))).toHaveText(source,{useInnerText:true});
 await page.getByRole('tab',{name:'场景选择验证 / 终端配置',exact:true}).click();
 await groupScenario.getByRole('button',{name:'恢复继承',exact:true}).click();
 await expect(page.locator('button[aria-label="分组 2 场景"]')).toContainText('继承 · 批量位置上报');await expect(groupScenario).toContainText('继承默认');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 await page.getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 const saved=(await rpc(page,'projectGet',{projectId:p.summary.id})).revision.config;
 expect(saved.profile.scenario).toBe('builtin:batch-location-normal');expect(saved.profile.groups[0].scenario).toBe('builtin:register-location');expect(saved.profile.groups[1].scenario).toBeUndefined();expect(saved.resources['scenarios/location.json']).toBe(source);
});

test('scenario templates create editable resources without hand-written JSON and keep per-project form drafts',async({page},testInfo)=>{
 await register(page,`scenario-authoring-${Date.now()}`);
 const c=config();c.resources['scenarios/location.json']='{"formatVersion":1,"name":"原有资源","variables":{"exact":18446744073709551615},"steps":[]}';
 const a=await rpc(page,'projectCreate',{name:'模板项目 A',description:'',config:c});
 await rpc(page,'projectCreate',{name:'模板项目 B',description:'',config:config()});
 await page.getByRole('treeitem',{name:'模板项目 A',exact:true}).click();await page.keyboard.press('Alt+3');
 await page.getByRole('button',{name:'新建场景',exact:true}).click();
 await expect(page.getByRole('tab',{name:'可视化编排',exact:true})).toHaveAttribute('aria-selected','true');
 await expect(page.getByRole('form',{name:'从模板新建场景'})).toHaveCount(0);
 await expect(page.locator('.scenario-step-item')).toHaveCount(0);
 await page.getByRole('button',{name:'添加步骤',exact:true}).click();await page.getByRole('menuitem',{name:'建立连接',exact:true}).click();
 await expect(page.getByRole('button',{name:'编辑步骤 connect',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'从模板开始',exact:true}).click();
 await page.getByRole('button',{name:'返回可视化编排',exact:true}).click();
 await expect(page.getByRole('button',{name:'编辑步骤 connect',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'从模板开始',exact:true}).click();
 await expect(page.getByLabel('新场景资源路径',{exact:true})).toHaveValue('scenarios/location-2.json');
 await choose(page,'场景模板','batch-location-blind');
 await expect(page.getByRole('checkbox',{name:'同时设为公共场景',exact:true})).toBeDisabled();
 await expect(page.getByRole('form',{name:'从模板新建场景'})).toContainText('继承公共场景的分组包含 2011');
 await choose(page,'场景模板','register-location');
 await page.getByLabel('场景名称',{exact:true}).fill('我的位置上报');await page.getByLabel('位置上报间隔',{exact:true}).fill('2s');
 await page.getByLabel('起始纬度（度）',{exact:true}).fill('-33.123456');
 await page.getByRole('button',{name:'编写指南',exact:true}).click();
 await page.getByRole('tab',{name:'步骤速查',exact:true}).click();await expect(page.getByRole('button',{name:/步骤类型速查$/})).toBeVisible();
 await choose(page,'步骤类型速查','extract');await expect(page.getByLabel('步骤字段说明',{exact:true})).toContainText('authenticationCode');
 await page.getByRole('tab',{name:'资源编辑',exact:true}).click();
 await expect(page.getByLabel('场景名称',{exact:true})).toHaveValue('我的位置上报');
 await page.getByRole('treeitem',{name:'模板项目 B',exact:true}).click();await page.keyboard.press('Alt+3');await expect(page.getByRole('form',{name:'从模板新建场景'})).toHaveCount(0);
 await page.getByRole('tab',{name:'模板项目 A / 场景资源',exact:true}).click();await expect(page.getByLabel('位置上报间隔',{exact:true})).toHaveValue('2s');
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  for(const width of [1440,800,640]){
   await page.setViewportSize({width,height:1000});
   if(width<1000&&await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();
   await page.getByRole('form',{name:'从模板新建场景',exact:true}).scrollIntoViewIfNeeded();await expectFit(page);await page.screenshot({path:testInfo.outputPath(`scenario-template-${theme}-${width}.png`),animations:'disabled'});
  }
  await page.setViewportSize({width:1440,height:1000});if(await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='false')await page.getByRole('button',{name:'项目窗口',exact:true}).click();
 }
 await setChecked(page,'同时设为公共场景');await page.getByRole('button',{name:'预览生成的 JSON',exact:true}).click();
 await expect(page.getByLabel('模板生成预览编辑器',{exact:true})).toContainText('我的位置上报');
 await page.getByRole('button',{name:'创建并进入编排',exact:true}).click();
 await expectProjectScenePath(page,'scenarios/location-2.json');
 await expect(page.getByLabel('场景基础格式检查',{exact:true})).toContainText('基础检查通过');
 await page.getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 const saved=(await rpc(page,'projectGet',{projectId:a.summary.id})).revision.config;
 expect(saved.resources['scenarios/location.json']).toBe(c.resources['scenarios/location.json']);expect(saved.profile.scenario).toBe('scenarios/location-2.json');
 const generated=JSON.parse(saved.resources['scenarios/location-2.json']);expect(generated.name).toBe('我的位置上报');
 const locations=generated.steps.find((step:any)=>step.id==='locations');expect(locations.interval).toBe('2s');
 expect(locations.steps[0].config.base.latitude).toBe(33123456);expect(locations.steps[0].config.base.status).toBe(7);
});

test('scenario guide separates chapters and retains lookups without changing project drafts',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await register(page,`guide-${Date.now()}`);
 const project=await rpc(page,'projectCreate',{name:'场景指南项目',description:'',config:config()});
 await page.getByRole('treeitem',{name:'场景指南项目',exact:true}).click();await page.keyboard.press('Alt+3');
 await page.getByRole('tab',{name:'编写指南',exact:true}).click();
 const guide=page.getByLabel('场景编写指南',{exact:true});
 await expect(guide.getByLabel('最小完整场景示例编辑器',{exact:true})).toBeVisible();
 await expect(guide.getByLabel('步骤字段说明',{exact:true})).toHaveCount(0);
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  for(const section of ['文档结构','步骤速查','报文示例','执行规则']){
   await guide.getByRole('tab',{name:section,exact:true}).click();
   if(section==='步骤速查'){
    await guide.getByRole('button',{name:/步骤类型速查$/}).click();
    const options=page.getByRole('listbox',{name:/步骤类型速查/});await expect(options.locator('.scenario-step-icon')).toHaveCount(12);await expect(options.getByRole('option',{name:'wait · 等待请求应答',exact:true}).locator('.scenario-step-icon-wait')).toBeVisible();
    await page.screenshot({path:testInfo.outputPath(`guide-step-options-${theme}.png`),animations:'disabled'});await page.keyboard.press('Escape');
    await choose(page,'步骤类型速查','extract');await expect(guide.getByLabel('步骤字段说明',{exact:true})).toContainText('authenticationCode');
    await expect(guide.getByLabel('步骤字段说明',{exact:true}).locator('.chip--warning').first()).toHaveText('必填');await expect(guide.getByLabel('步骤字段说明',{exact:true}).locator('.chip--success')).toHaveText('可选');
   }
   if(section==='报文示例'){await choose(page,'常用报文示例','batchLocation');await expect(guide).toContainText('0x0704 仅支持 2013 / 2019');}
   if(section!=='执行规则'){
    const geometry=await guide.locator('.scenario-guide-card').evaluate(card=>{const bounds=card.getBoundingClientRect(),heading=card.querySelector('.card__header')!.getBoundingClientRect();return {top:heading.top-bounds.top,left:heading.left-bounds.left,header:heading.height};});
    expect(geometry.top).toBeCloseTo(16,0);expect(geometry.left).toBeCloseTo(16,0);expect(geometry.header).toBeLessThanOrEqual(64);
   }
   await expectFit(page);await page.screenshot({path:testInfo.outputPath(`guide-${theme}-${section}.png`),animations:'disabled'});
  }
 }
 await guide.getByRole('tab',{name:'步骤速查',exact:true}).click();
 await page.getByRole('tab',{name:'资源编辑',exact:true}).click();await page.getByRole('tab',{name:'编写指南',exact:true}).click();
 await expect(guide.getByRole('tab',{name:'步骤速查',exact:true})).toHaveAttribute('aria-selected','true');
 await expect(guide.getByLabel('步骤字段说明',{exact:true})).toContainText('authenticationCode');
 for(const width of [1920,800,640]){
  await page.setViewportSize({width,height:900});
  if(await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();
  for(const section of ['文档结构','步骤速查','报文示例','执行规则']){
   await guide.getByRole('tab',{name:section,exact:true}).click();await expectFit(page);
   if(section==='执行规则'&&width===1920){const cards=await guide.locator('.scenario-guide-rules>.card').evaluateAll(cards=>cards.map(card=>{const rect=card.getBoundingClientRect();return {top:rect.top,height:rect.height};}));expect(cards).toHaveLength(4);expect(cards[0].top).toBeCloseTo(cards[1].top,0);expect(cards[2].top).toBeCloseTo(cards[3].top,0);expect(cards[2].top).toBeGreaterThan(cards[0].top);for(const card of cards)expect(card.height).toBeCloseTo(cards[0].height,0);}
   await page.screenshot({path:testInfo.outputPath(`guide-${width}-${section}.png`),animations:'disabled'});
  }
 }
 await expect(page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/})).toBeDisabled();
 expect((await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(1);expect(errors).toEqual([]);
});

test('account library creates servers and template scenes, binds projects and explicitly updates pinned versions',async({page})=>{
 await register(page,`library-${Date.now()}`);
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();
 await page.getByRole('button',{name:'新建服务器',exact:true}).click();
 await page.getByLabel('资源名称',{exact:true}).fill('联调环境');
 await page.getByLabel('TCP 端口',{exact:true}).fill('7626');
 await page.getByLabel('UDP 端口',{exact:true}).fill('7627');
 await page.getByRole('button',{name:'保存公共资源',exact:true}).click();
 const createdServer=page.getByRole('button',{name:'展开编辑资源 联调环境',exact:true});
 await expect(createdServer).toBeVisible();await expect(createdServer).toHaveAttribute('aria-expanded','false');
 await expect(page.getByRole('region',{name:'公共资源编辑',exact:true})).toHaveCount(0);
 await createdServer.click();
 await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeVisible();
 await expect(page.getByLabel('TCP 端口',{exact:true})).toHaveValue('7626');
 await expect(page.getByLabel('UDP 端口',{exact:true})).toHaveValue('7627');
 const server=(await rpc(page,'sharedResourceList',{kind:'server',offset:0,limit:20})).entries[0];
 await page.getByRole('tab',{name:'场景库',exact:true}).click();
 await page.getByRole('button',{name:'新建场景',exact:true}).click();
 await page.getByLabel('资源名称',{exact:true}).fill('公共定位');
 await expect(page.getByRole('tab',{name:'可视化编排',exact:true})).toHaveAttribute('aria-selected','true');
 await expect(page.getByRole('form',{name:'从模板新建场景'})).toHaveCount(0);
 await page.getByRole('button',{name:'更多场景操作',exact:true}).click();await page.getByRole('menuitem',{name:'从模板开始',exact:true}).click();
 await expect(page.getByLabel('同时设为公共场景',{exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'生成并进入编排',exact:true}).click();
 await page.getByRole('button',{name:'保存公共资源',exact:true}).click();
 await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeVisible();
 const scene=(await rpc(page,'sharedResourceList',{kind:'scenario',offset:0,limit:20})).entries[0];
 const a=await rpc(page,'projectCreate',{name:'资源使用 A',description:'',config:config()});
 const b=await rpc(page,'projectCreate',{name:'资源使用 B',description:'',config:config()});
 await page.getByRole('treeitem',{name:'资源使用 A',exact:true}).click();
 await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();
 const serverSettings=page.getByRole('region',{name:'公共服务器配置',exact:true});
 await expect(serverSettings.getByLabel('公共主机',{exact:true})).toBeVisible();await serverSettings.getByLabel('公共 TCP 端口',{exact:true}).fill('7630');
 await expect(serverSettings.locator('button[aria-label="公共场景"]')).toHaveCount(0);
 await serverSettings.getByRole('button',{name:'引用公共服务器',exact:true}).click();
 const drawer=page.getByRole('dialog',{name:'引用公共服务器',exact:true});
 await expect(drawer).toBeVisible();await page.keyboard.press('Escape');await expect(drawer).toHaveCount(0);
 await expect(serverSettings.getByRole('button',{name:'引用公共服务器',exact:true})).toBeFocused();
 await serverSettings.getByRole('button',{name:'引用公共服务器',exact:true}).click();
 const serverChoices=drawer.getByRole('grid',{name:'选择公共服务器',exact:true});
 const serverRow=serverChoices.getByRole('row').filter({hasText:'联调环境'});
 await expect(serverRow).toContainText('127.0.0.1');await expect(serverRow).toContainText('7626');await expect(serverRow).toContainText('7627');
 await serverRow.getByRole('gridcell').nth(1).click();await expect(serverRow).toHaveAttribute('aria-selected','true');
 await expect(drawer.getByRole('region',{name:'所选公共资源预览',exact:true})).toContainText('7627');
 await expect(drawer.getByRole('textbox',{name:'选用前的项目内容',exact:true})).toHaveCount(0);
 await drawer.getByRole('button',{name:'查看配置差异',exact:true}).click();
 await expect(drawer.getByRole('textbox',{name:'选用前的项目内容',exact:true})).toBeVisible();
 await expect(drawer.locator('.cm-mergeView')).toHaveCount(1);
 await expect(drawer.getByRole('textbox',{name:'选用前的项目内容',exact:true})).toHaveAttribute('aria-readonly','true');
 await expect(drawer.locator('.cm-merge-a .cm-changedLine').first()).toBeVisible();
 await expect(drawer.locator('.cm-merge-b .cm-changedLine').first()).toBeVisible();
 await drawer.getByRole('button',{name:'配置差异：下一处差异',exact:true}).click();
 await expect(drawer.locator('.code-diff-count')).toContainText('1 /');
 await drawer.getByRole('button',{name:'配置差异：自动换行',exact:true}).click();
 await expect(drawer.locator('.code-diff')).toHaveAttribute('data-wrap','true');
 await drawer.getByRole('button',{name:'查看配置差异',exact:true}).click();
 await expect(drawer.getByRole('textbox',{name:'选用前的项目内容',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'将 v1 引用写入项目草稿',exact:true}).click();
 await expect(drawer).toHaveCount(0);
 await expect(page.getByLabel('公共主机',{exact:true})).toBeDisabled();
 await choose(page,'公共场景',`shared:${scene.id}`);
 await expect(page.getByRole('region',{name:'公共场景配置',exact:true}).locator('[data-slot="select-trigger"]')).toContainText('公共定位 · v1');
 await page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/}).click();
 await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 await expect(page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/})).toBeDisabled();
 const savedA=await rpc(page,'projectGet',{projectId:a.summary.id});
 expect(savedA.revision.config.resourceBindings.some((binding:any)=>binding.resourceId===scene.id)).toBe(true);
 expect(savedA.revision.config.profile.groups[1].server.port).toBe(7627);
 let bc=await rpc(page,'sharedResourceApply',{resourceId:server.id,revision:1,target:{type:'commonServer'},config:b.revision.config});
 bc=await rpc(page,'sharedResourceApply',{resourceId:scene.id,revision:1,target:{type:'scenario',path:'scenarios/shared.json'},config:bc});bc.profile.scenario='scenarios/shared.json';
 await rpc(page,'projectSave',{projectId:b.summary.id,expectedRevision:1,name:b.summary.name,description:'',config:bc});
 // Source navigation must open this exact server, independently of the last library category.
 await page.getByRole('button',{name:'查看来源',exact:true}).first().click();
 await expect(page.getByRole('button',{name:'收起资源 联调环境',exact:true})).toBeVisible();
 await expect(page.getByRole('region',{name:'公共资源编辑',exact:true}).getByLabel('TCP 端口',{exact:true})).toHaveValue('7626');
 await page.getByLabel('TCP 端口',{exact:true}).fill('8626');await page.getByLabel('UDP 端口',{exact:true}).fill('8627');
 await page.getByRole('button',{name:'保存为 v2',exact:true}).click();
 expect((await rpc(page,'projectGet',{projectId:a.summary.id})).revision.config.profile.server.port).toBe(7626);
 await openResourceInspector(page,'项目引用');
 await setChecked(page,'更新项目 资源使用 A');await setChecked(page,'更新项目 资源使用 B');
 await page.getByRole('button',{name:'预览选中项目更新到 v2',exact:true}).click();
 const preview=page.getByRole('region',{name:'公共资源更新预览',exact:true});await expect(preview).toContainText('r2 → r3');
 await preview.getByRole('button',{name:'确认保存 2 个项目的新修订',exact:true}).click();
 for(const id of [a.summary.id,b.summary.id]){const updated=await rpc(page,'projectGet',{projectId:id});expect(updated.summary.revision).toBe(3);expect(updated.revision.config.profile.server.port).toBe(8626);expect(updated.revision.config.profile.groups[1].server.port).toBe(8627);}
 await closeResourceInspector(page);
 await page.getByRole('tab',{name:'资源使用 A / 终端配置',exact:true}).click();
 await page.getByRole('button',{name:'解除引用',exact:true}).first().click();
 await expect(page.getByLabel('公共主机',{exact:true})).toBeEnabled();await expect(page.getByLabel('公共 TCP 端口',{exact:true})).toHaveValue('8626');
 await page.getByLabel('公共主机',{exact:true}).fill('draft.example.test');
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();
 await openResourceInspector(page,'项目引用');await expect(page.getByRole('checkbox',{name:'更新项目 资源使用 A',exact:true})).toBeDisabled();await closeResourceInspector(page);
 await page.getByRole('tab',{name:'资源使用 A / 终端配置',exact:true}).click();await expect(page.getByLabel('公共主机',{exact:true})).toHaveValue('draft.example.test');
});

test('saved public resources expose project updates before editing or saving the source',async({page})=>{
 await register(page,`library-usage-${Date.now()}`);
 const resource=await rpc(page,'sharedResourceCreate',{name:'直接更新引用',description:'',data:{kind:'server',host:'127.0.0.1',tcpPort:7626,udpPort:7627}});
 let c=config();c=await rpc(page,'sharedResourceApply',{resourceId:resource.id,revision:1,target:{type:'commonServer'},config:c});
 const project=await rpc(page,'projectCreate',{name:'待更新项目',description:'',config:c});
 await rpc(page,'sharedResourceSave',{resourceId:resource.id,expectedRevision:1,name:resource.name,description:'',data:{kind:'server',host:'127.0.0.1',tcpPort:8626,udpPort:8627}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('button',{name:'展开编辑资源 直接更新引用',exact:true}).click();
 const editor=page.getByRole('region',{name:'公共资源编辑',exact:true});
 await expect(editor.getByRole('region',{name:'公共资源项目引用',exact:true})).toHaveCount(0);
 await editor.getByLabel('TCP 端口',{exact:true}).fill('9999');
 const drawer=await openResourceInspector(page,'项目引用');
 const usage=drawer.getByRole('region',{name:'公共资源项目引用',exact:true});
 await expect(usage.getByRole('grid',{name:'资源引用项目',exact:true})).toContainText('待更新项目');
 await expect(drawer).toContainText('已保存 v2');
 // A local source draft must not leak into a saved-revision project update.
 await setChecked(page,'更新项目 待更新项目');await usage.getByRole('button',{name:'预览选中项目更新到 v2',exact:true}).click();
 const preview=usage.getByRole('region',{name:'公共资源更新预览',exact:true});
 await expect(preview).toContainText('8626');await expect(preview).not.toContainText('9999');
 await expect(preview.locator('.cm-mergeView').first()).toBeVisible();
 await expect(preview.locator('.cm-merge-a .cm-changedText').first()).toBeVisible();
 await expect(preview.locator('.cm-merge-b .cm-changedText').first()).toBeVisible();
 await expect(preview.getByRole('textbox',{name:'待更新项目 更新后 1',exact:true})).toHaveAttribute('aria-readonly','true');
 await preview.getByRole('button',{name:'确认保存 1 个项目的新修订',exact:true}).click();
 await closeResourceInspector(page);
 await expect(page.getByRole('status').filter({hasText:'已更新 1 个项目'})).toBeVisible();
 const updated=await rpc(page,'projectGet',{projectId:project.summary.id});expect(updated.revision.config.profile.server.port).toBe(8626);
 expect((await rpc(page,'sharedResourceGet',{resourceId:resource.id})).revision).toBe(2);
 await expect(editor.getByLabel('TCP 端口',{exact:true})).toHaveValue('9999');
});

test('public scene dropdown refreshes the account catalogue and applies compatible fixed versions to a group',async({page})=>{
 await register(page,`library-picker-${Date.now()}`);
 const project=await rpc(page,'projectCreate',{name:'公共场景下拉验证',description:'',config:config()});
 await page.getByRole('treeitem',{name:'公共场景下拉验证',exact:true}).click();await page.keyboard.press('Alt+2');
 await page.locator('button[aria-label="公共场景"]').click();
 await expect(page.getByRole('listbox')).toContainText('尚无公共场景');await page.getByRole('listbox').press('Escape');await expect(page.getByRole('listbox')).toHaveCount(0);
 const source=await readFile('examples/scenarios/batch-location-normal.json','utf8');
 const scene=await rpc(page,'sharedResourceCreate',{name:'共享批量定位',description:'2013 和 2019 可用',data:{kind:'scenario',content:source}});
 expect(scene.compatibleVersions).toEqual(['2013','2019']);
 // Reopening the same mounted selector must refresh newly created public scenes.
 await page.locator('button[aria-label="公共场景"]').click();
 const option=page.getByRole('listbox').locator(`[data-value="shared:${scene.id}"]`);
 await expect(option).toContainText('共享批量定位');await expect(option).toContainText('v1');
 await expect(option).toHaveAttribute('aria-disabled','true');await expect(option).toContainText('当前终端包含不兼容版本');
 await page.getByRole('listbox').press('Escape');await expect(page.getByRole('listbox')).toHaveCount(0);
 await page.getByRole('button',{name:'编辑分组 2',exact:true}).click();
 await choose(page,'分组 2 场景',`shared:${scene.id}`);
 await expect(page.locator('button[aria-label="分组 2 场景"]')).toContainText('共享批量定位 · v1');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 await page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/}).click();
 await expect.poll(async()=>(await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(2);
 await expect(page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/})).toBeDisabled();
 const saved=(await rpc(page,'projectGet',{projectId:project.summary.id})).revision.config;
 expect(saved.profile.scenario).toBe('builtin:register-location');expect(saved.profile.groups[0].scenario).toBeUndefined();expect(saved.profile.groups[2].scenario).toBeUndefined();
 const path=saved.profile.groups[1].scenario;expect(saved.resources[path]).toBe(source);
 expect(saved.resourceBindings).toContainEqual({target:{type:'scenario',path},resourceId:scene.id,revision:1,name:'共享批量定位'});
 await page.getByRole('button',{name:'编辑分组 2',exact:true}).click();
 const groupScenario=page.getByRole('region',{name:'分组 2场景配置',exact:true});await expect(groupScenario).toContainText('公共资源');
 await groupScenario.getByRole('button',{name:'恢复继承',exact:true}).click();await expect(groupScenario).toContainText('继承默认');
 await expect(page.locator('button[aria-label="分组 2 场景"]')).toContainText('继承 · 注册、鉴权与位置上报');
 await page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/}).click();await expect.poll(async()=>(await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(3);await expect(page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/})).toBeDisabled();
 const restored=(await rpc(page,'projectGet',{projectId:project.summary.id})).revision.config;
 expect(restored.profile.groups[1].scenario).toBeUndefined();expect(restored.profile.groups[0]).toEqual(saved.profile.groups[0]);expect(restored.profile.groups[2]).toEqual(saved.profile.groups[2]);
 expect(restored.resources[path]).toBe(source);expect(restored.resourceBindings).toEqual(saved.resourceBindings);
});

test('scene source detach preserves references and selected editor; public resource drafts survive navigation',async({page})=>{
 await register(page,`library-draft-${Date.now()}`);
 const source='{\n"formatVersion":1,"name":"exact","variables":{"seed":18446744073709551615},"steps":[]\n}';
 const resource=await rpc(page,'sharedResourceCreate',{name:'精确场景',description:'',data:{kind:'scenario',content:source}});
 let c=await rpc(page,'sharedResourceApply',{resourceId:resource.id,revision:1,target:{type:'scenario',path:'scenes/exact.json'},config:config()});c.profile.scenario='scenes/exact.json';
 const a=await rpc(page,'projectCreate',{name:'保留场景引用',description:'',config:c});
 await page.getByRole('treeitem',{name:'保留场景引用',exact:true}).click();await page.keyboard.press('Alt+3');
 await expect((await sceneSource(page))).toHaveText(source,{useInnerText:true});
 const info=await projectSceneInfo(page);await info.getByRole('button',{name:'解除引用',exact:true}).click();await info.getByRole('button',{name:'关闭场景资源信息',exact:true}).click();
 await expectProjectScenePath(page,'scenes/exact.json');await expect((await sceneSource(page))).toHaveText(source,{useInnerText:true});
 await page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 const saved=await rpc(page,'projectGet',{projectId:a.summary.id});expect(saved.revision.config.profile.scenario).toBe('scenes/exact.json');expect(saved.revision.config.resourceBindings??[]).toEqual([]);
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('button',{name:'新建服务器',exact:true}).click();
 await page.getByLabel('资源名称',{exact:true}).fill('未保存的公共环境');
 await page.getByRole('tab',{name:'保留场景引用 / 场景资源',exact:true}).click();await page.getByRole('tab',{name:'公共资源',exact:true}).click();
 await expect(page.getByLabel('资源名称',{exact:true})).toHaveValue('未保存的公共环境');
});

test('visual scenario authoring shares source with JSON and preserves pinned project scenes',async({page})=>{
 await register(page,`visual-scenes-${Date.now()}`);
 const source=await readFile('examples/scenarios/register-location.json','utf8');
 const c=config();c.resources['scenarios/visual.json']=source;c.profile.scenario='scenarios/visual.json';
 const project=await rpc(page,'projectCreate',{name:'可视化编排验证',description:'',config:c});
 await page.getByRole('treeitem',{name:'可视化编排验证',exact:true}).click();await page.keyboard.press('Alt+3');
 await expect(page.getByRole('tab',{name:'可视化编排',exact:true})).toHaveAttribute('aria-selected','true');
 await page.getByRole('button',{name:'编辑步骤 heartbeats',exact:true}).click();
 await page.getByLabel('显示别名（可选）',{exact:true}).fill('鉴权后的心跳保活');
 await expect(page.getByRole('button',{name:'编辑步骤 heartbeats',exact:true}).locator('.scenario-step-title')).toHaveText('鉴权后的心跳保活');
 await page.getByLabel('执行周期',{exact:true}).fill('17s');
 await page.getByRole('button',{name:'高级配置',exact:true}).click();await page.getByLabel('步骤 ID',{exact:true}).fill('heartbeat-loop');
 await page.getByRole('button',{name:'复制步骤',exact:true}).click();
 await expect(page.getByRole('button',{name:'编辑步骤 heartbeat-loop-2',exact:true})).toBeVisible();
 await expect(page.getByLabel('显示别名（可选）',{exact:true})).toHaveValue('鉴权后的心跳保活');
 await page.getByRole('button',{name:'编辑步骤 heartbeat-loop',exact:true}).click();
 await page.getByRole('button',{name:'下移步骤',exact:true}).click();
 await dragScenarioStep(page,'heartbeat-response',page.locator('.scenario-container-drop').filter({hasText:'heartbeat-loop-2 子步骤'}));
 await expect(page.getByRole('region',{name:'步骤参数 heartbeat-response',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'撤销场景编辑',exact:true}).click();
 await dragScenarioStep(page,'connect',page.locator('.scenario-step-row').filter({has:page.getByRole('button',{name:'编辑步骤 register',exact:true})}),'after');
 await expect(page.locator('.scenario-step-row').nth(1).getByRole('button',{name:'编辑步骤 connect',exact:true})).toBeVisible();
 await dragScenarioStep(page,'connect',page.locator('.scenario-step-row').filter({has:page.getByRole('button',{name:'编辑步骤 register',exact:true})}),'before');
 await expect(page.locator('.scenario-step-row').first().getByRole('button',{name:'编辑步骤 connect',exact:true})).toBeVisible();
 const editor=await sceneSource(page);
 // CodeMirror virtualizes lines; exercise Copy to read the whole document.
 await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{(window as any).__copiedSceneSource=text;}}});});
 await page.getByRole('button',{name:'场景资源原文：复制',exact:true}).click();
 const generated=await page.evaluate<string>(()=>(window as any).__copiedSceneSource);expect(generated).toContain('"interval": "17s"');
 await editor.fill(generated.replaceAll('"17s"','"19s"').replaceAll('鉴权后的心跳保活','源码中的心跳别名'));
 await page.getByRole('tab',{name:'可视化编排',exact:true}).click();await page.getByRole('button',{name:'编辑步骤 heartbeat-loop',exact:true}).click();await expect(page.getByLabel('执行周期',{exact:true})).toHaveValue('19s');
 await expect(page.getByLabel('显示别名（可选）',{exact:true})).toHaveValue('源码中的心跳别名');
 await page.getByRole('button',{name:/^保存/}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 expect((await rpc(page,'projectGet',{projectId:project.summary.id})).revision.config.resources['scenarios/visual.json']).toContain('"19s"');
 for(const theme of ['dark','light']){await page.setViewportSize({width:1440,height:1000});await choose(page,'主题',theme);for(const width of [1440,800]){await page.setViewportSize({width,height:1000});if(width<920&&await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();await expectFit(page);}}
 const shared=await rpc(page,'sharedResourceCreate',{name:'公共可视化场景',description:'',data:{kind:'scenario',content:source}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 公共可视化场景',exact:true}).click();
 await page.getByRole('button',{name:'编辑步骤 heartbeats',exact:true}).click();await page.getByLabel('执行周期',{exact:true}).fill('23s');await page.getByRole('button',{name:'保存为 v2',exact:true}).click();
 await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeVisible();
 expect((await rpc(page,'sharedResourceGet',{resourceId:shared.id})).data.content).toContain('"23s"');
 const pinned=config();pinned.resources['scenarios/fixed.json']=source;pinned.profile.scenario='scenarios/fixed.json';pinned.resourceBindings=[{target:{type:'scenario',path:'scenarios/fixed.json'},resourceId:shared.id,revision:1,name:'公共可视化场景'}];
 await page.setViewportSize({width:1440,height:1000});if(await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')!=='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();
 await rpc(page,'projectCreate',{name:'固定场景可视化只读',description:'',config:pinned});await page.getByRole('treeitem',{name:'固定场景可视化只读',exact:true}).click();await page.keyboard.press('Alt+3');
 await expect(page.getByText('固定引用 · 只读',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'添加步骤',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'编辑步骤 heartbeats',exact:true}).click();await expect(page.getByLabel('执行周期',{exact:true})).toHaveAttribute('readonly','');await expect(page.getByRole('button',{name:'移动步骤到其他位置',exact:true})).toHaveCount(0);
});

test('project menus preserve drafts, expose low frequency actions on demand and leave home uncluttered',async({page})=>{
 await register(page,`project-actions-${Date.now()}`);
 const toolbar=page.getByRole('toolbar',{name:'项目操作',exact:true});await expect(toolbar).toHaveCount(0);
 await rpc(page,'projectCreate',{name:'菜单操作项目',description:'',config:config()});
 await page.getByRole('treeitem',{name:'菜单操作项目',exact:true}).click();await page.getByLabel('编辑项目名称',{exact:true}).fill('未保存名称');
 await expect(toolbar.getByRole('button')).toHaveCount(3);await expect(page.locator('.project-context').getByRole('button')).toHaveCount(0);
 await expect(page.getByRole('banner',{name:'工作台工具栏',exact:true}).getByRole('toolbar',{name:'项目操作',exact:true})).toHaveCount(1);await expect(page.locator('.workspace-document-bar').getByRole('toolbar')).toHaveCount(0);
 const calls:string[]=[];await page.route('**/api/v1/rpc',async route=>{const call=route.request().postDataJSON();if(['projectsPreview','projectExport','projectCopy','projectDelete','profileExport'].includes(call.operation))calls.push(call.operation);await route.continue();});
 const more=page.getByRole('button',{name:'更多项目操作',exact:true});await more.click();
 await expect(page.getByRole('menuitem',{name:'预检',exact:true})).toBeVisible();await expect(page.getByRole('menuitem',{name:'删除项目…',exact:true})).toBeVisible();expect(calls).toEqual([]);
 await page.keyboard.press('Alt+3');await expect(page.getByLabel('编辑项目名称',{exact:true})).toHaveValue('未保存名称');
 await page.keyboard.press('Escape');await expect(more).toBeFocused();await expect(page.getByRole('menu')).toHaveCount(0);
 await page.keyboard.press('Alt+2');await projectAction(page,'复制项目');await expect(page.getByRole('dialog',{name:'项目操作',exact:true})).toBeVisible();expect(calls).toEqual([]);await page.getByRole('dialog',{name:'项目操作',exact:true}).getByRole('button',{name:'取消',exact:true}).filter({hasText:'取消'}).click();
 await projectAction(page,'删除项目…');await expect(page.getByRole('dialog',{name:'项目操作',exact:true})).toBeVisible();expect(calls).toEqual([]);await page.getByRole('dialog',{name:'项目操作',exact:true}).getByRole('button',{name:'取消',exact:true}).filter({hasText:'取消'}).click();
 await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();await expect(toolbar).toHaveCount(0);
 await page.getByRole('tab',{name:'未保存名称 / 项目概览',exact:true}).click();await expect(page.getByLabel('编辑项目名称',{exact:true})).toHaveValue('未保存名称');
 await page.getByRole('button',{name:'修订与兼容导出',exact:true}).click();await expect(page.getByRole('menuitem',{name:'对比最新修订与草稿',exact:true})).toBeVisible();expect(calls).toEqual([]);await page.keyboard.press('Escape');
 const expectColor=async(locator:Locator,token:string)=>{const colors=await locator.evaluate((element,token)=>{const probe=document.createElement('span');probe.style.color=`var(--${token})`;element.append(probe);const expected=getComputedStyle(probe).color;probe.remove();return {actual:getComputedStyle(element).color,expected};},token);expect(colors.actual).toBe(colors.expected);};
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  const start=toolbar.getByRole('button',{name:'启动已保存修订',exact:true});await expect(start).toHaveAttribute('data-tone','success');await expectColor(start,'success-foreground');
  await expect(toolbar.getByRole('button',{name:'保存 ●',exact:true})).toHaveAttribute('data-tone','accent');
  await more.click();
  const stop=page.getByRole('menuitem',{name:'停止',exact:true});await expectColor(stop.locator('[data-slot=label]'),'danger');await expectColor(stop.locator('svg'),'danger');
  const remove=page.getByRole('menuitem',{name:'删除项目…',exact:true});await expectColor(remove.locator('[data-slot=label]'),'danger');await expectColor(remove.locator('svg'),'danger');
  await page.keyboard.press('Escape');await expect(more).toBeFocused();
  for(const width of [1440,800]){await page.setViewportSize({width,height:900});await expect(toolbar).toBeInViewport();await expectFit(page);}
 }
});

test('shared toolbar remains usable across login, project context and simulated macOS insets',async({page})=>{
 await page.goto('/');
 const toolbar=page.getByRole('banner',{name:'工作台工具栏',exact:true});
 await expect(toolbar).toHaveCount(1);await expect(toolbar).toBeVisible();
 const geometry=()=>toolbar.evaluate(node=>({height:node.getBoundingClientRect().height,start:Number.parseFloat(getComputedStyle(node).paddingLeft)}));
 expect(await geometry()).toEqual({height:40,start:12});
 await choose(page,'主题','light');await expect(page.locator('html')).toHaveAttribute('data-theme','light');
 // CSS simulation only. Native buttons, dragging and AppKit fullscreen require
 // a real Desktop window and are not claimed as covered by this browser test.
 await page.evaluate(()=>{document.documentElement.dataset.windowChrome='macos-overlay';document.documentElement.dataset.windowFullscreen='false';});
 expect(await geometry()).toEqual({height:40,start:96});
 await choose(page,'主题','system');await page.emulateMedia({colorScheme:'dark'});
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await expect(page.locator('html')).toHaveAttribute('data-theme-preference','system');
 await page.evaluate(()=>{document.documentElement.dataset.windowFullscreen='true';});
 expect(await geometry()).toEqual({height:40,start:12});
 await register(page,`toolbar-${Date.now()}`);await expect(toolbar).toHaveCount(1);await expect(toolbar).toContainText('首页仪表盘');
 const topGap=()=>page.locator('.ide-dock-layout').evaluate(node=>node.getBoundingClientRect().top-document.querySelector('.ide-titlebar')!.getBoundingClientRect().bottom);
 expect(await topGap()).toBe(2);
 await rpc(page,'projectCreate',{name:'标题栏项目',description:'',config:config()});
 await page.getByRole('treeitem',{name:'标题栏项目',exact:true}).click();await expect(toolbar).toContainText('标题栏项目');
 await expect(toolbar.getByRole('toolbar',{name:'项目操作',exact:true})).toBeVisible();
 for(const width of [1440,800,640]){await page.setViewportSize({width,height:900});await page.evaluate(()=>{document.documentElement.dataset.windowChrome='macos-overlay';document.documentElement.dataset.windowFullscreen='false';});expect(await geometry()).toEqual({height:40,start:96});expect(await topGap()).toBe(2);await expect(toolbar.getByRole('button',{name:'启动已保存修订',exact:true})).toBeInViewport();await expectFit(page);}
 await page.evaluate(()=>{document.documentElement.dataset.windowFullscreen='true';});expect(await geometry()).toEqual({height:40,start:12});expect(await topGap()).toBe(2);
 await accountAction(page,'退出登录');
 await expect(page.getByRole('button',{name:'登录工作台',exact:true})).toBeVisible();await expect(toolbar).toHaveCount(1);
});

test('nine accent colors preview immediately, preserve semantic colors and persist across appearance and login',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/');
 const root=page.locator('html'),trigger=page.getByRole('button',{name:'主题色',exact:true}),picker=page.getByRole('dialog',{name:'主题色配置',exact:true}),group=picker.getByRole('radiogroup',{name:'主题色',exact:true});
 const open=async()=>{await trigger.click();await expect(picker).toBeVisible();await expect(group.getByRole('radio')).toHaveCount(9);};
 const close=async()=>{await page.keyboard.press('Escape');await expect(picker).toHaveCount(0);await expect(trigger).toBeFocused();};
 const select=async(id:string)=>{const input=group.getByRole('radio').and(group.locator(`input[value="${id}"]`));await input.locator('xpath=ancestor::*[@data-slot="radio"]').locator('[data-slot="radio-content"]').click();await expect(input).toBeChecked();await expect(root).toHaveAttribute('data-accent',id);};
 const colors=()=>page.evaluate(()=>{
  const style=getComputedStyle(document.documentElement),probe=document.createElement('span');document.body.append(probe);
  const color=(token:string)=>{probe.style.color=`var(--${token})`;return getComputedStyle(probe).color;};
  const result={accent:color('accent'),focus:color('focus'),success:color('success'),warning:color('warning'),danger:color('danger'),background:color('background'),surface:color('surface'),foreground:color('accent-foreground'),soft:color('accent-soft'),hover:color('accent-hover'),inline:document.documentElement.style.getPropertyValue('--accent')};probe.remove();return result;
 });
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);const baseline=await colors();await open();
  const geometry=await group.locator('.theme-accent-option').evaluateAll(nodes=>nodes.map(node=>{const box=node.getBoundingClientRect();return {x:box.x,y:box.y};}));
  expect(new Set(geometry.map(box=>Math.round(box.x))).size).toBe(3);expect(new Set(geometry.map(box=>Math.round(box.y))).size).toBe(3);
  const seen=new Set();
  for(const id of ['blue','sky','mint','lime','violet','lavender','rose','coral','amber']){
   await select(id);const current=await colors();seen.add(current.accent);
   for(const key of ['success','warning','danger','background','surface'] as const)expect(current[key]).toBe(baseline[key]);
   expect(current.focus).toBe(current.accent);expect(current.soft).not.toBe(current.accent);expect(current.hover).not.toBe(current.accent);
  }
  expect(seen.size).toBe(9);
  await select('violet');await page.screenshot({path:test.info().outputPath(`accent-picker-${theme}.png`),animations:'disabled'});await close();
 }
 // Native radio keyboard behavior remains available inside the color grid.
 await open();const violet=group.getByRole('radio',{name:'鸢尾',exact:true});await violet.focus();await page.keyboard.press('ArrowRight');await expect(group.getByRole('radio',{name:'兰紫',exact:true})).toBeChecked();await expect(root).toHaveAttribute('data-accent','lavender');await close();
 await choose(page,'主题','system');await page.emulateMedia({colorScheme:'dark'});await expect(root).toHaveAttribute('data-theme','dark');await expect(root).toHaveAttribute('data-accent','lavender');
 await page.emulateMedia({colorScheme:'light'});await expect(root).toHaveAttribute('data-theme','light');await expect(root).toHaveAttribute('data-accent','lavender');
 await page.reload();await expect(root).toHaveAttribute('data-accent','lavender');await expect(root).toHaveAttribute('data-theme-preference','system');
 await register(page,`accent-${Date.now()}`);await expect(root).toHaveAttribute('data-accent','lavender');
 await rpc(page,'projectCreate',{name:'主题色预览',description:'',config:config()});await page.getByRole('treeitem',{name:'主题色预览',exact:true}).click();
 for(const width of [1440,640]){
  await page.setViewportSize({width,height:900});await open();await select('mint');await expectFit(page);await expect(picker).toBeInViewport();await page.screenshot({path:test.info().outputPath(`accent-workbench-${width}.png`),animations:'disabled'});await close();
 }
 const save=page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:'保存',exact:true});await expect(save).toBeDisabled();
 await accountAction(page,'退出登录');await expect(page.getByRole('button',{name:'登录工作台',exact:true})).toBeVisible();await expect(root).toHaveAttribute('data-accent','mint');
 await open();await select('blue');expect((await colors()).inline).toBe('');await close();
 // Preferences from an obsolete build are safe to open and fall back to blue.
 await page.evaluate(()=>localStorage.setItem('jt808.themeAccent','removed-palette'));await page.reload();await expect(root).toHaveAttribute('data-accent','blue');expect(errors).toEqual([]);
});

test('dock tools toggle independently, resize and preserve the active editor and local layout',async({page})=>{
 await register(page,`dock-${Date.now()}`);
 await rpc(page,'projectCreate',{name:'停靠工作区',description:'窗口验证',config:config()});
 await page.getByRole('treeitem',{name:'停靠工作区',exact:true}).click();await page.keyboard.press('Alt+2');
 const host=page.getByLabel('公共主机',{exact:true});await host.fill('draft.example.test');const input=await host.elementHandle();
 const projects=page.getByRole('button',{name:'项目窗口',exact:true});
 await projects.click();await expect(page.getByLabel('项目资源管理器',{exact:true})).toHaveCount(0);
 expect(await host.evaluate((node,original)=>node===original,input)).toBe(true);
 await page.getByRole('button',{name:'项目检查器',exact:true}).click();
 await expect(page.getByRole('complementary',{name:'项目检查器',exact:true})).toContainText('draft.example.test');
 await page.getByRole('button',{name:'使用指南',exact:true}).click();await expect(page.getByRole('complementary',{name:'项目检查器',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'隐藏右侧窗口',exact:true}).click();await expect(page.getByRole('button',{name:'使用指南',exact:true})).toBeFocused();
 await projects.click();const resize=page.getByRole('separator',{name:'项目窗口宽度',exact:true});
 const before=Number(await resize.getAttribute('aria-valuenow'));const rect=await resize.boundingBox();expect(rect).not.toBeNull();
 await page.mouse.move(rect!.x+2,rect!.y+60);await page.mouse.down();await page.mouse.move(rect!.x+62,rect!.y+60,{steps:6});await page.mouse.up();
 expect(Number(await resize.getAttribute('aria-valuenow'))).toBeGreaterThan(before+40);
 await resize.dblclick();await expect(resize).toHaveAttribute('aria-valuenow','252');
 await resize.focus();await page.keyboard.press('ArrowRight');await expect(resize).toHaveAttribute('aria-valuenow','262');
 await page.getByRole('button',{name:'保存 ●',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'已保存新修订'})).toBeVisible();
 await page.getByRole('button',{name:'通知窗口',exact:true}).click();await expect(page.getByRole('region',{name:'通知窗口',exact:true})).toContainText('已保存新修订');
 await projects.click();await page.reload();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
 await expect(page.getByLabel('项目资源管理器',{exact:true})).toHaveCount(0);await expect(page.getByRole('region',{name:'通知窗口',exact:true})).toContainText('暂无通知');
 await page.setViewportSize({width:800,height:900});await projects.click();await page.getByRole('button',{name:'使用指南',exact:true}).click();
 await expect(page.getByLabel('项目资源管理器',{exact:true})).toHaveCount(0);await expect(page.getByRole('complementary',{name:'使用指南',exact:true})).toBeVisible();await expectFit(page);
});

test('step move menu groups movement actions, identifies nested destinations and preserves exact source',async({page},testInfo)=>{
 await register(page,`step-menu-${Date.now()}`);
 const source='{"formatVersion":1,"name":"移动菜单","variables":{"seed":18446744073709551615},"steps":[{"id":"pause","alias":"准备等待","type":"delay","duration":"1s"},{"id":"round-a","alias":"相同循环","type":"loop","count":2,"steps":[{"id":"nested","alias":"内层循环","type":"loop","count":1,"steps":[{"id":"child","type":"delay","duration":"1s"}]}]},{"id":"round-b","alias":"相同循环","type":"periodic","interval":"1s","steps":[]}]}';
 const resource=await rpc(page,'sharedResourceCreate',{name:'步骤移动菜单',description:'',data:{kind:'scenario',content:source}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 步骤移动菜单',exact:true}).click();
 const trigger=page.getByRole('button',{name:'移动步骤到其他位置',exact:true}),menu=page.getByRole('menu',{name:'移动步骤到其他位置',exact:true});
 await expect(page.getByRole('button',{name:'移动到末尾',exact:true})).toHaveCount(0);await expect(page.getByLabel('移动到步骤序列',{exact:true})).toHaveCount(0);
 await expect(page.locator('.scenario-step-actions').getByRole('button',{name:'移动步骤到其他位置',exact:true})).toBeVisible();
 await trigger.click();await expect(menu.getByRole('menuitem')).toHaveCount(4);
 await expect(menu.getByRole('menuitem').filter({hasText:'nested'})).toContainText('相同循环 · round-a / 内层循环 · nested');
 await menu.getByRole('menuitem').filter({hasText:'round-b'}).click();await expect(page.getByRole('region',{name:'步骤参数 pause',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'保存为 v2',exact:true}).click();await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();
 const moved=(await rpc(page,'sharedResourceGet',{resourceId:resource.id})).data.content;expect(moved).toContain('18446744073709551615');
 expect(JSON.parse(moved).steps.map((step:{id:string})=>step.id)).toEqual(['round-a','round-b']);expect(JSON.parse(moved).steps[1].steps[0].id).toBe('pause');
 await trigger.click();await expect(menu.getByRole('menuitem').filter({hasText:'round-b'})).toBeDisabled();await expect(menu).toContainText('已在此处末尾');await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'编辑步骤 round-a',exact:true}).click();await trigger.click();await expect(menu.getByRole('menuitem')).toHaveCount(2);await expect(menu.getByRole('menuitem').filter({hasText:'nested'})).toHaveCount(0);await expect(menu.getByRole('menuitem').filter({hasText:'round-a'})).toHaveCount(0);
 await menu.getByRole('menuitem').filter({hasText:'主流程末尾'}).focus();await page.keyboard.press('Enter');await expect(page.getByRole('region',{name:'步骤参数 round-a',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'编辑步骤 child',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'撤销场景编辑',exact:true}).click();await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'编辑步骤 round-b',exact:true}).click();await trigger.click();await expect(menu.getByRole('menuitem').filter({hasText:'主流程末尾'})).toBeDisabled();await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'高级配置',exact:true}).click();await page.getByLabel('步骤 ID',{exact:true}).fill('');await expect(trigger).toBeDisabled();await page.getByLabel('步骤 ID',{exact:true}).fill('round-b');await expect(trigger).toBeEnabled();
 await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 for(const theme of ['dark','light']){await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await choose(page,'主题',theme);await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await trigger.click();await expect(menu.getByRole('menuitem').filter({hasText:'nested'})).toBeVisible();await page.screenshot({path:testInfo.outputPath(`step-move-${theme}.png`),animations:'disabled'});await page.keyboard.press('Escape');}
 await expect(page.locator('.dropdown__popover')).toHaveCount(0);await page.setViewportSize({width:800,height:700});await expectFit(page);await expect(trigger).toBeInViewport();await trigger.click();await expect(menu).toBeInViewport({ratio:1});await expectFit(page);await page.screenshot({path:testInfo.outputPath('step-move-narrow.png'),animations:'disabled'});await page.keyboard.press('Escape');
});

test('semantic HeroUI toasts stay below the editor, preserve drafts and keep account-scoped notification history',async({page},testInfo)=>{
 // The clock controls toast expiry; keep CSS transitions from racing frozen timers.
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.clock.install();
 await register(page,`toast-${Date.now()}`);
 const c=config();c.profile.groups=c.profile.groups.map(group=>({...group,count:1,range:{start:group.range.start,end:group.range.start}}));
 const project=await rpc(page,'projectCreate',{name:'通知验收',description:'',config:c});
 await page.getByRole('treeitem',{name:'通知验收',exact:true}).click();
 const editor=page.getByRole('main',{name:'项目概览',exact:true}),name=page.getByLabel('编辑项目名称',{exact:true});
 const before=await editor.boundingBox();await name.fill('通知验收已修改');
 await page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/}).click();
 const region=page.getByRole('region',{name:'操作通知',exact:true});
 const active=region.locator('[data-slot="toast"]:not([data-exiting="true"])');
 const success=region.locator('.toast--success');await expect(success).toContainText('已保存新修订');
 await expect(success.getByRole('status')).toBeVisible();
 expect((await editor.boundingBox())!.y).toBe(before!.y);
 await name.focus();await page.keyboard.type('草稿');await expect(name).toBeFocused();
 await success.hover();await success.getByRole('button',{name:'关闭通知',exact:true}).click();await expect(success).toHaveCount(0);
 let saveAttempts=0;
 await page.route('**/api/v1/rpc',async route=>{const operation=route.request().postDataJSON().operation;if(operation==='projectSave'){saveAttempts++;await route.fulfill({status:400,json:{category:'configuration',message:'automatic running requires a valid, independently prepared recovery entry',path:'execution.recovery'}});}else if(operation==='projectExport')await route.fulfill({status:400,json:{category:'io',message:'本次导出未完成'}});else await route.continue();});
 await name.focus();await page.keyboard.press('ControlOrMeta+s');
 const danger=region.locator('.toast--danger').filter({hasText:'请配置自动恢复场景'});await expect(danger).toBeVisible();await expect(danger.getByRole('alert')).toBeVisible();
 await expect(name).toBeFocused();expect((await editor.boundingBox())!.y).toBe(before!.y);
 await expect.poll(()=>danger.evaluate(node=>node.getBoundingClientRect().bottom)).toBeLessThan(975);
 const box=await danger.boundingBox();expect(box!.x+box!.width/2).toBeCloseTo(720,0);expect(box!.y).toBeGreaterThan(700);
 await page.clock.fastForward(10000);await expect(danger).toBeVisible();
 await projectAction(page,'导出项目');const otherError=region.locator('.toast--danger').filter({hasText:'读取或写入失败'});await expect(otherError).toBeVisible();
 await expect(page.locator('.dropdown__popover')).toHaveCount(0);
 await name.focus();await page.keyboard.press('ControlOrMeta+s');await expect.poll(()=>saveAttempts).toBe(2);await expect(active.filter({hasText:'请配置自动恢复场景'})).toHaveCount(1);
 await otherError.hover();await otherError.getByRole('button',{name:'关闭通知',exact:true}).click();await expect(otherError).toHaveCount(0);
 await choose(page,'主题','dark');await page.screenshot({path:testInfo.outputPath('toast-danger-dark.png'),animations:'disabled'});
 await choose(page,'主题','light');await page.screenshot({path:testInfo.outputPath('toast-danger-light.png'),animations:'disabled'});
 await danger.getByRole('button',{name:'配置恢复入口',exact:true}).click();
 await expect(page.getByRole('tab',{name:'运行与恢复',exact:true})).toHaveAttribute('aria-selected','true');
 await expect(page.getByRole('radiogroup',{name:'安全恢复入口',exact:true})).toBeVisible();await expect(danger).toHaveCount(0);
 await page.getByRole('button',{name:'新建项目',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'项目操作',exact:true});await expect(dialog.getByRole('alert')).toHaveCount(0);await dialog.getByRole('button',{name:'取消',exact:true}).click();
 await page.unroute('**/api/v1/rpc');
 await page.getByRole('button',{name:'通知窗口',exact:true}).click();
 const history=page.getByRole('region',{name:'通知窗口',exact:true});await expect(history).toContainText('已保存新修订');await expect(history).toContainText('请配置自动恢复场景');
 const recoveryEntry=history.locator('.dock-notification').filter({hasText:'请配置自动恢复场景'}).first();await recoveryEntry.getByText('原始错误详情',{exact:true}).click();await expect(recoveryEntry.getByRole('textbox',{name:/原始错误$/})).toContainText('execution.recovery');
 await page.getByRole('button',{name:'隐藏底部窗口',exact:true}).click();
 await page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/}).click();await expect(region.locator('.toast--success')).toBeVisible();
 await page.mouse.move(5,100);await page.clock.fastForward(6000);await expect(region.locator('.toast--success')).toHaveCount(0);
 await page.clock.resume();
 await page.route('**/api/v1/rpc',async route=>{if(route.request().postDataJSON().operation==='projectExport'){const response=await route.fetch();const result=await response.json();await route.fulfill({response,json:{...result,warnings:['导出内容已移除账号内资源引用，导入后作为独立配置使用。']}});}else await route.continue();});
 const download=page.waitForEvent('download');await projectAction(page,'导出项目');await download;
 const warning=region.locator('.toast--warning');await expect(warning).toContainText('导出完成，请留意兼容提示');
 await expect(page.locator('.dropdown__popover')).toHaveCount(0);
 await page.setViewportSize({width:640,height:900});await expect(warning).toBeInViewport();await expectFit(page);
 await page.screenshot({path:testInfo.outputPath('toast-warning-narrow.png'),animations:'disabled'});
 await warning.hover();await warning.getByRole('button',{name:'关闭通知',exact:true}).click();await expect(warning).toHaveCount(0);await page.unroute('**/api/v1/rpc');
 await page.setViewportSize({width:1440,height:1000});
 await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'toast-start',projects:[{projectId:project.summary.id,revision:3}]});
 await expect(page.getByRole('button',{name:'停止',exact:true})).toBeVisible();await stopProject(page);
 await expect(region.locator('.toast--accent')).toContainText('停止意图已提交');
 expect(await active.count()).toBeLessThanOrEqual(3);
 await accountAction(page,'退出登录');await expect(region).toHaveCount(0);
 await register(page,`toast-other-${Date.now()}`);await expect(region).toHaveCount(0);
 await page.getByRole('button',{name:'通知窗口',exact:true}).click();await expect(page.getByRole('region',{name:'通知窗口',exact:true})).toContainText('暂无通知');
});

test('shared scene documents use a navigator, preserve exact drafts and expose references on demand',async({page})=>{
 await register(page,`scene-workspace-${Date.now()}`);
 const content='{ "formatVersion":1,"name":"精确场景","variables":{"seed":18446744073709551615},"steps":[{"id":"pause","type":"delay","duration":"1s"}] }';
 const a=await rpc(page,'sharedResourceCreate',{name:'文档 A',description:'说明 A',data:{kind:'scenario',content}});
 await rpc(page,'sharedResourceCreate',{name:'文档 B',description:'说明 B',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();
 const list=page.getByRole('complementary',{name:'公共场景列表',exact:true});
 await list.getByRole('button',{name:'打开场景 文档 A',exact:true}).click();
 const editor=page.getByRole('region',{name:'公共资源编辑',exact:true});expect(await editor.evaluate(node=>node.closest('tr')===null)).toBe(true);
 await expect(page.getByLabel('资源名称',{exact:true})).toHaveCount(0);await page.getByRole('button',{name:'场景设置',exact:true}).click();
 await page.getByLabel('资源名称',{exact:true}).fill('文档 A 草稿');await page.getByRole('button',{name:'编辑步骤 pause',exact:true}).click();await page.getByLabel('等待时长',{exact:true}).fill('2s');
 await list.getByRole('button',{name:'打开场景 文档 B',exact:true}).click();await list.getByRole('button',{name:'打开场景 文档 A',exact:true}).click();
 await page.getByRole('button',{name:'编辑步骤 pause',exact:true}).click();await expect(page.getByLabel('等待时长',{exact:true})).toHaveValue('2s');
 await openResourceInspector(page,'项目引用');await expect(page.getByRole('region',{name:'公共资源项目引用',exact:true})).toHaveCount(1);
 await closeResourceInspector(page);await expect(page.getByRole('region',{name:'公共资源项目引用',exact:true})).toHaveCount(0);
 const source=await sceneSource(page,'公共场景原文');await expect(source).toContainText('18446744073709551615');
 await page.getByRole('button',{name:'保存为 v2',exact:true}).click();
 const saved=await rpc(page,'sharedResourceGet',{resourceId:a.id});expect(saved.name).toBe('文档 A 草稿');expect(saved.data.content).toContain('18446744073709551615');expect(saved.data.content).toContain('"2s"');
 for(const width of [1440,800]){await page.setViewportSize({width,height:1000});await expectFit(page);}
});

test('scene editor keeps document context, shows real changes and saves with a compact toolbar',async({page},testInfo)=>{
 await register(page,`scene-document-${Date.now()}`);
 const steps=Array.from({length:70},(_,i)=>`{"id":"pause-${i}","type":"delay","duration":"1s"}`).join(',');
 const content=`{ "formatVersion":1,"name":"场景文件名称","variables":{"seed":18446744073709551615},"steps":[${steps}] }`;
 const a=await rpc(page,'sharedResourceCreate',{name:'持续观测',description:'长流程',data:{kind:'scenario',content}});
 await rpc(page,'sharedResourceCreate',{name:'连接检查',description:'',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();
 const list=page.getByRole('complementary',{name:'公共场景列表',exact:true}),openA=list.getByRole('button',{name:'打开场景 持续观测',exact:true});
 await openA.click();await expect(page.getByLabel('等待时长',{exact:true})).toHaveValue('1s');
 await expect(list.getByLabel('有未保存修改')).toHaveCount(0);await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();
 await openA.click();await expect(page.getByRole('region',{name:'公共资源编辑',exact:true})).toBeVisible();
 const toolbar=page.locator('.shared-scene-document .scenario-editor .project-tool-heading');
 expect(await toolbar.evaluate(el=>el.getBoundingClientRect().height)).toBeLessThanOrEqual(52);
 const headingY=await toolbar.locator('h3').evaluate(el=>{const r=el.getBoundingClientRect();return r.top+r.height/2;});
 const modesY=await toolbar.getByRole('tablist').evaluate(el=>{const r=el.getBoundingClientRect();return r.top+r.height/2;});expect(Math.abs(headingY-modesY)).toBeLessThan(2);
 expect(await page.locator('.scenario-builder-layout').evaluate(el=>el.getBoundingClientRect().top)).toBeLessThan(265);
 await expect(page.getByRole('button',{name:'编辑步骤 pause-0',exact:true})).toContainText('等待 · 1 秒');
 await page.getByLabel('等待时长',{exact:true}).fill('5s');await expect(list.getByLabel('有未保存修改')).toHaveCount(1);
 await page.getByLabel('等待时长',{exact:true}).fill('1s');await expect(list.getByLabel('有未保存修改')).toHaveCount(0);
 await page.getByRole('button',{name:'高级配置',exact:true}).click();await page.getByLabel('步骤 ID',{exact:true}).fill('');await page.getByRole('button',{name:'高级配置',exact:true}).click();await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'还原未完成输入',exact:true})).toBeVisible();await page.getByRole('button',{name:'高级配置',exact:true}).click();await expect(page.getByLabel('步骤 ID',{exact:true})).toHaveValue('');await page.getByLabel('步骤 ID',{exact:true}).fill('pause-0');
 await page.getByRole('button',{name:'编辑步骤 pause-20',exact:true}).click();await page.getByLabel('等待时长',{exact:true}).fill('9s');
 const sidebar=page.locator('.scenario-step-list');const position=await sidebar.evaluate(el=>{el.scrollTop=720;el.dispatchEvent(new Event('scroll'));return el.scrollTop;});expect(position).toBeGreaterThan(0);
 await list.getByRole('button',{name:'打开场景 连接检查',exact:true}).click();await openA.click();
 await expect(page.getByLabel('等待时长',{exact:true})).toHaveValue('9s');await expect.poll(()=>sidebar.evaluate(el=>el.scrollTop)).toBeCloseTo(position,0);
 const splitter=page.getByRole('separator',{name:'场景列表宽度',exact:true});const width=Number(await splitter.getAttribute('aria-valuenow'));await splitter.focus();await page.keyboard.press('ArrowRight');await expect(splitter).toHaveAttribute('aria-valuenow',String(width+10));
 await page.getByRole('button',{name:'收起场景列表',exact:true}).click();await expect(list).toHaveCount(0);await expect(page.getByLabel('等待时长',{exact:true})).toHaveValue('9s');await page.getByRole('button',{name:'展开场景列表',exact:true}).click();
 await page.getByRole('button',{name:'在此步骤后添加',exact:true}).click();await page.getByRole('menuitem',{name:'等待一段时间',exact:true}).click();await page.getByLabel('等待时长',{exact:true}).fill('3s');
 await page.getByRole('separator',{name:'场景列表宽度',exact:true}).focus();await page.keyboard.press('ControlOrMeta+s');
 await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();await expect(list.getByLabel('有未保存修改')).toHaveCount(0);await expect(page.getByLabel('等待时长',{exact:true})).toHaveValue('3s');
 const saved=await rpc(page,'sharedResourceGet',{resourceId:a.id});expect(saved.revision).toBe(2);expect(saved.data.content).toContain('18446744073709551615');expect(saved.data.content).toContain('"9s"');
 await page.getByLabel('等待时长',{exact:true}).fill('7s');await page.getByRole('button',{name:'放弃修改',exact:true}).click();await expect(list.getByLabel('有未保存修改')).toHaveCount(0);await page.getByRole('button',{name:'编辑步骤 pause-0',exact:true}).click();await page.getByLabel('等待时长',{exact:true}).fill('2s');await expect(list.getByLabel('有未保存修改')).toHaveCount(1);
 await page.getByRole('button',{name:'查看场景检查详情',exact:true}).click();await expect(page.getByText('此处不执行协议预检，也不会连接服务端。',{exact:false})).toBeVisible();await page.keyboard.press('Escape');
 for(const theme of ['dark','light']){await page.setViewportSize({width:1440,height:1000});await choose(page,'主题',theme);await expectFit(page);await page.screenshot({path:testInfo.outputPath(`scene-document-${theme}.png`)});}
 await page.setViewportSize({width:800,height:1000});if(await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();await expectFit(page);await page.screenshot({path:testInfo.outputPath('scene-document-narrow.png')});
});

test('full-screen scene editing preserves drafts, unfinished inputs and editor context',async({page},testInfo)=>{
 await register(page,`scene-fullscreen-${Date.now()}`);
 const steps=Array.from({length:65},(_,i)=>`{"id":"pause-${i}","type":"delay","duration":"1s"}`).join(',\n');
 const content=`{ "formatVersion":1,"name":"满屏场景","variables":{"seed":18446744073709551615},"steps":[${steps}] }`;
 const resource=await rpc(page,'sharedResourceCreate',{name:'满屏场景',description:'多步骤编排',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 满屏场景',exact:true}).click();
 await page.getByRole('button',{name:'编辑步骤 pause-20',exact:true}).click();await page.getByLabel('等待时长',{exact:true}).fill('9s');
 const list=page.locator('.scenario-step-list'),position=await list.evaluate(el=>{el.scrollTop=720;el.dispatchEvent(new Event('scroll'));return el.scrollTop;});
 await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'满屏编辑 · 满屏场景',exact:true});await expect(modal).toBeVisible();
 const geometry=await modal.boundingBox();expect(geometry!.width).toBeGreaterThan(1430);expect(geometry!.height).toBeGreaterThan(990);
 await expect(modal.getByRole('region',{name:'步骤参数 pause-20',exact:true})).toBeVisible();await expect(modal.getByLabel('等待时长',{exact:true})).toHaveValue('9s');await expect.poll(()=>modal.locator('.scenario-step-list').evaluate(el=>el.scrollTop)).toBeCloseTo(position,0);
 await modal.getByRole('button',{name:'撤销场景编辑',exact:true}).click();await expect(modal.getByLabel('等待时长',{exact:true})).toHaveValue('1s');await modal.getByRole('button',{name:'重做场景编辑',exact:true}).click();await expect(modal.getByLabel('等待时长',{exact:true})).toHaveValue('9s');
 await modal.getByRole('button',{name:'在此步骤后添加',exact:true}).click();await page.getByRole('menuitem',{name:'等待一段时间',exact:true}).focus();await page.keyboard.press('Escape');await expect(modal).toBeVisible();await expect(page.getByRole('menu',{name:'在此步骤后添加',exact:true})).toHaveCount(0);
 await modal.getByRole('button',{name:'高级配置',exact:true}).click();await modal.getByLabel('步骤 ID',{exact:true}).fill('');await modal.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(modal).toHaveCount(0);
 await expect(page.getByRole('button',{name:'满屏编辑',exact:true})).toBeFocused();await expect(page.getByLabel('步骤 ID',{exact:true})).toHaveValue('');await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'还原未完成输入',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await expect(modal.getByLabel('步骤 ID',{exact:true})).toHaveValue('');await modal.getByLabel('步骤 ID',{exact:true}).fill('pause-20');
 const drawer=await openResourceInspector(page);await expect(drawer).toBeVisible();await page.keyboard.press('Escape');await expect(drawer).toHaveCount(0);await expect(modal).toBeVisible();
 await modal.getByLabel('等待时长',{exact:true}).fill('11s');await modal.getByLabel('等待时长',{exact:true}).focus();await page.keyboard.press('ControlOrMeta+s');await expect(modal.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();
 const savedToast=page.getByRole('region',{name:'操作通知',exact:true}).locator('.toast--success');await expect(savedToast).toContainText('已保存 满屏场景 · v2');
 // Saving temporarily makes the editor inert; feedback must not take focus.
 expect(await savedToast.evaluate(node=>node.contains(document.activeElement))).toBe(false);
 const saved=await rpc(page,'sharedResourceGet',{resourceId:resource.id});expect(saved.data.content).toContain('18446744073709551615');expect(saved.data.content).toContain('"11s"');
 await modal.getByRole('tab',{name:'JSON 源码',exact:true}).click();const source=modal.getByLabel('公共场景原文',{exact:true});await source.click();await page.keyboard.press('ControlOrMeta+End');
 const scroller=modal.locator('.cm-scroller');await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await modal.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(modal).toHaveCount(0);await expect(page.getByRole('tab',{name:'JSON 源码',exact:true})).toHaveAttribute('aria-selected','true');await expect.poll(()=>page.locator('.cm-scroller').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await expect(modal.getByRole('tab',{name:'JSON 源码',exact:true})).toHaveAttribute('aria-selected','true');await expect.poll(()=>modal.locator('.cm-scroller').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await modal.getByRole('tab',{name:'可视化编排',exact:true}).click();await expect(modal.getByLabel('等待时长',{exact:true})).toHaveValue('11s');
 const handle=modal.getByRole('separator',{name:'步骤列表宽度',exact:true});await handle.focus();await page.keyboard.press('ArrowRight');
 await page.screenshot({path:testInfo.outputPath('scene-fullscreen-dark.png'),animations:'disabled'});await page.keyboard.press('Escape');await expect(modal).toHaveCount(0);await choose(page,'主题','light');await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await page.screenshot({path:testInfo.outputPath('scene-fullscreen-light.png'),animations:'disabled'});
 await page.setViewportSize({width:800,height:700});await expectFit(page);await expect(modal.getByRole('button',{name:'退出满屏编辑',exact:true})).toBeInViewport();await page.screenshot({path:testInfo.outputPath('scene-fullscreen-narrow.png'),animations:'disabled'});await modal.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(modal).toHaveCount(0);
 await page.getByRole('button',{name:'新建场景',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const newModal=page.locator('[data-scene-fullscreen]');await newModal.getByLabel('资源名称',{exact:true}).fill('满屏新建场景');await newModal.getByRole('button',{name:'添加步骤',exact:true}).click();await page.getByRole('menuitem',{name:'等待一段时间',exact:true}).click();await newModal.getByLabel('等待时长',{exact:true}).fill('2s');
 await newModal.getByRole('button',{name:'保存公共资源',exact:true}).click();await expect(newModal).toBeVisible();await expect(newModal.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await expect(newModal.getByLabel('等待时长',{exact:true})).toHaveValue('2s');
 await newModal.getByLabel('等待时长',{exact:true}).fill('3s');await newModal.getByRole('button',{name:'放弃修改',exact:true}).click();await expect(newModal).toBeVisible();await expect(newModal.getByLabel('等待时长',{exact:true})).toHaveValue('2s');await newModal.getByRole('button',{name:'退出满屏编辑',exact:true}).click();
 await page.getByRole('button',{name:'新建场景',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await newModal.getByRole('button',{name:'取消新建',exact:true}).click();await expect(newModal).toHaveCount(0);
});

test('message form and JSON support a resizable comparison without losing unapplied drafts',async({page},testInfo)=>{
 await register(page,`message-split-${Date.now()}`);
 const content=(await readFile('examples/scenarios/register-location.json','utf8')).replace('"steps": [','"variables":{"seed":18446744073709551615},\n  "steps": [');
 const resource=await rpc(page,'sharedResourceCreate',{name:'报文左右对照',description:'',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 报文左右对照',exact:true}).click();await page.getByRole('button',{name:'编辑步骤 position',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const message=page.getByRole('region',{name:'报文内容',exact:true}),source=page.getByLabel('发送报文 JSON',{exact:true});
 await message.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(message).toHaveClass(/is-split/);await expect(source).toBeVisible();await expect(source).toHaveCount(1);await expect(page.getByLabel('消息体参数 JSON',{exact:true})).toHaveCount(0);
 const fields=message.locator('.scenario-message-fields'),json=message.locator('.scenario-message-source');
 const before=await json.boundingBox(),formBox=await fields.boundingBox();expect(formBox!.x+formBox!.width).toBeLessThan(before!.x);
 const handle=message.getByRole('separator',{name:'报文表单与 JSON 宽度',exact:true}),initial=Number(await handle.getAttribute('aria-valuenow')),box=await handle.boundingBox();
 await page.mouse.move(box!.x+box!.width/2,box!.y+80);await page.mouse.down();await page.mouse.move(box!.x+box!.width/2+60,box!.y+80,{steps:10});await page.mouse.up();await expect(handle).toHaveAttribute('aria-valuenow',String(initial+60));
 await handle.focus();await page.keyboard.press('Shift+ArrowLeft');await expect(handle).toHaveAttribute('aria-valuenow',String(initial+20));
 const rightBeforeScroll=await json.boundingBox();const scrolled=await fields.evaluate(node=>{node.scrollTop=700;node.dispatchEvent(new Event('scroll'));return node.scrollTop;});expect(scrolled).toBeGreaterThan(0);expect((await json.boundingBox())!.y).toBeCloseTo(rightBeforeScroll!.y,0);
 const incomplete='{"type":"position","data":';await source.fill(incomplete);await source.evaluate(node=>node.setAttribute('data-message-editor-identity','retained'));await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();
 await message.getByRole('radio',{name:'上下布局',exact:true}).click();await expect(message).not.toHaveClass(/is-split/);await expect(source).toHaveText(incomplete);await expect(source).toHaveAttribute('data-message-editor-identity','retained');
 await message.getByRole('button',{name:'直接编辑完整报文 JSON',exact:true}).click();await expect(source).toBeHidden();await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await message.getByRole('button',{name:'直接编辑完整报文 JSON',exact:true}).click();await expect(source).toHaveText(incomplete);await expect(source).toHaveAttribute('data-message-editor-identity','retained');
 await message.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(source).toHaveText(incomplete);await expect(source).toHaveAttribute('data-message-editor-identity','retained');await expect(handle).toHaveAttribute('aria-valuenow',String(initial+20));
 await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(page.getByText('当前区域较窄，暂用上下布局；加宽后恢复左右对照。',{exact:true})).toBeVisible();await expect(source).toHaveText(incomplete);await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await expect(message).toHaveClass(/is-split/);await expect(source).toHaveText(incomplete);
 const position='{"type":"position","data":{"alarm":0,"status":3,"latitude":31230400,"longitude":121473700,"altitude":10,"speed":485,"direction":90,"time":{"year":2026,"month":1,"day":1,"hour":0,"minute":0,"second":0},"extras":[]}}';
 await source.fill(position);await expect(page.getByLabel('纬度（度 × 10⁶）',{exact:true})).toHaveValue('31230400');await expect(message.getByRole('status')).toHaveText('已同步到表单');await page.getByLabel('纬度（度 × 10⁶）',{exact:true}).fill('31230401');await expect(source).toContainText('31230401');
 await page.getByRole('button',{name:'保存为 v2',exact:true}).click();await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();const saved=await rpc(page,'sharedResourceGet',{resourceId:resource.id});expect(saved.data.content).toContain('18446744073709551615');expect(saved.data.content).toContain('"/data": "position"');
 await page.getByRole('button',{name:'编辑步骤 authenticate',exact:true}).click();await expect(message).toHaveClass(/is-split/);await expect(message.getByRole('radio',{name:'左右对照',exact:true})).toBeChecked();await expect(handle).toHaveAttribute('aria-valuenow',String(initial+20));await page.getByRole('button',{name:'编辑步骤 position',exact:true}).click();
 await handle.dblclick();await expect(handle).toHaveAttribute('aria-valuenow',String(initial));
 await fields.evaluate(node=>node.scrollTop=0);await message.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('message-split-dark.png'),animations:'disabled'});
 await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await choose(page,'主题','light');await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await message.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('message-split-light.png'),animations:'disabled'});
 await page.setViewportSize({width:800,height:700});await expect(message).not.toHaveClass(/is-split/);await expect(message.getByRole('radio',{name:'左右对照',exact:true})).toBeChecked();await expectFit(page);await page.screenshot({path:testInfo.outputPath('message-split-narrow.png'),animations:'disabled'});
});

test('message JSON automatically updates fields and retains invalid input without overwriting either side',async({page},testInfo)=>{
 await register(page,`message-sync-${Date.now()}`);
 const content='{"formatVersion":1,"name":"报文自动同步","variables":{"seed":18446744073709551615},"steps":[{"id":"authenticate","type":"send","message":{"type":"authentication","data":{"authenticationCode":"111","softwareVersion":"V1.0","imei":"222222222222222"}}}]}';
 const resource=await rpc(page,'sharedResourceCreate',{name:'报文自动同步',description:'',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 报文自动同步',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const message=page.getByRole('region',{name:'报文内容',exact:true}),source=page.getByLabel('发送报文 JSON',{exact:true}),imei=page.getByLabel('IMEI',{exact:true}),fields=message.locator('.scenario-message-fields'),status=message.getByRole('status');
 await message.getByRole('radio',{name:'左右对照',exact:true}).click();await source.evaluate(node=>node.setAttribute('data-message-editor-identity','auto-sync'));
 const valid='{"type":"authentication","data":{"authenticationCode":"111","softwareVersion":"V1.0","imei":"333333333333333"}}';
 await source.fill(valid);await expect(imei).toHaveValue('333333333333333');await expect(status).toHaveText('已同步到表单');await expect(message.getByRole('button',{name:'应用此字段 JSON',exact:true})).toHaveCount(0);
 // Type inside the string across separate form updates: neither DOM nor caret may reset.
 await expect(source).toBeFocused();for(let n=0;n<3;n++)await page.keyboard.press('ArrowLeft');await page.keyboard.type('44',{delay:30});await expect(imei).toHaveValue('33333333333333344');await page.keyboard.type('55',{delay:30});await expect(imei).toHaveValue('3333333333333334455');await expect(source).toHaveAttribute('data-message-editor-identity','auto-sync');await expect(source).toBeFocused();
 for(const [invalid,problem] of [['{"type":"authentication","data":','尚未完整'],['{"type":"authentication","data":{"imei":"first","imei":"second"}}','重复'],['{"data":{}}','包含非空字符串 type']]){
  await source.fill(invalid);await expect(status).toContainText(problem);await expect(source).toHaveText(invalid);await expect(imei).toHaveValue('3333333333333334455');await expect(fields).toHaveAttribute('inert','');await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await expect(page.locator('.scenario-editor-notice')).toHaveCount(0);
 }
 await message.getByRole('button',{name:'还原报文 JSON',exact:true}).click();await expect(status).toHaveText('已同步到表单');await expect(fields).not.toHaveAttribute('inert');await expect(source).toContainText('3333333333333334455');
 await imei.fill('6666666666666');await expect(source).toContainText('6666666666666');await expect(imei).toBeFocused();await page.keyboard.type('66',{delay:30});await expect(imei).toHaveValue('666666666666666');await expect(imei).toBeFocused();await expect(source).toContainText('666666666666666');await message.getByRole('radio',{name:'上下布局',exact:true}).click();await source.fill(valid.replace('333333333333333','777777777777777'));await expect(imei).toHaveValue('777777777777777');await expect(status).toHaveText('已同步到表单');
 await page.getByRole('button',{name:'保存为 v2',exact:true}).click();await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();const saved=await rpc(page,'sharedResourceGet',{resourceId:resource.id});expect(saved.data.content).toContain('18446744073709551615');expect(saved.data.content).toContain('"imei":"777777777777777"');
 await message.getByRole('radio',{name:'左右对照',exact:true}).click();await message.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('message-auto-sync.png'),animations:'disabled'});
});

test('message typing keeps the form and editor geometry stable with matching HeroUI fields',async({page},testInfo)=>{
 await register(page,`message-stable-${Date.now()}`);
 const content=await readFile('examples/scenarios/register-location.json','utf8');await rpc(page,'sharedResourceCreate',{name:'稳定参数表单',description:'',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 稳定参数表单',exact:true}).click();await page.getByRole('button',{name:'编辑步骤 authenticate',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const message=page.getByRole('region',{name:'报文内容',exact:true}),source=page.getByLabel('发送报文 JSON',{exact:true});await message.getByRole('radio',{name:'左右对照',exact:true}).click();
 const raw='{"type":"authentication","data":{"authenticationCode":"111","imei":null,"softwareVersion":null}}';await source.fill(raw);await expect(message.getByRole('status')).toHaveText('已同步到表单');
 await message.evaluate(node=>{
  const samples:{y:number;height:number;opacity:string;disabled:boolean}[]=[];let frame=0;
  const sample=()=>{const rect=node.querySelector('.code-editor')!.getBoundingClientRect(),form=node.querySelector('.scenario-message-fields')!,copy=node.closest('.scenario-editor')!.querySelector('.scenario-step-actions button:nth-child(3)') as HTMLButtonElement;samples.push({y:rect.y,height:rect.height,opacity:getComputedStyle(form).opacity,disabled:copy.disabled});frame=requestAnimationFrame(sample);};sample();
  (window as unknown as {messageSampling:{stop:()=>typeof samples}}).messageSampling={stop:()=>{cancelAnimationFrame(frame);return samples;}};
 });
 for(let n=0;n<raw.length-(raw.indexOf('"111"')+4);n++)await page.keyboard.press('ArrowLeft');await page.keyboard.type('222333444',{delay:90});await expect(page.getByLabel('鉴权码',{exact:true})).toHaveValue('111222333444');await expect(message.getByRole('status')).toHaveText('已同步到表单');
 const samples=await page.evaluate(()=>(window as unknown as {messageSampling:{stop:()=>{y:number;height:number;opacity:string;disabled:boolean}[]}}).messageSampling.stop());expect(samples.length).toBeGreaterThan(5);expect(Math.max(...samples.map(s=>s.y))-Math.min(...samples.map(s=>s.y))).toBeLessThan(1);expect(Math.max(...samples.map(s=>s.height))-Math.min(...samples.map(s=>s.height))).toBeLessThan(1);expect(samples.every(s=>s.opacity==='1'&&!s.disabled)).toBe(true);
 for(const theme of ['dark','light']){
  if(theme==='light'){await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await choose(page,'主题','light');await page.getByRole('button',{name:'满屏编辑',exact:true}).click();}
  const input=page.getByLabel('鉴权码',{exact:true}),select=message.locator('.scenario-message-fields .select__trigger').first(),a=await input.boundingBox(),b=await select.boundingBox();expect(a!.y).toBeCloseTo(b!.y,0);expect(a!.height).toBeCloseTo(b!.height,0);
  const skin=(target:Locator)=>target.evaluate(node=>{const style=getComputedStyle(node);return {background:style.backgroundColor,radius:style.borderRadius,font:style.fontSize};});expect(await skin(input)).toEqual(await skin(select));await message.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath(`message-stable-${theme}.png`),animations:'disabled'});
 }
});

test('variable bindings support independent resizable panes with synchronized JSON and retained drafts',async({page},testInfo)=>{
 const expectFocusRoom=async(input:Locator)=>{
  // Fully reveal the field before checking room for the official 2px focus ring.
  await input.evaluate(node=>node.scrollIntoView({block:'center',inline:'nearest'}));await input.click();
  await expect.poll(()=>input.evaluate(node=>{
   const box=node.getBoundingClientRect(),clipped:string[]=[];
   for(let parent=node.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
    const style=getComputedStyle(parent),rect=parent.getBoundingClientRect(),left=rect.left+parent.clientLeft,top=rect.top+parent.clientTop;
    if(/auto|scroll|hidden|clip/.test(style.overflowX)&&(box.left-2<left-.5||box.right+2>left+parent.clientWidth+.5)||/auto|scroll|hidden|clip/.test(style.overflowY)&&(box.top-2<top-.5||box.bottom+2>top+parent.clientHeight+.5))clipped.push(`${parent.className} · ${box.top}/${box.bottom} in ${top}/${top+parent.clientHeight} scroll ${parent.scrollTop}/${parent.scrollHeight} overflow ${style.overflow}`);
   }
   return clipped;
  })).toEqual([]);
 };
 await register(page,`bindings-split-${Date.now()}`);
 const content=(await readFile('examples/scenarios/register-location.json','utf8')).replace('"steps": [','"variables":{"seed":18446744073709551615,"altImei":"000000000000001"},\n  "steps": [');
 const resource=await rpc(page,'sharedResourceCreate',{name:'变量绑定左右对照',description:'',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 变量绑定左右对照',exact:true}).click();await page.getByRole('button',{name:'编辑步骤 authenticate',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const message=page.getByRole('region',{name:'报文内容',exact:true}),bindings=page.getByRole('region',{name:'变量绑定',exact:true}),source=page.getByLabel('变量绑定 JSON',{exact:true}),fields=bindings.locator('.scenario-message-fields'),right=bindings.locator('.scenario-message-source');
 await message.getByRole('radio',{name:'左右对照',exact:true}).click();const messageHandle=message.getByRole('separator',{name:'报文表单与 JSON 宽度',exact:true});await messageHandle.focus();await page.keyboard.press('ArrowRight');const messageWidth=await messageHandle.getAttribute('aria-valuenow');
 await expect(bindings.getByRole('radio',{name:'上下布局',exact:true})).toBeChecked();await bindings.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(bindings).toHaveClass(/is-split/);await expect(source).toHaveCount(1);await expect(source).toBeVisible();
 const handle=bindings.getByRole('separator',{name:'变量绑定表单与 JSON 宽度',exact:true}),initial=Number(await handle.getAttribute('aria-valuenow'));await handle.scrollIntoViewIfNeeded();const box=await handle.boundingBox();await page.mouse.move(box!.x+2,box!.y+80);await page.mouse.down();await page.mouse.move(box!.x-48,box!.y+80,{steps:10});await page.mouse.up();await expect(handle).toHaveAttribute('aria-valuenow',String(initial-50));await handle.focus();await page.keyboard.press('Shift+ArrowRight');await expect(handle).toHaveAttribute('aria-valuenow',String(initial-10));await expect(messageHandle).toHaveAttribute('aria-valuenow',messageWidth!);
 const raw='{"/data/authenticationCode":"authCode","/data/softwareVersion":"terminal.softwareVersion","/data/imei":"altImei"}';await source.fill(raw);const imei=bindings.getByLabel('来源变量 /data/imei',{exact:true});await expect(imei).toHaveValue('altImei');await expect(bindings.getByRole('status')).toHaveText('已同步到表单');await expect(source).toBeFocused();for(let n=0;n<2;n++)await page.keyboard.press('ArrowLeft');await page.keyboard.type('XY',{delay:30});await expect(imei).toHaveValue('altImeiXY');await expect(source).toBeFocused();await imei.fill('terminal.imei');await expect(source).toContainText('terminal.imei');await expect(imei).toBeFocused();
 // Many draft bindings exercise independent scrolling without saving invalid paths.
 const many=JSON.stringify(Object.fromEntries([['/data/imei','terminal.imei'],...Array.from({length:24},(_,n)=>[`/data/custom${n}`,'terminal.imei'])]),null,2);await source.fill(many);await expect(bindings.getByRole('status')).toHaveText('已同步到表单');const before=await right.boundingBox(),leftScroll=await fields.evaluate(node=>{node.scrollTop=900;return node.scrollTop;});expect(leftScroll).toBeGreaterThan(0);expect((await right.boundingBox())!.y).toBeCloseTo(before!.y,0);const codeScroll=await right.locator('.cm-scroller').evaluate(node=>{node.scrollTop=200;return node.scrollTop;});expect(codeScroll).toBeGreaterThan(0);expect(await fields.evaluate(node=>node.scrollTop)).toBe(leftScroll);
 const incomplete='{"/data/imei":';await source.fill(incomplete);await source.evaluate(node=>node.setAttribute('data-bindings-editor-identity','retained'));await expect(fields).toHaveAttribute('inert','');await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await expect(page.locator('.scenario-editor-notice')).toHaveCount(0);
 await bindings.getByRole('radio',{name:'上下布局',exact:true}).click();await expect(source).toHaveText(incomplete);await expect(source).toHaveAttribute('data-bindings-editor-identity','retained');await bindings.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(source).toHaveAttribute('data-bindings-editor-identity','retained');await expect(handle).toHaveAttribute('aria-valuenow',String(initial-10));
 await message.getByLabel('鉴权码',{exact:true}).fill('edited');await expect(source).toHaveText(incomplete);
 await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(bindings.getByText('当前区域较窄，暂用上下布局；加宽后恢复左右对照。',{exact:true})).toBeVisible();await expect(source).toHaveText(incomplete);await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await expect(bindings).toHaveClass(/is-split/);await expect(source).toHaveText(incomplete);
 await bindings.getByRole('button',{name:'还原变量绑定 JSON',exact:true}).click();await expect(source).toContainText('/data/custom23');await expect(fields).not.toHaveAttribute('inert');await source.fill(raw);await expect(imei).toHaveValue('altImei');
 await page.getByRole('button',{name:'保存为 v2',exact:true}).click();await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();const saved=await rpc(page,'sharedResourceGet',{resourceId:resource.id});expect(saved.data.content).toContain('18446744073709551615');expect(saved.data.content).toContain(raw);expect(saved.data.content).toContain('"edited"');
 await page.getByRole('button',{name:'编辑步骤 position',exact:true}).click();await expect(bindings).toHaveClass(/is-split/);await expect(handle).toHaveAttribute('aria-valuenow',String(initial-10));await page.getByRole('button',{name:'编辑步骤 authenticate',exact:true}).click();await handle.dblclick();await expect(handle).toHaveAttribute('aria-valuenow',String(initial));
 await page.getByRole('button',{name:'高级配置',exact:true}).click();await expect(page.getByLabel('步骤 ID',{exact:true})).toHaveValue('authenticate');
 const addPath=bindings.getByPlaceholder('/data/字段 · 目标路径',{exact:true}),stepId=page.getByLabel('步骤 ID',{exact:true});
 for(const theme of ['dark','light']){
  if(theme==='light'){await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await choose(page,'主题','light');await page.getByRole('button',{name:'满屏编辑',exact:true}).click();}
  await expectFocusRoom(stepId);await page.screenshot({path:testInfo.outputPath(`bindings-advanced-focus-${theme}.png`),animations:'disabled'});
  await expectFocusRoom(addPath);await page.screenshot({path:testInfo.outputPath(`bindings-add-focus-${theme}.png`),animations:'disabled'});
  await bindings.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath(`bindings-split-${theme}.png`),animations:'disabled'});
 }
 await page.setViewportSize({width:800,height:700});await expect(bindings).not.toHaveClass(/is-split/);await expect(bindings.getByRole('radio',{name:'左右对照',exact:true})).toBeChecked();await expectFit(page);await bindings.locator('.scenario-binding-item').first().scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('bindings-split-narrow.png'),animations:'disabled'});await expectFocusRoom(stepId);await page.screenshot({path:testInfo.outputPath('bindings-advanced-narrow.png'),animations:'disabled'});
});

test('step parameter panels and root configuration JSON retain exact drafts across resizable layouts',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.stack??error.message));
 await register(page,`root-config-${Date.now()}`);
 const content=(await readFile('examples/scenarios/register-location.json','utf8')).replace('"steps": [','"variables":{"seed":18446744073709551615},\n  "steps": [');
 const resource=await rpc(page,'sharedResourceCreate',{name:'完整配置对照',description:'',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 完整配置对照',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 await page.getByRole('button',{name:'编辑步骤 heartbeat-response',exact:true}).click();
 const parameters=page.getByRole('region',{name:'步骤参数配置',exact:true});await expect(parameters.getByRole('button',{name:/关联请求$/})).toBeVisible();await expect(parameters.getByLabel('等待超时',{exact:true})).toHaveValue('5s');
 const requestBox=await parameters.getByRole('button',{name:/关联请求$/}).boundingBox(),timeoutBox=await parameters.getByLabel('等待超时',{exact:true}).boundingBox();expect(Math.abs(requestBox!.y-timeoutBox!.y)).toBeLessThan(2);
 await page.screenshot({path:testInfo.outputPath('step-parameters-dark.png'),animations:'disabled'});
 await page.getByRole('button',{name:'编辑步骤 generate-position',exact:true}).click();
 const configuration=page.getByRole('region',{name:'位置生成配置',exact:true}),source=page.getByLabel('位置生成配置 JSON',{exact:true}),fields=configuration.locator('.scenario-message-fields'),right=configuration.locator('.scenario-message-source');
 await expect(configuration.getByRole('button',{name:'直接编辑位置生成配置 JSON',exact:true})).toHaveCount(1);
 for(const title of ['起始位置','位置时间','位置附加项','位置附加项 1'])await expect(configuration.getByRole('button',{name:`直接编辑${title} JSON`,exact:true})).toHaveCount(0);
 await configuration.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(configuration).toHaveClass(/is-split/);await expect(source).toBeVisible();
 const handle=configuration.getByRole('separator',{name:'位置生成配置表单与 JSON 宽度',exact:true}),initial=Number(await handle.getAttribute('aria-valuenow'));await handle.focus();await page.keyboard.press('ArrowRight');await expect(handle).toHaveAttribute('aria-valuenow',String(initial+10));
 await handle.scrollIntoViewIfNeeded();const box=await handle.boundingBox();await page.mouse.move(box!.x+2,box!.y+80);await page.mouse.down();await page.mouse.move(box!.x-28,box!.y+80,{steps:8});await page.mouse.up();await expect(handle).toHaveAttribute('aria-valuenow',String(initial-20));
 const raw='{ "base":{"alarm":0,"status":3,"latitude":31230410,"longitude":121473700,"altitude":10,"speed":485,"direction":90,"time":{"year":2026,"month":1,"day":1,"hour":0,"minute":0,"second":0},"extras":[{"id":49,"value":"0C"}]},"latitudeStep":0,"longitudeStep":0,"secondsStep":1,"jitter":0 }';
 await source.fill(raw);const latitude=configuration.getByLabel('纬度（度 × 10⁶）',{exact:true});await expect(latitude).toHaveValue('31230410');await expect(source).toBeFocused();await latitude.fill('31230420');await expect(source).toContainText('31230420');await expect(latitude).toBeFocused();
 const before=await right.boundingBox(),leftScroll=await fields.evaluate(node=>{node.scrollTop=500;return node.scrollTop;});expect(leftScroll).toBeGreaterThan(0);expect((await right.boundingBox())!.y).toBeCloseTo(before!.y,0);
 const incomplete='{"base":';await source.fill(incomplete);await source.evaluate(node=>node.setAttribute('data-config-editor','retained'));await expect(fields).toHaveAttribute('inert','');await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await expect(page.locator('.scenario-editor-notice')).toHaveCount(0);
 await configuration.getByRole('radio',{name:'上下布局',exact:true}).click();await configuration.getByRole('button',{name:'直接编辑位置生成配置 JSON',exact:true}).click();await expect(source).toBeHidden();await expect(page.getByRole('button',{name:'保存为 v2',exact:true})).toBeDisabled();await configuration.getByRole('button',{name:'直接编辑位置生成配置 JSON',exact:true}).click();await expect(source).toHaveText(incomplete);await configuration.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(source).toHaveAttribute('data-config-editor','retained');
 await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(source).toHaveText(incomplete);await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await expect(configuration).toHaveClass(/is-split/);await expect(handle).toHaveAttribute('aria-valuenow',String(initial-20));await expect(source).toHaveText(incomplete);
 await configuration.getByRole('button',{name:'还原位置生成配置 JSON',exact:true}).click();await expect(latitude).toHaveValue('31230420');await source.fill('{"base":{"latitude":1,"latitude":2}}');await expect(configuration.getByRole('status')).toContainText('重复');await expect(latitude).toHaveValue('31230420');await configuration.getByRole('button',{name:'还原位置生成配置 JSON',exact:true}).click();
 // Changing a configuration's JSON type keeps its single editor alive, allowing repair.
 await source.evaluate(node=>node.setAttribute('data-config-editor','retained'));await source.fill('null');expect(errors).toEqual([]);await expect(source).toHaveAttribute('data-config-editor','retained');await expect(source).toBeFocused();await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(source).toHaveText('null');await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await expect(source).toHaveText('null');await source.evaluate(node=>node.setAttribute('data-config-editor','retained'));await source.fill('[]');await expect(source).toHaveAttribute('data-config-editor','retained');await source.fill(raw.replace('31230410','31230420'));await expect(latitude).toHaveValue('31230420');
 await page.getByRole('button',{name:'编辑步骤 position',exact:true}).click();const message=page.getByRole('region',{name:'报文内容',exact:true});await expect(message.getByRole('button',{name:/直接编辑.*JSON/})).toHaveCount(1);await page.getByRole('button',{name:'编辑步骤 generate-position',exact:true}).click();await expect(configuration).toHaveClass(/is-split/);await expect(handle).toHaveAttribute('aria-valuenow',String(initial-20));
 await page.getByRole('button',{name:'保存为 v2',exact:true}).click();await expect(page.getByRole('button',{name:'保存为 v3',exact:true})).toBeDisabled();const saved=await rpc(page,'sharedResourceGet',{resourceId:resource.id});expect(saved.data.content).toContain('18446744073709551615');expect(saved.data.content).toContain('31230420');
 await fields.evaluate(node=>node.scrollTop=0);await configuration.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('location-config-split-dark.png'),animations:'disabled'});
 await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await choose(page,'主题','light');await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await configuration.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('location-config-split-light.png'),animations:'disabled'});
 await page.setViewportSize({width:800,height:700});await expect(configuration).not.toHaveClass(/is-split/);await expect(configuration.getByRole('radio',{name:'左右对照',exact:true})).toBeChecked();await expectFit(page);await page.setViewportSize({width:1440,height:1000});await expect(configuration).toHaveClass(/is-split/);expect(errors).toEqual([]);
});

test('initial variables, raw request metadata and object assertions expose one complete JSON comparison',async({page},testInfo)=>{
 await register(page,`other-configs-${Date.now()}`);
 const content='{ "formatVersion":1,"name":"其他配置","variables":{"seed":18446744073709551615,"nested":{"a":[1,2]}},"steps":[{"id":"raw","type":"rawSend","hex":"7E0002000001380000000100013B7E","response":{"messageId":2,"serialNumber":1}},{"id":"check","type":"assert","request":"raw","path":"/body/data/result","equals":{"result":0,"nested":[true]}}] }';
 await rpc(page,'sharedResourceCreate',{name:'其他配置',description:'',data:{kind:'scenario',content}});await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 其他配置',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 await page.getByRole('button',{name:'场景设置',exact:true}).click();const variables=page.getByRole('region',{name:'初始变量',exact:true});await variables.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(variables).toHaveClass(/is-split/);await expect(variables.getByRole('button',{name:/直接编辑.*JSON/})).toHaveCount(0);await expect(page.getByLabel('初始变量 JSON',{exact:true})).toContainText('18446744073709551615');
 await page.getByRole('button',{name:'编辑步骤 raw',exact:true}).click();const metadata=page.getByRole('region',{name:'请求关联信息',exact:true});await metadata.getByRole('radio',{name:'左右对照',exact:true}).click();await page.getByLabel('请求关联信息 JSON',{exact:true}).fill('{"messageId":2,"serialNumber":17}');await expect(metadata.getByLabel('消息流水号',{exact:true})).toHaveValue('17');
 await page.getByRole('button',{name:'编辑步骤 check',exact:true}).click();const assertion=page.getByRole('region',{name:'期望值',exact:true});await assertion.getByRole('radio',{name:'左右对照',exact:true}).click();await page.getByLabel('期望值 JSON',{exact:true}).fill('[18446744073709551615,0]');await expect(page.getByLabel('期望值 JSON',{exact:true})).toBeFocused();await expect(assertion.getByRole('status')).toHaveText('已同步到表单');await expect(assertion.getByRole('button',{name:/直接编辑.*JSON/})).toHaveCount(0);
 await page.getByRole('button',{name:'场景设置',exact:true}).click();await expect(variables).toHaveClass(/is-split/);await expect(page.getByLabel('初始变量 JSON',{exact:true})).toContainText('18446744073709551615');
 await page.screenshot({path:testInfo.outputPath('shared-scene-settings-dark.png'),animations:'disabled'});
});

test('full-screen scene toolbar respects macOS insets and step menus share the list icons',async({page},testInfo)=>{
 await register(page,`scene-chrome-${Date.now()}`);
 const content='{"formatVersion":1,"name":"原生标题栏","variables":{},"steps":[{"id":"pause","type":"delay","duration":"1s"}]}';
 await rpc(page,'sharedResourceCreate',{name:'原生标题栏',description:'',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 原生标题栏',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'满屏编辑 · 原生标题栏',exact:true}),heading=modal.locator('.project-tool-heading');
 const inset=(target:Locator)=>target.evaluate(node=>Number.parseFloat(getComputedStyle(node).paddingInlineStart));
 expect(await inset(heading)).toBe(12);
 // Browser CSS simulation covers the portal's host inset, not native AppKit buttons.
 await page.evaluate(()=>{document.documentElement.dataset.windowChrome='macos-overlay';document.documentElement.dataset.windowFullscreen='false';});
 expect(await inset(heading)).toBe(96);expect((await modal.getByRole('heading',{name:'原生标题栏',exact:true}).boundingBox())!.x).toBeGreaterThanOrEqual(96);
 await modal.getByRole('button',{name:'在此步骤后添加',exact:true}).click();
 const menu=page.getByRole('menu',{name:'在此步骤后添加',exact:true});
 await expect(menu).toBeVisible();
 for(const type of ['connect','disconnect','send','rawSend','delay','wait','waitState','assert','extract','generateLocation','loop','periodic'])await expect(menu.locator(`.scenario-step-icon-${type}`)).toHaveCount(1);
 const color=(target:Locator)=>target.evaluate(node=>getComputedStyle(node).color);
 expect(await color(menu.locator('.scenario-step-icon-delay'))).toBe(await color(modal.locator('.scenario-step-list .scenario-step-icon-delay')));
 await page.screenshot({path:testInfo.outputPath('scene-native-inset-menu-dark.png'),animations:'disabled'});await page.keyboard.press('Escape');
 await modal.getByRole('tab',{name:'JSON 源码',exact:true}).click();expect(await inset(heading)).toBe(96);
 await modal.getByRole('button',{name:'更多场景操作',exact:true}).click();await page.getByRole('menuitem',{name:'编写指南',exact:true}).click();expect(await inset(modal.locator('.shared-scene-document-heading'))).toBe(96);
 await modal.getByRole('button',{name:'返回场景编辑',exact:true}).click();await modal.getByRole('tab',{name:'可视化编排',exact:true}).click();
 await page.evaluate(()=>{document.documentElement.dataset.windowFullscreen='true';});expect(await inset(heading)).toBe(12);
 await page.evaluate(()=>{document.documentElement.dataset.windowFullscreen='false';});
 await page.setViewportSize({width:800,height:700});expect(await inset(heading)).toBe(96);await expectFit(page);await expect(modal.getByRole('button',{name:'退出满屏编辑',exact:true})).toBeInViewport();
 await modal.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await choose(page,'主题','light');await page.getByRole('button',{name:'满屏编辑',exact:true}).click();await modal.getByRole('button',{name:'在此步骤后添加',exact:true}).click();await expect(menu).toBeVisible();await menu.getByRole('menuitem',{name:'建立连接',exact:true}).focus();await page.screenshot({path:testInfo.outputPath('scene-native-inset-menu-light-narrow.png'),animations:'disabled'});
 await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);await page.keyboard.press('Escape');await expect(modal).toHaveCount(0);
});

test('server port tests use draft values on the host and isolate stale responses without saving',async({page})=>{
 const tcp=createServer(socket=>socket.end()),udp=createSocket('udp4');let respond=true;
 udp.on('message',(_data,peer)=>{if(respond)udp.send('response',peer.port,peer.address);});
 await new Promise<void>(resolve=>tcp.listen(0,'127.0.0.1',resolve));await new Promise<void>(resolve=>udp.bind(0,'127.0.0.1',resolve));
 try{
  const tcpPort=(tcp.address() as {port:number}).port,udpPort=udp.address().port;
  await register(page,`probe-ui-${Date.now()}`);await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('button',{name:'新建服务器',exact:true}).click();
  await page.getByLabel('资源名称',{exact:true}).fill('未保存的探测配置');
  await page.getByLabel('TCP 端口',{exact:true}).fill(String(tcpPort));await page.getByLabel('UDP 端口',{exact:true}).fill(String(udpPort));
  const tcpTest=page.getByRole('button',{name:'测试 TCP 端口',exact:true}),udpTest=page.getByRole('button',{name:'测试 UDP 端口',exact:true});
  await tcpTest.click();await expect(page.getByRole('status').filter({hasText:'TCP 连接测试通过'})).toBeVisible();await expect(page.getByText('测试连接已关闭，未发送 808 报文。',{exact:true})).toBeVisible();
  await udpTest.click();await expect(page.getByRole('status').filter({hasText:'已收到 UDP 响应'})).toBeVisible();
  expect((await rpc(page,'sharedResourceList',{offset:0,limit:20})).total).toBe(0);
  expect(await rpc(page,'projectList',{offset:0,limit:20})).toEqual([]);
  respond=false;await udpTest.click();await expect(page.getByRole('status').filter({hasText:'已发送，连通性未确认'})).toBeVisible();
  await page.getByLabel('TCP 端口',{exact:true}).fill('0');await expect(tcpTest).toBeDisabled();await expect(page.getByText('TCP 连接测试通过',{exact:false})).toHaveCount(0);
  await page.getByLabel('TCP 端口',{exact:true}).fill(String(tcpPort));
  let release!:()=>void,entered!:()=>void;const held=new Promise<void>(resolve=>release=resolve),arrived=new Promise<void>(resolve=>entered=resolve);
  await page.route('**/api/v1/rpc',async route=>{const request=route.request().postDataJSON();if(request.operation==='serverProbe'&&request.input.transport==='tcp'){entered();await held;}await route.continue();});
  await tcpTest.click();await arrived;await expect(tcpTest).toBeDisabled();
  await page.getByLabel('主机 / IP',{exact:true}).fill('localhost');
  await expect(page.getByText('连通性未确认',{exact:false})).toHaveCount(0);await expect(tcpTest).toBeEnabled();
  const oldResponse=page.waitForResponse(response=>response.url().endsWith('/api/v1/rpc')&&response.request().postDataJSON().operation==='serverProbe');release();await oldResponse;
  await expect(page.getByText('TCP 连接测试通过',{exact:false})).toHaveCount(0);
  await page.unroute('**/api/v1/rpc');await tcpTest.click();await expect(page.getByRole('status').filter({hasText:'TCP 连接测试通过'})).toBeVisible();
  await new Promise<void>(resolve=>tcp.close(()=>resolve()));
  await tcpTest.click();await expect(page.getByRole('status').filter({hasText:'目标拒绝连接'})).toBeVisible();
  await expect(page.getByLabel('资源名称',{exact:true})).toHaveValue('未保存的探测配置');
  await mkdir('artifacts/ui',{recursive:true});
  for(const theme of ['dark','light']){await choose(page,'主题',theme);await page.screenshot({animations:'disabled',path:`artifacts/ui/server-port-probe-${theme}.png`});}
  await page.setViewportSize({width:640,height:1000});const projects=page.getByRole('button',{name:'项目窗口',exact:true});if(await projects.getAttribute('aria-pressed')==='true')await projects.click();
  await expect(tcpTest).toBeInViewport();await expect(udpTest).toBeInViewport();await expectFit(page);
 }finally{if(tcp.listening)await new Promise<void>(resolve=>tcp.close(()=>resolve()));await new Promise<void>(resolve=>udp.close(resolve));}
});

test('public resource rows expand their editors in place and preserve separate drafts',async({page})=>{
 await register(page,`inline-library-${Date.now()}`);
 const a=await rpc(page,'sharedResourceCreate',{name:'行内资源 A',description:'地址 A',data:{kind:'server',host:'localhost',tcpPort:3927,udpPort:3721}});
 await rpc(page,'sharedResourceCreate',{name:'行内资源 B',description:'地址 B',data:{kind:'server',host:'127.0.0.1',tcpPort:4927,udpPort:4721}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();
 const tabs=page.getByRole('tablist',{name:'已打开的项目视图',exact:true});
 expect(await tabs.getByRole('tab',{name:'公共资源',exact:true}).evaluate(tab=>tab.getBoundingClientRect().width)).toBeLessThan(180);
 const list=page.getByRole('grid',{name:'公共资源列表',exact:true});
 const rowA=list.getByRole('row').filter({has:page.getByText('行内资源 A',{exact:true})});
 for(const text of ['地址 A','localhost','TCP','3927','UDP','3721'])await expect(rowA).toContainText(text);
 await rowA.getByRole('gridcell').nth(2).click();
 const panel=list.locator('.shared-resource-detail-row');
 await expect(panel).toHaveCount(1);await expect(panel.getByLabel('资源名称',{exact:true})).toHaveValue('行内资源 A');
 expect(await panel.evaluate(row=>row.previousElementSibling?.textContent)).toContain('行内资源 A');
 // Typing into a collection cell must preserve both the input node and caret.
 // Filling a whole value cannot detect a delayed controlled-value replacement.
 const resourceName=panel.getByLabel('资源名称',{exact:true});
 const originalInput=await resourceName.elementHandle();
 await resourceName.focus();await resourceName.evaluate((input:HTMLInputElement)=>input.setSelectionRange(2,2));
 await page.keyboard.type('XY');
 await expect(resourceName).toHaveValue('行内XY资源 A');
 expect(await resourceName.evaluate((input:HTMLInputElement)=>[input.selectionStart,input.selectionEnd])).toEqual([4,4]);
 expect(await resourceName.evaluate((input,original)=>input===original,originalInput)).toBe(true);
 await page.keyboard.press('Backspace');await expect(resourceName).toHaveValue('行内X资源 A');
 expect(await resourceName.evaluate((input:HTMLInputElement)=>input.selectionStart)).toBe(3);
 await resourceName.evaluate((input:HTMLInputElement)=>input.setSelectionRange(2,3));await page.keyboard.type('替换');
 await expect(resourceName).toHaveValue('行内替换资源 A');
 expect(await resourceName.evaluate((input:HTMLInputElement)=>input.selectionStart)).toBe(4);
 await resourceName.fill('行内资源 A');
 const host=panel.getByLabel('主机 / IP',{exact:true});
 await host.focus();await host.evaluate((input:HTMLInputElement)=>input.setSelectionRange(5,5));await page.keyboard.type('12');
 await expect(host).toHaveValue('local12host');
 expect(await host.evaluate((input:HTMLInputElement)=>input.selectionStart)).toBe(7);
 await host.fill('localhost');
 await panel.getByLabel('TCP 端口',{exact:true}).fill('5927');
 // Row presses toggle once, including after editing. Collapsing keeps the draft.
 await rowA.getByRole('gridcell').nth(2).click();await expect(panel).toHaveCount(0);
 await expect(rowA).toHaveAttribute('data-detail-expanded','false');
 await rowA.getByRole('gridcell').nth(2).click();await expect(panel.getByLabel('TCP 端口',{exact:true})).toHaveValue('5927');
 await expect(rowA).toHaveAttribute('data-detail-expanded','true');
 await rowA.focus();await page.keyboard.press('Enter');await expect(panel).toHaveCount(0);
 await rowA.focus();await page.keyboard.press('Enter');await expect(panel.getByLabel('TCP 端口',{exact:true})).toHaveValue('5927');
 await page.getByRole('button',{name:'展开编辑资源 行内资源 B',exact:true}).click();
 await expect(panel.getByLabel('资源名称',{exact:true})).toHaveValue('行内资源 B');
 await panel.getByLabel('TCP 端口',{exact:true}).fill('6927');
 await page.getByRole('button',{name:'展开编辑资源 行内资源 A',exact:true}).click();
 await expect(panel.getByLabel('TCP 端口',{exact:true})).toHaveValue('5927');
 await expect(rowA).toContainText('3927');await expect(rowA).not.toContainText('5927');
 await openResourceInspector(page,'项目引用');
 await expect(page.getByRole('heading',{name:'引用此资源的项目',exact:true})).toBeVisible();
 await closeResourceInspector(page);
 await expect(panel.getByLabel('TCP 端口',{exact:true})).toHaveValue('5927');
 const order=await list.locator('.shared-resource-row').evaluateAll(rows=>rows.map(row=>row.getAttribute('data-key')));
 await panel.getByRole('button',{name:'保存为 v2',exact:true}).click();
 await expect(panel.getByRole('button',{name:'保存为 v3',exact:true})).toBeVisible();
 await expect(panel.getByLabel('TCP 端口',{exact:true})).toHaveValue('5927');
 await expect(rowA).toContainText('5927');await expect(rowA).not.toContainText('3927');
 expect(await list.locator('.shared-resource-row').evaluateAll(rows=>rows.map(row=>row.getAttribute('data-key')))).toEqual(order);
 expect((await rpc(page,'sharedResourceGet',{resourceId:a.id})).data.tcpPort).toBe(5927);
 await panel.getByLabel('TCP 端口',{exact:true}).fill('5930');await panel.getByRole('button',{name:'保存为 v3',exact:true}).click();
 expect((await rpc(page,'sharedResourceGet',{resourceId:a.id})).data.tcpPort).toBe(5930);
 await page.getByRole('button',{name:'收起资源 行内资源 A',exact:true}).click();
 await expect(panel).toHaveCount(0);
 await page.getByRole('button',{name:'展开编辑资源 行内资源 B',exact:true}).click();
 await expect(panel.getByLabel('TCP 端口',{exact:true})).toHaveValue('6927');
 await panel.getByRole('button',{name:'取消编辑',exact:true}).click();
 await expect(panel).toHaveCount(0);await page.getByRole('button',{name:'展开编辑资源 行内资源 B',exact:true}).click();
 await expect(panel.getByLabel('TCP 端口',{exact:true})).toHaveValue('4927');
 await page.setViewportSize({width:640,height:1000});
 const projects=page.getByRole('button',{name:'项目窗口',exact:true});if(await projects.getAttribute('aria-pressed')==='true')await projects.click();
 const scroller=page.locator('.shared-resource-table .table__scroll-container');await scroller.evaluate(node=>node.scrollLeft=node.scrollWidth);
 const visible=await scroller.boundingBox();
 for(const label of ['资源名称','主机 / IP','TCP 端口','UDP 端口']){const field=await panel.getByLabel(label,{exact:true}).boundingBox();expect(field!.x).toBeGreaterThanOrEqual(visible!.x);expect(field!.x+field!.width).toBeLessThanOrEqual(visible!.x+visible!.width);}
 await expectFit(page);
});


test('project metadata, rename shortcut and tree preferences remain consistent across refresh',async({page})=>{
 await register(page,`tree-preferences-${Date.now()}`);
 const a=await rpc(page,'projectCreate',{name:'Alpha 项目',description:'基本信息',config:config()});
 await rpc(page,'projectCreate',{name:'Zulu 项目',description:'',config:config()});
 await page.getByRole('treeitem',{name:'Alpha 项目',exact:true}).click();await page.keyboard.press('Alt+2');
 await expect(page.getByLabel('编辑项目名称',{exact:true})).toHaveCount(0);
 await page.getByLabel('公共主机',{exact:true}).fill('draft.example.test');
 await page.getByRole('button',{name:'重命名项目 Alpha 项目',exact:true}).click();
 const name=page.getByLabel('编辑项目名称',{exact:true});await expect(name).toBeFocused();
 expect(await name.evaluate((input:HTMLInputElement)=>[input.selectionStart,input.selectionEnd])).toEqual([0,'Alpha 项目'.length]);
 await name.fill('Beta 项目');await page.getByLabel('编辑项目说明',{exact:true}).fill('项目级说明');
 await expect(page.getByRole('treeitem',{name:'Beta 项目',exact:true})).toBeVisible();
 await expect(page.getByRole('tab',{name:'Beta 项目 / 终端配置',exact:true})).toBeVisible();
 await expect(page.getByRole('tab',{name:'Beta 项目 / 项目概览',exact:true}).locator('.tab-dirty')).toBeVisible();
 await page.keyboard.press('Alt+2');await expect(page.getByLabel('公共主机',{exact:true})).toHaveValue('draft.example.test');
 await page.getByRole('button',{name:'Beta 项目',exact:true}).focus();await page.keyboard.press('F2');await expect(name).toBeFocused();
 await page.keyboard.press('ControlOrMeta+s');await expect(page.getByRole('status')).toContainText('已保存新修订');
 const saved=await rpc(page,'projectGet',{projectId:a.summary.id});expect(saved.summary.name).toBe('Beta 项目');expect(saved.summary.description).toBe('项目级说明');expect(saved.revision.config.profile.server.host).toBe('draft.example.test');
 await page.getByRole('button',{name:'项目排序',exact:true}).click();await page.getByRole('menuitem',{name:'名称 · 降序',exact:true}).click();
 await expect(page.getByRole('treeitem').locator('strong')).toHaveText(['Zulu 项目','Beta 项目']);
 await page.getByRole('button',{name:'展开项目 Zulu 项目',exact:true}).click();await page.getByRole('button',{name:'收起项目 Beta 项目',exact:true}).click();
 await page.reload();await expect(page.getByRole('treeitem').locator('strong')).toHaveText(['Zulu 项目','Beta 项目']);
 await expect(page.getByRole('button',{name:'收起项目 Zulu 项目',exact:true})).toHaveAttribute('aria-expanded','true');await expect(page.getByRole('button',{name:'展开项目 Beta 项目',exact:true})).toHaveAttribute('aria-expanded','false');
 await page.getByRole('button',{name:'收起项目 Zulu 项目',exact:true}).click();await page.reload();
 await expect(page.getByRole('button',{name:'展开项目 Zulu 项目',exact:true})).toHaveAttribute('aria-expanded','false');await expect(page.getByRole('button',{name:'展开项目 Beta 项目',exact:true})).toHaveAttribute('aria-expanded','false');
});


test('project tree dragging persists manual order without selecting a project or losing drafts',async({page})=>{
 await register(page,`tree-drag-${Date.now()}`);
 for(const name of ['拖动 A','拖动 B','拖动 C','拖动 D'])await rpc(page,'projectCreate',{name,description:'',config:config()});
 await page.getByRole('treeitem',{name:'拖动 A',exact:true}).click();await page.keyboard.press('Alt+2');await page.getByLabel('公共主机',{exact:true}).fill('draft.example.test');
 await page.getByRole('button',{name:'展开项目 拖动 B',exact:true}).click();
 const calls:any[]=[];await page.route('**/api/v1/rpc',async route=>{const call=route.request().postDataJSON();if(call.operation==='projectMove')calls.push(call);await route.continue();});
 async function drag(sourceName:string,targetName:string,edge:'before'|'after',cancel=false){
  const sourceButton=page.getByRole('button',{name:sourceName,exact:true});await sourceButton.scrollIntoViewIfNeeded();const source=await sourceButton.boundingBox();expect(source).not.toBeNull();
  await page.mouse.move(source!.x+source!.width/2,source!.y+source!.height/2);await page.mouse.down();
  try{
   await page.mouse.move(source!.x+source!.width/2+8,source!.y+source!.height/2);await expect(page.locator('.project-drag-preview')).toBeVisible();
   const target=page.getByRole('treeitem',{name:targetName,exact:true}).locator('xpath=ancestor::div[@data-project-drop-id][1]');const row=target.locator('.project-tree-row');await row.scrollIntoViewIfNeeded();const box=await row.boundingBox();expect(box).not.toBeNull();
   await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height*(edge==='before'?.2:.8),{steps:10});await expect(target).toHaveClass(new RegExp(`is-drop-${edge}`));
   if(cancel)await page.keyboard.press('Escape');
  }finally{await page.mouse.up();}
  await expect(page.locator('.project-drag-preview')).toHaveCount(0);
 }
 await drag('拖动 D','拖动 B','before');await expect(page.getByRole('treeitem').locator('strong')).toHaveText([/拖动 A/,/拖动 D/,/拖动 B/,/拖动 C/]);
 expect(calls).toHaveLength(1);expect(calls[0].input).toMatchObject({placement:'before',fromSort:'createdAsc'});await expect(page.getByLabel('公共主机',{exact:true})).toHaveValue('draft.example.test');
 await expect(page.getByRole('button',{name:'收起项目 拖动 B',exact:true})).toHaveAttribute('aria-expanded','true');
 await drag('拖动 D','拖动 C','after');await expect(page.getByRole('treeitem').locator('strong')).toHaveText([/拖动 A/,/拖动 B/,/拖动 C/,/拖动 D/]);
 const count=calls.length;await drag('拖动 D','拖动 A','before',true);expect(calls).toHaveLength(count);await expect(page.getByLabel('公共主机',{exact:true})).toHaveValue('draft.example.test');
 await page.reload();await expect(page.getByRole('treeitem').locator('strong')).toHaveText([/拖动 A/,/拖动 B/,/拖动 C/,/拖动 D/]);
 await page.getByRole('button',{name:'拖动 D',exact:true}).focus();await page.keyboard.press('Alt+ArrowUp');await expect(page.getByRole('treeitem').locator('strong')).toHaveText([/拖动 A/,/拖动 B/,/拖动 D/,/拖动 C/]);
 await page.getByRole('button',{name:'项目排序',exact:true}).click();await page.getByRole('menuitem',{name:'名称 · 降序',exact:true}).click();await expect(page.getByRole('treeitem').locator('strong')).toHaveText([/拖动 D/,/拖动 C/,/拖动 B/,/拖动 A/]);
 await drag('拖动 A','拖动 C','before');await expect(page.getByRole('treeitem').locator('strong')).toHaveText([/拖动 D/,/拖动 A/,/拖动 C/,/拖动 B/]);expect(calls.at(-1).input.fromSort).toBe('nameDesc');
 await page.getByRole('button',{name:'项目排序',exact:true}).click();await page.getByRole('menuitem',{name:'名称 · 升序',exact:true}).click();await page.getByRole('button',{name:'项目排序',exact:true}).click();await page.getByRole('menuitem',{name:'手动排序 · 拖动调整',exact:true}).click();await expect(page.getByRole('treeitem').locator('strong')).toHaveText([/拖动 D/,/拖动 A/,/拖动 C/,/拖动 B/]);
});

test('home dashboard uses owned aggregates, real live counters and preserves project drafts',async({page})=>{
 await register(page,`dashboard-${Date.now()}`);
 const home=page.getByRole('main',{name:'首页仪表盘',exact:true});
 await expect(page.getByRole('tab',{name:'首页仪表盘',exact:true})).toHaveAttribute('aria-selected','true');
 await expect(home.getByText('从第一个模拟项目开始',{exact:true})).toBeVisible();
 const heat=home.getByLabel('运行活动热力图',{exact:true});
 let activityReads=0;page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc')&&request.postDataJSON()?.operation==='dashboardActivity')activityReads++;});
 await heat.getByRole('tab',{name:'近一月',exact:true}).click();
 await home.getByRole('button',{name:'刷新仪表盘',exact:true}).click();expect(activityReads).toBe(0);
 await heat.getByRole('button',{name:'查询热度',exact:true}).click();await expect(heat.locator('.dashboard-activity-day')).toHaveCount(30);expect(activityReads).toBe(1);
 await heat.getByRole('tab',{name:'当天',exact:true}).click();await expect(heat.locator('.dashboard-activity-day')).toHaveCount(0);expect(activityReads).toBe(1);
 await heat.getByRole('button',{name:'查询热度',exact:true}).click();await expect(heat.locator('.dashboard-activity-cell')).toHaveCount(24);expect(activityReads).toBe(2);
 const retainedHome=page.locator('main.project-dashboard');
 const homeScroll=await home.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;});expect(homeScroll).toBeGreaterThan(0);
 const activityStamp=await heat.locator('.dashboard-activity-summary time').getAttribute('datetime');
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await expect(retainedHome).toHaveCount(1);await expect(retainedHome).toBeHidden();
 await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();await expect(home).toBeVisible();
 await expect.poll(()=>home.evaluate(el=>el.scrollTop)).toBeCloseTo(homeScroll,0);
 await expect(heat.getByRole('tab',{name:'当天',exact:true})).toHaveAttribute('aria-selected','true');await expect(heat.locator('.dashboard-activity-cell')).toHaveCount(24);
 await expect(heat.locator('.dashboard-activity-summary time')).toHaveAttribute('datetime',activityStamp!);expect(activityReads).toBe(2);
 const project=await rpc(page,'projectCreate',{name:'仪表盘联调',description:'',config:config()});
 await home.getByRole('button',{name:'刷新仪表盘',exact:true}).click();
 await expect(home.getByRole('group',{name:'项目总览',exact:true})).toContainText('100 台已配置终端');
 await home.getByRole('button',{name:'打开项目 仪表盘联调',exact:true}).click();
 await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();
 await page.getByLabel('公共主机').fill('unsaved.example.test');
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'dashboard-run',projects:[{projectId:project.summary.id,revision:1}]});
 try{
  await expect.poll(async()=>(await rpc(page,'dashboard',{})).live.online).toBe(100);
  await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();
  await expect(home.getByRole('group',{name:'当前在线终端',exact:true}).locator('.dashboard-number')).toHaveText('100');
  await expect(home.getByRole('group',{name:'活动运行发送帧',exact:true}).locator('.dashboard-number')).not.toHaveText('0');
  await expect(home.getByText('正在建立实时曲线',{exact:true})).not.toBeVisible({timeout:12000});
  await expect(home.locator('svg[role=group] [role=button]').first()).toBeVisible();
  await expect(home.locator('.dashboard-chart-legend')).toContainText('发送（实线）');
  await expect(home.locator('.dashboard-chart-legend')).toContainText('接收（虚线）');
  await expect(home.locator('.dashboard-chart-lines path[data-series="sent"]').first()).toHaveAttribute('stroke','var(--dashboard-cyan)',{timeout:12000});
  await expect(home.locator('.dashboard-chart-lines path[data-series="received"]').first()).toHaveAttribute('stroke-dasharray','6 4');
  for(const theme of ['dark','light']){await choose(page,'主题',theme);for(const width of [1440,800]){await page.setViewportSize({width,height:1000});await expectFit(page);}await page.screenshot({animations:'disabled',path:`artifacts/ui/projects-dashboard-${theme}.png`});}
  await page.setViewportSize({width:1440,height:1000});
  await home.getByRole('button',{name:'监控项目 仪表盘联调',exact:true}).click();
  await expect(page.getByRole('heading',{name:'终端监控',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'仪表盘联调 / 终端配置',exact:true}).click();
  await expect(page.getByLabel('公共主机')).toHaveValue('unsaved.example.test');
 }finally{
  await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'dashboard-stop',projectIds:[project.summary.id]});
 }
 await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();
 await expect(home.getByRole('group',{name:'活动运行发送帧',exact:true}).locator('.dashboard-number')).toHaveText('0',{timeout:12000});
 await expect(home.getByRole('group',{name:'活动运行接收帧',exact:true}).locator('.dashboard-number')).toHaveText('0');
 await expect(home.locator('.dashboard-scope-note')).toContainText('已结束运行的最终数据请到对应项目的「运行历史」查看');
 expect(started.members[0].runId).toBeTruthy();
});

test('monitor tabs restore terminal context and stop hidden polling; a new run and closed tab start fresh',async({page})=>{
 await register(page,`view-monitor-${Date.now()}`);
 const c=config();c.profile.groups=[{...c.profile.groups[2],count:45,range:{start:'00000000015800000001',end:'00000000015800000045'}}];
 const project=await rpc(page,'projectCreate',{name:'监控上下文',description:'',config:c});
 const peer=await rpc(page,'projectCreate',{name:'其他项目',description:'',config:c});
 await page.getByRole('treeitem',{name:'监控上下文',exact:true}).click();
 const start=async(id:string)=>rpc(page,'projectsStart',{controlEpoch:'0',requestId:id,projects:[{projectId:project.summary.id,revision:1}]});
 let started=await start('view-monitor-first');let runId=started.members[0].runId;
 try{
  await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.filter((t:any)=>t.state==='online').length).toBe(45);
  await page.keyboard.press('Alt+4');await page.getByLabel('筛选实际终端',{exact:true}).fill('2019');
  await page.getByRole('button',{name:'下一页终端',exact:true}).click();
  const terminal=page.getByRole('link',{name:'查看终端 00000000015800000023',exact:true});await terminal.click();
  await page.getByRole('button',{name:'暂停显示',exact:true}).click();
  await page.getByRole('tablist',{name:'所选终端工作区',exact:true}).getByRole('tab',{name:'指标历史',exact:true}).click();
  await page.getByRole('tablist',{name:'指标历史显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true}).click();
  await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();
  await page.getByRole('treeitem',{name:'其他项目',exact:true}).click();await expect(page.getByLabel('编辑项目名称',{exact:true})).toHaveValue(peer.summary.name);
  let hiddenReads=0;const onRequest=(request:any)=>{if(request.url().endsWith('/api/v1/rpc')&&['runMonitor','runPackets','runMetrics'].includes(request.postDataJSON()?.operation))hiddenReads++;};page.on('request',onRequest);
  await page.waitForTimeout(2200);expect(hiddenReads).toBe(0);page.off('request',onRequest);
  await page.getByRole('tab',{name:'监控上下文 / 终端监控',exact:true}).click();
  await expect(page.getByLabel('筛选实际终端',{exact:true})).toHaveValue('2019');
  await expect(terminal).toBeVisible();await expect(page.getByRole('heading',{name:'00000000015800000023',exact:true})).toBeVisible();
  await expect(page.getByRole('tablist',{name:'所选终端工作区',exact:true}).getByRole('tab',{name:'指标历史',exact:true})).toHaveAttribute('aria-selected','true');
  await expect(page.getByRole('tablist',{name:'指标历史显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true})).toHaveAttribute('aria-selected','true');
  await page.getByRole('tablist',{name:'所选终端工作区',exact:true}).getByRole('tab',{name:'收发报文',exact:true}).click();await expect(page.getByRole('button',{name:'继续实时',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'关闭标签：监控上下文 / 终端监控',exact:true}).click();await page.getByRole('treeitem',{name:'监控上下文',exact:true}).click();await page.keyboard.press('Alt+4');
  await expect(page.getByLabel('筛选实际终端',{exact:true})).toHaveValue('');await expect(page.getByRole('button',{name:'暂停显示',exact:true})).toBeVisible();
  await page.getByLabel('筛选实际终端',{exact:true}).fill('last-run-only');
  await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'view-monitor-first-stop',projectIds:[project.summary.id]});await expect.poll(async()=>(await rpc(page,'runGet',{runId})).lifecycle).toBe('finished');
  started=await start('view-monitor-second');runId=started.members[0].runId;
  await expect(page.getByLabel('筛选实际终端',{exact:true})).toHaveValue('');
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'view-monitor-cleanup',projectIds:[project.summary.id]});}
});

test('scenario and code editor tabs retain step, unfinished input, selection, undo and nested scroll',async({page})=>{
 await register(page,`view-editor-${Date.now()}`);const c=config();
 c.resources['scenarios/retained.json']=JSON.stringify({formatVersion:1,name:'保留编辑上下文',variables:{seed:'18446744073709551615'},steps:Array.from({length:90},(_,i)=>({id:`sleep-${i}`,type:'delay',duration:'1s'}))});
 const project=await rpc(page,'projectCreate',{name:'编辑上下文',description:'',config:c});await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+3');
 await page.getByRole('button',{name:'编辑步骤 sleep-20',exact:true}).click();await page.getByRole('button',{name:'高级配置',exact:true}).click();await page.getByLabel('步骤 ID',{exact:true}).fill('');
 await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();await page.getByRole('tab',{name:'编辑上下文 / 场景资源',exact:true}).click();
 await expect(page.getByLabel('步骤 ID',{exact:true})).toHaveValue('');await expect(page.getByRole('button',{name:'还原未完成输入',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'还原未完成输入',exact:true}).click();
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'编辑上下文 / 场景资源',exact:true}).click();await expect(page.getByLabel('步骤 ID',{exact:true})).toHaveValue('sleep-20');
 const sidebar=page.locator('.scenario-step-list');const scroll=await sidebar.evaluate(el=>{el.scrollTop=180;el.dispatchEvent(new Event('scroll'));return el.scrollTop;});expect(scroll).toBeGreaterThan(0);
 const source=await sceneSource(page);await expect(source).toContainText('18446744073709551615');
 await source.click();await page.keyboard.press('ControlOrMeta+End');await page.keyboard.insertText(' ');
 await page.keyboard.press('ArrowLeft');const position=await page.locator('.code-editor-status>span').first().innerText();const scroller=page.locator('.code-editor .cm-scroller');const editorScroll=await scroller.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;});expect(editorScroll).toBeGreaterThan(0);
 await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();await page.getByRole('tab',{name:'编辑上下文 / 场景资源',exact:true}).click();await expect(page.locator('.code-editor-status>span').first()).toHaveText(position);await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeCloseTo(editorScroll,0);
 await expect(page.getByRole('tablist',{name:'场景资源原文编辑方式',exact:true}).getByRole('tab',{name:'JSON 源码',exact:true})).toHaveAttribute('aria-selected','true');
 await source.focus();await page.keyboard.press('ControlOrMeta+z');await expect(source).toHaveText(c.resources['scenarios/retained.json']);
 await page.getByRole('tablist',{name:'场景资源原文编辑方式',exact:true}).getByRole('tab',{name:'可视化编排',exact:true}).click();
 await expect(page.getByLabel('步骤 ID',{exact:true})).toHaveValue('sleep-20');await expect.poll(()=>sidebar.evaluate(el=>el.scrollTop)).toBeCloseTo(scroll,0);
});

test('public resource tabs preserve loaded historical version separately from unsubmitted version input',async({page})=>{
 await register(page,`view-library-${Date.now()}`);
 const resource=await rpc(page,'sharedResourceCreate',{name:'版本上下文',description:'',data:{kind:'server',host:'v1.example.test',tcpPort:3927,udpPort:3721}});
 await rpc(page,'sharedResourceSave',{resourceId:resource.id,expectedRevision:1,name:resource.name,description:'',data:{kind:'server',host:'v2.example.test',tcpPort:3927,udpPort:3721}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();
 await page.getByRole('button',{name:'展开编辑资源 版本上下文',exact:true}).click();
 await openResourceInspector(page);
 await page.getByLabel('查看版本',{exact:true}).fill('1');await page.getByRole('button',{name:'读取历史版本',exact:true}).click();
 await expect(page.locator('.shared-resource-facts')).toContainText('v1.example.test');
 await page.getByLabel('查看版本',{exact:true}).fill('2');
 await closeResourceInspector(page);await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();await page.getByRole('tab',{name:'公共资源',exact:true}).click();await openResourceInspector(page);
 await expect(page.getByLabel('查看版本',{exact:true})).toHaveValue('2');await expect(page.locator('.shared-resource-facts')).toContainText('v1.example.test');
 await page.getByRole('button',{name:'读取历史版本',exact:true}).click();await expect(page.locator('.shared-resource-facts')).toContainText('v2.example.test');
 await closeResourceInspector(page);await page.getByLabel('主机 / IP',{exact:true}).fill('draft.example.test');
 await page.getByRole('tab',{name:'首页仪表盘',exact:true}).click();await page.getByRole('tab',{name:'公共资源',exact:true}).click();await expect(page.getByLabel('主机 / IP',{exact:true})).toHaveValue('draft.example.test');
 await page.getByRole('button',{name:'保存为 v3',exact:true}).click();
 await expect(page.getByRole('button',{name:'保存为 v4',exact:true})).toBeVisible();await openResourceInspector(page);
 await expect(page.getByLabel('查看版本',{exact:true})).toHaveValue('3');await expect(page.locator('.shared-resource-facts')).toContainText('draft.example.test');
});

test('protocol lab codec tabs isolate fields and byte views, including multipart and escaped bytes',async({page})=>{
 await register(page,'codec-layout-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 JSON 报文');
 const workspace=page.locator('.lab-editor'),input=workspace.locator('.codec-input-pane'),result=workspace.locator('.codec-result-pane');
 const resultTabs=result.getByRole('tablist',{name:'编解码结果视图',exact:true});
 const message={header:{version:'2019',messageId:2,phoneNumber:'00000000013800000001',serialNumber:32126,encryption:0,reserved:false},body:{type:'heartbeat'},maxBodyBytesPerFrame:1023};
 await input.getByRole('textbox',{name:'结构化消息',exact:true}).fill(JSON.stringify(message,null,2));await page.getByRole('button',{name:'编码',exact:true}).click();
 const serial=result.locator('.field-row').filter({hasText:'serialNumber'}).first();await serial.click();await expect.poll(()=>result.locator('.hex-byte.highlight').allTextContents()).toEqual(['7D','01','7D','02']);
 await choose(page,'字节视图','unescaped');await expect.poll(()=>result.locator('.hex-byte.highlight').allTextContents()).toEqual(['7D','7E']);await result.locator('.hex-byte.highlight').first().click();await expect(result.locator('.field-row.active .field-path')).toHaveText(/serialNumber$/);
 await resultTabs.getByRole('tab',{name:'原始帧',exact:true}).click();
 const raw=await result.getByRole('textbox',{name:'编解码原始帧',exact:true}).innerText();
 expect(raw).toMatch(/^7E.*7E$/);
 await resultTabs.getByRole('tab',{name:'字段与字节',exact:true}).click();
 await click('新建 HEX 副本');await expect(input.getByRole('textbox',{name:'原始 Hex',exact:true})).toHaveText(raw);
 await expect(result.locator('.field-row')).toHaveCount(0);await click('解码 Hex');await expect(result.locator('.field-row').first()).toBeVisible();
 await page.getByRole('tab',{name:'未命名-1.json',exact:true}).click();
 await expect(result.locator('.field-row.active .field-path')).toHaveText(/serialNumber$/);
 await expect.poll(()=>result.locator('.hex-byte.highlight').allTextContents()).toEqual(['7D','7E']);
 const separator=workspace.getByRole('separator',{name:'报文输入区宽度',exact:true}),before=await input.boundingBox();await separator.focus();await separator.press('ArrowRight');await expect.poll(async()=>(await input.boundingBox())!.width).toBe(before!.width+10);await separator.dblclick();
 // A small frame body exercises real multipart controls and reassembled offsets.
 await input.getByRole('textbox',{name:'结构化消息',exact:true}).fill(JSON.stringify({...message,body:{type:'position',data:{alarm:0,status:3,latitude:31230400,longitude:121473700,altitude:10,speed:123,direction:90,time:{year:2026,month:11,day:1,hour:12,minute:0,second:0},extras:[]}},header:{...message.header,messageId:512},maxBodyBytesPerFrame:5},null,2));await page.getByRole('button',{name:'编码',exact:true}).click();await choose(page,'子包','1');await choose(page,'字节视图','reassembled');await expect(page.getByRole('button',{name:/帧 \/ 子包 2.*子包$/})).toBeDisabled();
 const latitude=result.locator('.field-row').filter({hasText:'latitude'}).first();await latitude.click();await expect(result.locator('.hex-byte.highlight')).toHaveCount(4);await expect(page.getByRole('button',{name:/帧 \/ 子包/})).toBeDisabled();
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  for(const width of [1440,800,640]){
   await page.setViewportSize({width,height:1000});
   await expect(result).toBeVisible();
   if(width<1000){
    await click('输入');await expect(input).toBeVisible();await expect(result).toBeHidden();
    await click('结果');await expect(result).toBeVisible();await expect(input).toBeHidden();
   }
   await expectFit(page);
   await expect.poll(()=>workspace.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  }
 }
});

test('codec templates cover the capability matrix and round-trip every supported edition',async({page})=>{
 test.setTimeout(120000);
 page.setDefaultTimeout(10000);
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await register(page,`codec-templates-${Date.now()}`);
 const capabilities=await rpc(page,'capabilities',{});
 expect(codecTemplates.map(item=>item.messageId).sort((a,b)=>a-b)).toEqual(capabilities.messages.map((item:any)=>item.messageId).sort((a:number,b:number)=>a-b));
 await page.getByRole('button',{name:'协议实验室',exact:true}).click();
 await page.getByRole('button',{name:'消息支持矩阵',exact:true}).click();const support=page.getByRole('dialog',{name:'消息支持矩阵',exact:true});await expect(support.getByRole('grid',{name:'消息支持矩阵',exact:true})).toBeVisible();await expect(support.locator('tbody tr')).toHaveCount(capabilities.messages.length);await support.getByRole('button',{name:'关闭消息支持矩阵',exact:true}).click();await expect(support).toHaveCount(0);
 await choose(page,'报文来源','examples');
 for(const version of ['2011','2013','2019'] as const){
  await choose(page,'筛选协议版本',version);
  const supported=codecTemplates.filter(entry=>entry.versions.includes(version));
  await expect(page.locator('.lab-node')).toHaveCount(supported.length);
  for(const item of supported){
   const id='0x'+item.messageId.toString(16).toUpperCase().padStart(4,'0');
   await expect(page.locator('.lab-node').filter({hasText:id})).toHaveCount(1);
   const capability=capabilities.messages.find((entry:any)=>entry.messageId===item.messageId);
   expect([...item.versions]).toEqual(capability.versions);
   const message=JSON.parse(JSON.stringify(createCodecTemplate(version,item.messageId)));
   const {inspection}=await rpc(page,'labInspect',{version,format:'json',text:JSON.stringify(message)});
   expect(message.header.phoneNumber).toBe(version==='2019'?'00000000013800000001':'013800000001');
   expect(message.body.type).toBe(capabilities.messages.find((entry:any)=>entry.messageId===item.messageId).name);
   expect(inspection.error).toBeNull();expect(inspection.body).toEqual(message.body);expect(inspection.header.version).toBe(version);expect(inspection.header.phoneNumber).toBe(message.header.phoneNumber);
   const decoded=await rpc(page,'codecDecode',{hex:inspection.frames.join(''),version});expect(decoded.error).toBeNull();expect(decoded.body).toEqual(message.body);
   const reencoded=await rpc(page,'codecEncode',{message:{header:decoded.header,body:decoded.body,maxBodyBytesPerFrame:1023}});expect(reencoded.frames).toEqual(inspection.frames);
   if(item.messageId===0x0102)expect(message.body.data.imei).toBe(version==='2019'?'123456789012345':undefined);
   if(item.messageId===0x8300)expect(message.body.data.textType).toBe(version==='2019'?1:undefined);
   const result=await rpc(page,'labInspect',{version,format:'hex',text:inspection.frames.join('\n')});
   expect(result.inspection.body).toEqual(message.body);
  }
 }
 expect(errors).toEqual([]);
});

test('protocol lab template search filters IDs and names without editing the open document',async({page})=>{
 await register(page,'codec-search-'+Date.now());
 await page.getByRole('button',{name:'协议实验室',exact:true}).click();
 await page.getByRole('button',{name:'新建 JSON 报文',exact:true}).click();
 const editor=page.getByRole('textbox',{name:'结构化消息',exact:true});
 await editor.fill('{ incomplete');
 await choose(page,'报文来源','examples');
 const search=page.getByLabel('搜索名称或消息 ID'),items=page.locator('.lab-node');
 await search.fill('鉴权');await expect(items).toHaveCount(1);await expect(items).toContainText('0x0102');
 await search.fill('不存在的消息');await expect(items).toHaveCount(0);
 await search.fill('0x0200');await expect(items).toHaveCount(1);await expect(editor).toHaveText('{ incomplete');
 await items.click();await expect(editor).toContainText('latitude');
 await page.getByRole('tab',{name:'未命名-1.json'}).click();await expect(editor).toHaveText('{ incomplete');
});

test('dual-port project defaults resolve mixed groups, missing ports and portable CLI endpoints',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await register(page,`dual-${Date.now()}`);
 const c=config();c.profile.groups=c.profile.groups.map(group=>({...group,count:1,server:{transport:group.server?.transport??'tcp'}}));
 const project=await rpc(page,'projectCreate',{name:'双端口终端配置',description:'TCP / UDP 继承',config:c});
 await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+2');
 await expect(page.getByLabel('公共 TCP 端口',{exact:true})).toHaveValue('7626');await expect(page.getByLabel('公共 UDP 端口',{exact:true})).toHaveValue('7627');
 await expect(page.getByRole('button',{name:'公共传输',exact:true})).toHaveCount(0);
 const save=page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/});
 await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();
 await expect(save).toBeDisabled();
 const editions=page.getByRole('radiogroup',{name:'分组 1 协议版本'}),transports=page.getByRole('radiogroup',{name:'分组 1 传输'});
 await expect(editions.getByRole('radio')).toHaveCount(3);await expect(transports.getByRole('radio')).toHaveCount(2);
 await choose(page,'分组 1 协议版本','2013');await expect(page.getByLabel('分组 1 起始号码',{exact:true})).toHaveValue(c.profile.groups[0].range.start);
 await editions.getByRole('radio',{name:'2013',exact:true}).focus();await page.keyboard.press('ArrowLeft');await expect(editions.getByRole('radio',{name:'2011',exact:true})).toBeChecked();
 await expect(page.locator('.project-group-row').first()).toContainText('JT/T 808 · 2011');
 await choose(page,'分组 1 传输','udp');await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('7627');
 await choose(page,'分组 1 传输','tcp');await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('7626');
 await choose(page,'分组 1 服务器来源','custom');await page.getByLabel('分组 1 端口',{exact:true}).fill('9999');
 await page.getByLabel('公共 TCP 端口',{exact:true}).fill('8626');await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('9999');
 const groupServer=page.getByRole('region',{name:'分组 1服务器配置',exact:true});
 await groupServer.getByRole('button',{name:'另存到公共资源',exact:true}).click();
 const publish=page.getByRole('dialog',{name:'另存公共资源',exact:true});await expect(publish).toBeVisible();await publish.getByRole('button',{name:'取消',exact:true}).click();
 await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('9999');
 await groupServer.getByRole('button',{name:'恢复继承',exact:true}).click();await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('8626');
 await expect(page.getByLabel('分组 1 端口',{exact:true})).toBeDisabled();await expect(groupServer.getByRole('button',{name:'恢复继承',exact:true})).toHaveCount(0);await expect(groupServer).toContainText('继承默认');
 await page.getByLabel('公共 TCP 端口',{exact:true}).fill('7626');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 await page.getByRole('button',{name:'编辑分组 2',exact:true}).click();
 await page.getByLabel('公共 UDP 端口',{exact:true}).fill('');
 await expect(page.getByRole('region',{name:'分组 2服务器配置',exact:true})).toContainText('缺少 UDP 端口');
 await save.click();await expect(page.getByRole('alert').filter({hasText:'UDP'})).toBeVisible();
 expect((await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(1);
 await page.getByLabel('公共 UDP 端口',{exact:true}).fill('7627');await save.click();
 await expect(save).toBeDisabled();
 const saved=await rpc(page,'projectGet',{projectId:project.summary.id});expect(saved.revision.config.serverDefaults).toEqual({host:'127.0.0.1',tcpPort:7626,udpPort:7627});
 const exported=await rpc(page,'profileExport',{projectId:project.summary.id});
 expect(exported.profile.groups.map((group:any)=>group.server.port)).toEqual([7626,7627,7626]);
 expect(exported.profile.groups[2].range.start).toBe('00000000015800000001');
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'dual-port-start',projects:[{projectId:project.summary.id,revision:saved.summary.revision}]});const runId=started.members[0].runId;expect(runId).toBeTruthy();
 await expect.poll(async()=>{const m=await rpc(page,'runMonitor',{runId});return m.snapshot.terminals.filter((terminal:any)=>terminal.state==='online').length;}).toBe(3);
 await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'dual-port-stop',projectIds:[project.summary.id]});
 await expect.poll(async()=>(await rpc(page,'runGet',{runId})).lifecycle).toBe('finished');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 for(const theme of ['dark','light']){await choose(page,'主题',theme);await page.getByLabel('公共主机',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({animations:'disabled',path:`artifacts/ui/terminal-defaults-${theme}.png`});}
 await page.getByRole('button',{name:'添加分组',exact:true}).click();await expect(page.getByLabel('分组 4 名称',{exact:true})).toBeFocused();await choose(page,'分组 4 传输','udp');await expect(page.getByLabel('分组 4 端口',{exact:true})).toHaveValue('7627');
 await choose(page,'分组 4 服务器来源','custom');
 await choose(page,'分组 4 场景','builtin:batch-location-normal');
 for(const theme of ['dark','light']){await choose(page,'主题',theme);await page.screenshot({animations:'disabled',path:`artifacts/ui/terminal-config-${theme}.png`});}
 await page.setViewportSize({width:900,height:900});if(await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();await expectFit(page);await expect(page.getByLabel('分组 4 端口',{exact:true})).toBeVisible();await page.screenshot({animations:'disabled',path:'artifacts/ui/terminal-config-narrow.png'});
 expect(errors).toEqual([]);
});

test('pinned server groups switch transport by fixed revision and detach defaults without changing independent targets',async({page})=>{
 await register(page,`pinned-ports-${Date.now()}`);
 const common=await rpc(page,'sharedResourceCreate',{name:'默认双端口环境',description:'',data:{kind:'server',host:'127.0.0.1',tcpPort:7626,udpPort:7627}});
 const other=await rpc(page,'sharedResourceCreate',{name:'独立双端口环境',description:'',data:{kind:'server',host:'localhost',tcpPort:8626,udpPort:8627}});
 let c=config();c=await rpc(page,'sharedResourceApply',{resourceId:common.id,revision:1,target:{type:'commonServer'},config:c});
 c=await rpc(page,'sharedResourceApply',{resourceId:other.id,revision:1,target:{type:'groupServer',index:1},config:c});
 const project=await rpc(page,'projectCreate',{name:'固定双端口版本',description:'',config:c});
 // The editor must use v1's ports even after a newer version exists.
 await rpc(page,'sharedResourceSave',{resourceId:other.id,expectedRevision:1,name:other.name,description:'v2',data:{kind:'server',host:'localhost',tcpPort:9626,udpPort:9627}});
 await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+2');
 await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();await choose(page,'分组 1 传输','udp');await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('7627');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();
 await page.getByRole('button',{name:'编辑分组 2',exact:true}).click();await choose(page,'分组 2 传输','tcp');await expect(page.getByLabel('分组 2 端口',{exact:true})).toHaveValue('8626');
 const defaults=page.getByRole('region',{name:'公共服务器配置',exact:true});await defaults.getByRole('button',{name:'解除引用',exact:true}).click();
 await page.getByLabel('公共 UDP 端口',{exact:true}).fill('7727');await expect(page.getByLabel('分组 2 端口',{exact:true})).toHaveValue('8626');
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('7727');
 const save=page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/});await save.click();await expect.poll(async()=>(await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(2);await expect(save).toBeDisabled();
 const saved=(await rpc(page,'projectGet',{projectId:project.summary.id})).revision.config;
 expect(saved.resourceBindings).toHaveLength(1);expect(saved.resourceBindings[0]).toMatchObject({resourceId:other.id,revision:1});
 expect(saved.profile.groups[0].server).toEqual({transport:'udp'});expect(saved.serverDefaults.udpPort).toBe(7727);
 const cli=await rpc(page,'profileExport',{projectId:project.summary.id});expect(cli.profile.groups[0].server.port).toBe(7727);expect(cli.profile.groups[1].server.port).toBe(8626);
 await page.getByRole('button',{name:'收起编辑',exact:true}).click();await page.getByRole('button',{name:'编辑分组 2',exact:true}).click();
 const groupServer=page.getByRole('region',{name:'分组 2服务器配置',exact:true});await groupServer.getByRole('button',{name:'恢复继承',exact:true}).click();
 await expect(page.getByLabel('分组 2 端口',{exact:true})).toHaveValue('7626');await expect(page.getByLabel('分组 2 主机',{exact:true})).toHaveValue('127.0.0.1');
 await expect(groupServer.getByRole('button',{name:'解除引用',exact:true})).toHaveCount(0);await expect(groupServer).toContainText('继承默认');
});

test('legacy pinned projects recover the unused transport from their fixed server version when editing',async({page})=>{
 await register(page,`legacy-ports-${Date.now()}`);
 const resource=await rpc(page,'sharedResourceCreate',{name:'旧项目环境',description:'',data:{kind:'server',host:'127.0.0.1',tcpPort:7626,udpPort:7627}});
 let c=config();c.profile.groups=c.profile.groups.map(group=>({...group,count:1,server:{transport:'tcp'}}));
 c=await rpc(page,'sharedResourceApply',{resourceId:resource.id,revision:1,target:{type:'commonServer'},config:c});delete c.serverDefaults;
 const project=await rpc(page,'projectCreate',{name:'旧固定版本项目',description:'',config:c});
 await rpc(page,'sharedResourceSave',{resourceId:resource.id,expectedRevision:1,name:resource.name,description:'',data:{kind:'server',host:'127.0.0.1',tcpPort:8626,udpPort:8627}});
 await page.getByRole('treeitem',{name:project.summary.name,exact:true}).click();await page.keyboard.press('Alt+2');await page.getByRole('button',{name:'编辑分组 1',exact:true}).click();
 const save=page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/});await expect(save).toBeDisabled();
 await choose(page,'分组 1 传输','udp');await expect(page.getByLabel('分组 1 端口',{exact:true})).toHaveValue('7627');await expect(page.getByLabel('公共 UDP 端口',{exact:true})).toHaveValue('7627');
 await save.click();await expect.poll(async()=>(await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(2);
 const saved=(await rpc(page,'projectGet',{projectId:project.summary.id})).revision.config;expect(saved.serverDefaults).toEqual({host:'127.0.0.1',tcpPort:7626,udpPort:7627});expect(saved.profile.groups[0].server.port).toBe(7627);expect(saved.profile.groups[1].server.port).toBe(7626);
});


test('generic codec stays offline and manual interaction shows its own reply in the monitor',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await register(page,`generic-${Date.now()}`);
 const c=config();c.profile.groups=[{...c.profile.groups[2],count:1}];
 const old={...c,reference:{enabled:true,baseUrl:'http://127.0.0.1:1',comparison:{enabled:true,required:true}}};
 const p=await rpc(page,'projectCreate',{name:'通用协议交互',description:'',config:old});
 expect(p.revision.config.reference).toBeUndefined();
 await page.getByRole('treeitem',{name:'通用协议交互',exact:true}).click();await page.keyboard.press('Alt+2');
 await expect(page.getByRole('tab',{name:'参考对照',exact:true})).toHaveCount(0);
 const calls:string[]=[];page.on('request',request=>{if(request.url().endsWith('/api/v1/rpc'))calls.push(request.postDataJSON()?.operation);});
 await page.getByRole('button',{name:'协议实验室',exact:true}).click();
 await choose(page,'报文来源','examples');await page.locator('.lab-node').filter({hasText:'0x0200'}).click();
 await expect(page.getByRole('button',{name:'编码',exact:true})).toBeVisible();
 await expect(page.getByLabel('参考对象',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'发送',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'编码',exact:true}).click();await expect(page.locator('.hex-grid')).toBeVisible();
 expect(calls).not.toContain('runMonitor');expect(calls).not.toContain('runSend');
 await page.getByRole('button',{name:'项目窗口',exact:true}).click();
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'generic-start',projects:[{projectId:p.summary.id,revision:1}]});
 try{
 const runId=started.members[0].runId;
 await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.filter((t:any)=>t.state==='online').length).toBe(1);
 await page.getByRole('button',{name:'终端监控',exact:true}).click();
 await expect(page.getByRole('tab',{name:'场景执行',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'发送报文',exact:true}).click();await expect(page.getByRole('button',{name:'发送到所选终端',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'发送到所选终端',exact:true}).click();
 const result=page.getByLabel('本次手动交互',{exact:true});
 await expect(result).toContainText('应答成功');await expect(result).toContainText('本次关联应答');
 await expect(result).toContainText('发送流水号');
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);await result.scrollIntoViewIfNeeded();await expectFit(page);
  await page.screenshot({animations:'disabled',path:`artifacts/ui/generic-manual-${theme}.png`});
  await page.setViewportSize({width:800,height:1000});await result.scrollIntoViewIfNeeded();await expectFit(page);await page.setViewportSize({width:1440,height:1000});
 }
 await page.locator('.project-tab[aria-label$=".json"]').click();
 await page.getByRole('button',{name:'终端监控',exact:true}).click();await expect(result).toContainText('应答成功');
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'generic-stop',projectIds:[p.summary.id]});}
 expect(calls.some(operation=>['compare','referenceObserve','referenceSessions'].includes(operation))).toBe(false);expect(errors).toEqual([]);
});

test('project scene workspace keeps pinned sources, copies exact text and preserves fullscreen edits',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await register(page,`scene-workspace-${Date.now()}`);
 const source=(await readFile('examples/scenarios/register-location.json','utf8')).replace('"steps": [','"variables": {"exact":18446744073709551615},\n  "steps": [');
 const shared=await rpc(page,'sharedResourceCreate',{name:'公共注册与位置上报',description:'',data:{kind:'scenario',content:source}});
 const pinned='scenarios/shared-location.json';
 const c=await rpc(page,'sharedResourceApply',{resourceId:shared.id,revision:1,target:{type:'scenario',path:pinned},config:config()});
 c.profile.scenario=pinned;c.resources['scenarios/unused.json']='{"formatVersion":1,"name":"备用场景","steps":[]}';
 const project=await rpc(page,'projectCreate',{name:'项目场景工作区',description:'',config:c});
 await page.getByRole('treeitem',{name:'项目场景工作区',exact:true}).click();await page.keyboard.press('Alt+3');
 await expect(page.getByText('固定引用 · 只读',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'编辑步骤 connect',exact:true})).toBeInViewport();
 await expect(page.getByRole('textbox',{name:'场景资源路径',exact:true})).toHaveCount(0);
 const readOnlyNotice=page.getByRole('status',{name:'公共场景只读提示',exact:true});await expect(readOnlyNotice).toBeInViewport();await expect(readOnlyNotice).toContainText('只读场景');await expect(readOnlyNotice).toContainText('无法直接修改');
 await page.screenshot({path:'artifacts/ui/project-scene-pinned-dark.png',animations:'disabled'});
 await page.getByRole('button',{name:'复制到项目编辑',exact:true}).click();
 await expect(readOnlyNotice).toHaveCount(0);
 await expect(page.getByText('固定引用 · 只读',{exact:true})).toHaveCount(0);
 await expectProjectScenePath(page,'scenarios/shared-location-copy.json');
 await sceneSource(page);await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{(window as any).__sceneCopy=text;}}});});await page.getByRole('button',{name:'场景资源原文：复制',exact:true}).click();expect(await page.evaluate(()=>(window as any).__sceneCopy)).toBe(source);
 await page.getByRole('tab',{name:'可视化编排',exact:true}).click();
 await page.getByRole('button',{name:'编辑步骤 heartbeats',exact:true}).click();
 await page.getByLabel('执行周期',{exact:true}).fill('17s');
 await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const modal=page.getByRole('dialog',{name:/^满屏编辑 ·/});await expect(modal).toBeVisible();
 await expect(page.getByLabel('执行周期',{exact:true})).toHaveValue('17s');
 await page.getByRole('button',{name:'撤销场景编辑',exact:true}).click();await expect(page.getByLabel('执行周期',{exact:true})).toHaveValue('30s');
 await page.getByRole('button',{name:'重做场景编辑',exact:true}).click();await expect(page.getByLabel('执行周期',{exact:true})).toHaveValue('17s');
 await page.evaluate(()=>{document.documentElement.dataset.windowChrome='macos-overlay';document.documentElement.dataset.windowFullscreen='false';});
 await expect.poll(async()=>modal.locator('.scenario-editor .project-tool-heading').evaluate(element=>parseFloat(getComputedStyle(element).paddingInlineStart))).toBe(96);
 await page.screenshot({path:'artifacts/ui/project-scene-fullscreen-dark.png',animations:'disabled'});
 await page.keyboard.press('ControlOrMeta+s');await expect.poll(async()=>(await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(2);
 await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();await expect(modal).toHaveCount(0);
 await expect(page.getByLabel('执行周期',{exact:true})).toHaveValue('17s');
 const saved=(await rpc(page,'projectGet',{projectId:project.summary.id})).revision.config;
 expect(saved.resources[pinned]).toBe(source);expect(saved.profile.scenario).toBe(pinned);expect(saved.resourceBindings).toEqual(c.resourceBindings);
 expect(saved.resources['scenarios/shared-location-copy.json']).toContain('18446744073709551615');
 expect(saved.resources['scenarios/shared-location-copy.json']).toContain('"17s"');
 for(const theme of ['dark','light']){
  await choose(page,'主题',theme);
  await page.getByRole('button',{name:'编辑步骤 register',exact:true}).click();
  for(const width of [1440,800]){
   await page.setViewportSize({width,height:1000});
   if(width===800&&await page.getByRole('button',{name:'项目窗口',exact:true}).getAttribute('aria-pressed')==='true')await page.getByRole('button',{name:'项目窗口',exact:true}).click();
   await expectFit(page);await expect(page.locator('.project-scene-footer')).toBeInViewport();
   await page.screenshot({path:`artifacts/ui/project-scene-${theme}-${width}.png`,animations:'disabled'});
  }
 }
 await page.getByRole('button',{name:'展开项目场景列表',exact:true}).click();
 const list=page.getByRole('dialog',{name:'项目场景列表',exact:true});await expect(list).toBeVisible();
 await list.getByLabel('搜索项目场景',{exact:true}).fill('备用');await list.getByRole('button',{name:'打开项目场景 备用场景 · scenarios/unused.json',exact:true}).click();await expect(list).toHaveCount(0);
 await expectProjectScenePath(page,'scenarios/unused.json');
 await page.screenshot({path:'artifacts/ui/project-scene-settings-light.png',animations:'disabled'});
 await page.getByRole('button',{name:'更多项目场景操作',exact:true}).click();await page.getByRole('menuitem',{name:'移除资源',exact:true}).click();
 const confirmation=page.getByRole('dialog',{name:'移除项目场景',exact:true});await confirmation.getByRole('button',{name:'移除资源',exact:true}).click();await expect(confirmation).toHaveCount(0);
 await page.keyboard.press('ControlOrMeta+s');await expect.poll(async()=>(await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(3);
 expect((await rpc(page,'projectGet',{projectId:project.summary.id})).revision.config.resources['scenarios/unused.json']).toBeUndefined();
 expect(errors).toEqual([]);
});

test('protocol lab opens without a project, preserves originals and isolates account libraries',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click({timeout:5000});
 await register(page,'lab-'+Date.now());
 await click('协议实验室');
 await expect(page.getByRole('tab',{name:'首页仪表盘'})).toHaveAttribute('aria-selected','true');
 await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await expect(editor).toBeVisible();
 const sample='7E80010005000000000001002A0029020000847E';
 await editor.fill(sample);
 await choose(page,'编辑器协议版本','2013');
 await click('解码 Hex');
 await expect(page.locator('.field-row').first()).toBeVisible();
 await page.locator('.field-row').filter({hasText:'messageId'}).first().click();
 await expect.poll(()=>page.locator('.hex-byte.highlight').allTextContents()).toEqual(['80','01']);
 await page.screenshot({path:'artifacts/ui/lab-first-hex.png',animations:'disabled',
  style:'.workspace-context-notice{display:none!important}',clip:{x:0,y:42,width:1440,height:925}});
 await click('保存');
 await page.getByRole('dialog').getByRole('textbox').fill('平台应答');
 await click('确认');
 await expect(page.locator('.lab-row')).toContainText('0x8001');
 await page.screenshot({path:'artifacts/ui/lab-dark.png',animations:'disabled'});
 await page.getByRole('tab',{name:'消息 JSON',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'编解码消息',exact:true})).toHaveAttribute('aria-readonly','true');
 await click('新建 JSON 副本');
 await expect(page.getByRole('textbox',{name:'结构化消息',exact:true})).toContainText('replySerialNumber');
 await click('编码');
 await expect(page.locator('.field-row').first()).toBeVisible();
 await click('新建 HEX 副本');await expect(editor).toHaveText(sample);
 await page.locator('.project-tab.selected .project-tab-close').click();await click('放弃修改');
 await click('项目窗口');
 await page.getByRole('tab',{name:'平台应答'}).click();
 await expect(editor).toHaveText(sample);
 await click('关闭标签：平台应答');
 await click('协议实验室');
 await page.locator('.lab-node').first().click();
 await expect(editor).toHaveText(sample);
 await editor.fill('7E 7D 03 7E');await click('解码 Hex');
 await expect(page.locator('.lab-editor')).toContainText('转义无效');
 await click('关闭标签：平台应答');await page.getByRole('dialog').getByText('取消',{exact:true}).click();await expect(editor).toHaveText('7E 7D 03 7E');
 await click('保存');await expect(page.locator('.lab-status')).toHaveText('已保存');
 await choose(page,'主题','light');await page.setViewportSize({width:800,height:780});await expectFit(page);
 await page.screenshot({path:'artifacts/ui/lab-light.png',animations:'disabled'});
 await accountAction(page,'退出登录');await click('放弃修改');
 await register(page,'lab-other-'+Date.now());await click('协议实验室');
 await expect(page.locator('.lab-row')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('protocol lab folders, templates, ordering, favorites and concurrent edits preserve the local source',async({page})=>{
 page.setDefaultTimeout(6000);
 await register(page,'folders-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const dialog=page.getByRole('dialog');
 const confirm=async(name:string)=>{await dialog.getByRole('textbox').fill(name);await click('确认');await expect(dialog).toHaveCount(0);};
 const action=async(name:string,command:string)=>{await click('管理 '+name);await page.getByRole('menuitem',{name:command,exact:true}).click();};
 const nodes=page.locator('.lab-node');
 await click('协议实验室');
 const bar=page.getByRole('separator',{name:'实验室侧栏宽度'});
 const width=Number(await bar.getAttribute('aria-valuenow'));
 await bar.press('ArrowRight');await expect(bar).toHaveAttribute('aria-valuenow',String(width+10));
 await click('新建文件夹');await confirm('样本');
 await click('样本');await expect(page.locator('.lab-row')).toHaveCount(0);
 await click('新建 JSON 报文');
 const editor=page.getByRole('textbox',{name:'结构化消息',exact:true});
 await expect(editor).toBeFocused();
 await editor.fill('{"n":18446744073709551615');await page.keyboard.press('ControlOrMeta+s');await confirm('未完成');
 await expect(nodes).toHaveCount(1);
 await action('未完成','复制到当前目录');await confirm('副本');
 await expect(nodes).toHaveCount(2);await nodes.last().press('Alt+ArrowUp');await expect(nodes.first()).toHaveText(/副本/);
 await action('未完成','重命名');await confirm('大整数');
 await action('大整数','收藏');await expect(page.locator('.lab-node .lucide-star')).toHaveCount(1);
 await choose(page,'报文来源','favorites');await expect(nodes).toHaveCount(1);await nodes.first().click();
 await choose(page,'报文来源','recent');await nodes.first().click();
 await expect(page.getByRole('tab',{name:'大整数'})).toHaveCount(1);
 const record=(await rpc(page,'labLibrary',{action:'list',scope:'recent',offset:0,limit:50})).entries[0];
 expect(record).not.toHaveProperty('text');expect(record.parent).toBeTruthy();
 await rpc(page,'labLibrary',{action:'save',id:record.id,revision:record.revision,source:{format:'json',version:'2019',text:'{}'}});
 await editor.fill('{ local');await click('保存');await expect(page.locator('.lab-editor')).toContainText('条目已更新');
 await rpc(page,'labLibrary',{action:'delete',id:record.id,revision:record.revision+1});
 await editor.fill('{ newer');await click('保存');await expect(page.locator('.lab-editor')).toContainText('已删除');
 await expect(editor).toHaveText('{ newer');await click('另存为');await confirm('安全副本');
 await choose(page,'报文来源','children');await page.getByLabel('搜索名称或消息 ID').fill('安全副本');
 await expect(nodes).toHaveCount(1);await expect(nodes).toHaveText(/安全副本/);
 await choose(page,'报文来源','examples');
 const sample=nodes.filter({hasText:'0x0200'});await sample.click();
 await expect(editor).toContainText('latitude');await editor.fill('{ edited');await sample.click();
 await expect(editor).toContainText('latitude');
 const tabs=page.locator('.project-tab[aria-label$=".json"]');
 await expect(tabs).toHaveCount(2);await tabs.first().click();await expect(editor).toHaveText('{ edited');
 await click('公共资源');await click('首页仪表盘');await tabs.first().click();await expect(editor).toHaveText('{ edited');
 await accountAction(page,'退出登录');await dialog.getByText('取消',{exact:true}).click();await expect(editor).toHaveText('{ edited');
 await page.setViewportSize({width:800,height:800});await click('使用指南');await expect(page.locator('.lab-library')).toHaveCount(0);
 await click('协议实验室');await expect(page.locator('#dock-right')).toHaveCount(0);await click('新建 HEX 报文');
 await expect(page.locator('.lab-library')).toHaveCount(0);await expectFit(page);
});

test('protocol lab coexists with two live projects, releases closed tabs and suspends monitor polling',async({page})=>{
 page.setDefaultTimeout(6500);
 await register(page,'running-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const other=config([1,1,1]);
 other.profile.groups.forEach((g,i)=>{const number=['023800000001','023900000001','00000000025800000001'][i];g.range={start:number,end:number};});
 const projects=[];
 for(const [i,c] of [config([1,1,1]),other].entries()){
  const created=await rpc(page,'projectCreate',{name:'并行'+i,description:'',config:c});
  projects.push({projectId:created.summary.id,revision:1});
 }
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'lab-start',projects});
 try{
  await expect.poll(async()=>(await rpc(page,'dashboard',{})).live.online).toBe(6);
  await page.getByRole('treeitem',{name:'并行0'}).click();await page.keyboard.press('Alt+4');
  await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(3);
  await click('协议实验室');await click('协议实验室');await expect(page.locator('.lab-library')).toHaveCount(0);
  await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(3);
  await page.getByRole('link',{name:'查看终端 013800000001',exact:true}).click();
  await packetDetails(page);
  await page.getByRole('tablist',{name:'报文详情内容'}).getByRole('tab',{name:'原始 Hex'}).click();
  const wire=page.getByRole('textbox',{name:'报文原始 Hex',exact:true});
  const original=await wire.innerText();
  const requests:any[]=[];
  page.on('request',r=>{if(r.url().endsWith('/api/v1/rpc'))requests.push(r.postDataJSON());});
  await click('在实验室中分析');
  const editor=page.getByLabel('原始 Hex',{exact:true});
  await expect(editor).toHaveText(original);await expect(page.locator('.field-row').first()).toBeVisible();
  await expect(page.locator('.project-tab.selected')).toHaveAttribute('aria-label',/^0x[0-9A-F]{4}-013800000001-\d{9}\.hex$/);
  expect(requests.filter(r=>r.operation==='labInspect').map(r=>r.input)).toEqual([{text:original,version:'2011',format:'hex'}]);
  expect(requests.filter(r=>['runSend','runInteract','projectSave','labLibrary'].includes(r.operation))).toHaveLength(0);
  await editor.fill('7e 00');await page.keyboard.press('Alt+4');await expect(editor).toHaveText('7e 00');
  await page.locator('.project-tab.selected .project-tab-close').click();await click('放弃修改');
  await expect(wire).toHaveText(original);
  await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(3);
  await click('协议实验室');
  const calls:string[]=[];
  page.on('request',r=>{if(r.url().endsWith('/api/v1/rpc'))calls.push(r.postDataJSON().operation);});
  for(let pass=0;pass<2;pass++){
   for(let i=0;i<16;i++)await click('新建 HEX 报文');
   await expect(page.locator('.project-tab[aria-label$=".hex"]')).toHaveCount(16);
   await expect(page.locator('.lab-editor')).toHaveCount(1);
   calls.length=0;
   await click('新建 HEX 报文');await expect(page.getByRole('dialog')).toContainText('16');
   await page.getByRole('dialog').getByText('关闭',{exact:true}).click();
   for(let i=0;i<15;i++)await page.locator('.project-tab.selected .project-tab-close').click();
   expect(calls.filter(op=>/^(runMonitor|runTerminals|runPackets|runInteract|projectsStart|projectsStop|.*[Ss]end.*)$/.test(op))).toEqual([]);
   // Closing the last document returns to the monitor and resumes its polling.
   await page.locator('.project-tab.selected .project-tab-close').click();
   await expect(page.locator('.lab-editor')).toHaveCount(0);
   await expect(wire).toHaveText(original);
   await expect.poll(()=>calls.includes('runMonitor')&&calls.includes('runTerminals')).toBe(true);
  }
  await page.getByRole('tab',{name:'并行0 / 终端监控'}).click();
  await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(3);
  for(const {runId} of started.members){
   const {snapshot}=await rpc(page,'runMonitor',{runId});
   expect(snapshot.terminals.filter((t:any)=>t.state==='online')).toHaveLength(3);
   expect(snapshot.metrics.total.traffic.sentMessages).toBeGreaterThan(0);
   expect(snapshot.metrics.total.traffic.receivedMessages).toBeGreaterThan(0);
  }
 }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'lab-stop',projectIds:projects.map(p=>p.projectId)});}
});

test('protocol lab restores scroll, selection and undo, ignores late searches, inspections and revoked sessions',async({page})=>{
 page.setDefaultTimeout(6000);
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 const tab=(name:string)=>page.getByRole('tab',{name,exact:true}).click();
 const username='late-'+Date.now();
 await register(page,username);
 const source={format:'hex',version:'2013',text:'7E80010005000000000001002A0029020000847E'};
 for(const name of ['原始','备用'])await rpc(page,'labLibrary',{action:'create',name,source});
 await click('协议实验室');
 const nodes=page.locator('.lab-node');
 await expect(nodes).toHaveCount(2);
 await page.locator('.lab-row').last().dragTo(page.locator('.lab-row').first());
 await expect(nodes.first()).toHaveText(/备用/);
 const gates=new Map<string,()=>void>();
 let checks=0;
 await page.route('**/api/v1/rpc',async route=>{
  const {operation,input}=route.request().postDataJSON();
  const gate=operation==='labInspect'?'inspect'+(++checks):input.query==='原始'?'search':'';
  if(!['inspect1','inspect3','inspect4','search'].includes(gate))return route.continue();
  const result=await route.fetch();
  await new Promise<void>(resolve=>gates.set(gate,resolve));
  await route.fulfill({response:result});
 });
 try{
  const search=page.getByLabel('搜索名称或消息 ID');
  await search.fill('原始');await expect.poll(()=>gates.has('search')).toBe(true);
  await search.fill('备用');await expect(nodes).toHaveCount(1);gates.get('search')!();
  await expect(nodes.first()).toHaveText(/备用/);await nodes.first().click();
  const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
  await click('解码 Hex');await expect.poll(()=>gates.has('inspect1')).toBe(true);
  await choose(page,'编辑器协议版本','2019');await click('解码 Hex');await click('解码 Hex');
  gates.get('inspect1')!();await expect(page.locator('.lab-editor')).toContainText('协议版本不匹配');
  expect(checks).toBe(2);await expect(page.locator('.field-row')).toHaveCount(0);
  await choose(page,'编辑器协议版本','2013');await click('解码 Hex');await expect.poll(()=>gates.has('inspect3')).toBe(true);
  await click('关闭标签：备用');await click('新建 HEX 报文');gates.get('inspect3')!();
  await expect(editor).toBeEmpty();await expect(page.getByRole('tab',{name:'备用'})).toHaveCount(0);
  await editor.fill('00'.repeat(10000));await editor.press('ControlOrMeta+End');
  await page.keyboard.insertText('AB');await editor.press('Shift+ArrowLeft');
  await expect.poll(()=>page.evaluate(()=>getSelection()?.toString())).toBe('B');
  const scroll=page.locator('.lab-editor .cm-scroller');
  await expect.poll(()=>scroll.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);
  const label=await page.locator('.project-tab.selected').getAttribute('aria-label');
  await tab('首页仪表盘');await tab(label!);await editor.focus();
  await expect.poll(()=>scroll.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);
  await expect.poll(()=>page.evaluate(()=>getSelection()?.toString())).toBe('B');
  await editor.press('ControlOrMeta+z');await expect(editor).not.toContainText('AB');
  await expect(editor).toContainText('00000000');
  await editor.fill(source.text);await choose(page,'编辑器协议版本','2013');
  await click('解码 Hex');await expect.poll(()=>gates.has('inspect4')).toBe(true);
  await page.context().clearCookies();await click('保存');await click('确认');
  await expect(page.getByRole('button',{name:'登录工作台'})).toBeVisible();
  gates.get('inspect4')!();
  await page.getByLabel('用户名',{exact:true}).fill(username);await page.getByLabel('密码',{exact:true}).fill('test-password');await click('登录工作台');
  await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
  await expect(page.locator('.lab-editor')).toHaveCount(0);await expect(page.getByRole('tab',{name:label!})).toHaveCount(0);
 }finally{for(const release of gates.values())release();}
});

test('protocol lab navigates a nine-part field tree without offering a lossy copy',async({page})=>{
 page.setDefaultTimeout(6000);
 const fixtures=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures;
 const raw=fixtures.find((f:{name:string})=>f.name==='fragmented-2019-blind-batch-encode').expected.hex;
 await register(page,'batch-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(raw);await click('解码 Hex');
 await expect(page.locator('.lab-editor')).toContainText('无法无损生成副本');
 await expect(page.getByRole('button',{name:'新建 JSON 副本'})).toHaveCount(0);
 const fields=page.locator('.field-row');
 const search=page.getByRole('textbox',{name:'搜索字段、路径或值'});
 await search.fill('纬度');
 await expect(fields.filter({hasText:'latitude'})).toHaveCount(2);
 await fields.filter({hasText:'latitude'}).last().click();
 await expect(page.locator('.hex-caption')).toContainText('body.records[1].latitude');
 await expect(page.getByRole('button',{name:/帧 \/ 子包 1.*子包$/})).toHaveCount(0);
 await choose(page,'字节视图','reassembled');
 await expect(page.locator('.hex-byte.highlight')).toHaveCount(4);
 await click('清空字段搜索');
 await expect(fields.filter({hasText:'latitude'}).last()).toHaveClass(/active/);
 await expect(page.locator('.hex-byte.highlight').first()).toBeVisible();
 await expect(editor).toHaveText(raw);
});

test('protocol lab HEX grid links ASCII, ranges, escape pairs and byte-aligned search',async({page,context})=>{
 await register(page,'hex-grid-'+Date.now());
 await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const fixtures=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures;
 const raw=fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(raw);await click('解码 Hex');
 const grid=page.getByRole('grid',{name:'字节映射'});
 const selected=grid.locator('.hex-byte.highlight');
 const cell=(i:number)=>grid.locator('.hex-byte[data-byte="'+i+'"]');
 await expect(grid).toHaveAttribute('aria-colcount','16');
 await expect(grid.locator('.hex-byte[data-region=boundary]')).toHaveCount(2);
 await expect(grid.locator('.hex-byte[data-region=checksum]')).toHaveCount(1);
 await expect(grid.locator('.hex-byte[data-region=escape]')).toHaveCount(8);
 const char=grid.locator('.hex-char[data-byte="19"]');
 await char.hover();await expect(cell(19)).toHaveAttribute('data-current','true');
 await expect(page.locator('.hex-readout')).toContainText('7D 02 → 7E');
 await char.click();await expect(selected).toHaveText(['7D','01','7D','02']);
 await expect(page.locator('.field-row.active .field-path')).toHaveText(/serialNumber$/);
 await expect(page.locator('.hex-bits')).toHaveText('00000010');
 await page.locator('.codec-result-pane').screenshot({path:'artifacts/ui/hex-inspector-dark.png',animations:'disabled'});
 await grid.press('Shift+ArrowRight');await expect(selected).toHaveText(['02','00']);
 await click('复制选中的 HEX');await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe('02 00');
 const from=(await cell(14).boundingBox())!,to=(await cell(17).boundingBox())!;
 await page.mouse.move(from.x+6,from.y+6);await page.mouse.down();
 await page.mouse.move(to.x+6,to.y+6,{steps:8});await page.mouse.up();
 await expect(selected).toHaveText(['00','01','7D','01']);
 await expect(grid.locator('.hex-char.highlight')).toHaveCount(4);
 await grid.press('ControlOrMeta+f');
 const query=page.getByRole('textbox',{name:'查找 HEX 字节'});
 await query.fill('7D 0');await expect(page.locator('.hex-search')).toContainText('请输入完整的 HEX 字节');
 await query.fill('7d 02');await query.press('Enter');
 await expect(selected).toHaveText(['7D','02']);await expect(page.locator('.hex-search')).toContainText('1 / 2');
 await click('下一处');await expect(page.locator('.hex-search')).toContainText('2 / 2');
 await click('下一处');await expect(page.locator('.hex-search')).toContainText('1 / 2');
 await query.press('Escape');await expect(query).toHaveCount(0);
 await choose(page,'每行字节数','8');await expect(grid).toHaveAttribute('aria-colcount','8');
 await choose(page,'主题','light');
 await page.locator('.codec-result-pane').screenshot({path:'artifacts/ui/hex-inspector-light.png',animations:'disabled'});
 await click('ASCII');await expect(grid.locator('.hex-char')).toHaveCount(0);
 await choose(page,'每行字节数','32');await grid.press('ControlOrMeta+End');
 await expect(selected).toHaveText(['7E']);await expect(selected).toBeInViewport();
 await page.setViewportSize({width:640,height:720});await expectFit(page);
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await expect(grid).toHaveAttribute('aria-colcount','32');
 await choose(page,'每行字节数','auto');await click('ASCII');
 await page.locator('.codec-result-pane').screenshot({path:'artifacts/ui/hex-inspector-narrow.png',animations:'disabled'});
 await click('输入');await expect(editor).toHaveText(raw);
 await click('解码 Hex');await expect(grid).toBeVisible();await expect(selected).toHaveCount(0);
});

test('protocol lab HEX source grid preserves raw text, shared undo and a bounded viewport',async({page})=>{
 await register(page,'hex-source-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill('7e f');await click('网格');
 await expect(page.getByText(/请先补齐 HEX 字节/)).toBeVisible();
 await expect(editor).toHaveText('7e f');await expect(page.locator('.hex-source')).toHaveCount(0);
 const original='7e  0a 4 1 7E';
 await editor.fill(original);await click('网格');
 const source=page.locator('.hex-source'),grid=source.getByRole('grid');
 const input=source.getByRole('textbox',{name:'输入 HEX 字节'});
 await grid.locator('.hex-char[data-byte="2"]').click();
 await input.fill('F');await expect(source.getByRole('button',{name:'应用字节修改'})).toBeDisabled();
 await input.fill('42');await input.press('Enter');
 await expect(grid.locator('.hex-char.highlight')).toHaveText('B');
 await page.locator('.codec-input-pane').screenshot({path:'artifacts/ui/hex-source.png',animations:'disabled'});
 await click('文本');await expect(editor).toHaveText('7e  0a 4 2 7E',{useInnerText:true});
 await editor.press('ControlOrMeta+z');await expect(editor).toHaveText(original);
 await click('网格');await grid.locator('.hex-byte').first().click();
 await choose(page,'字节编辑方式','insert');
 await input.fill('00 01');await click('应用字节修改');
 await expect(grid.locator('.hex-byte')).toHaveText(['00','01','7E','0A','41','7E']);
 await click('删除选中字节');await expect(grid.locator('.hex-byte')).toHaveCount(4);
 await click('撤销修改');await expect(grid.locator('.hex-byte')).toHaveCount(6);
 await click('文本');await editor.fill('AB'.repeat(8192)+'FE');await click('网格');
 await grid.press('ControlOrMeta+End');await expect(grid.locator('.hex-byte.highlight')).toHaveText('FE');
 await expect(grid.locator('.hex-byte.highlight')).toBeInViewport();
 expect(await grid.locator('.hex-byte').count()).toBeLessThan(512);
 await grid.press('ControlOrMeta+Home');await expect(grid.locator('.hex-byte.highlight')).toHaveAttribute('data-byte','0');
});

test('protocol lab field tree selects groups, expands a HEX hit, copies paths and retains branches',async({page,context})=>{
 await register(page,'field-tree-'+Date.now());
 await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 await page.getByRole('textbox',{name:'原始 Hex',exact:true}).fill(raw);await click('解码 Hex');
 const fields=page.getByRole('tree',{name:'字段映射'}),rows=fields.getByRole('treeitem');
 const selected=page.locator('.hex-byte.highlight');
 await rows.filter({hasText:'消息头'}).click();
 await expect(selected).toHaveCount(19);
 await rows.filter({hasText:'消息体属性'}).click();
 await expect(selected).toHaveText(['40','3A']);
 await expect(rows.filter({hasText:'消息体长度'})).toContainText('58 B');
 await page.locator('.codec-result-pane').screenshot({path:'artifacts/ui/tree-attributes.png',animations:'disabled'});
 await click('折叠全部字段');await expect(rows).toHaveCount(3);
 await page.locator('.hex-byte[data-byte="29"]').click();
 await expect(fields.locator('.active')).toContainText('纬度');
 await expect(fields.locator('.active')).toContainText('-1.000000°');
 await expect(selected).toHaveText(['00','0F','42','40']);
 await click('复制字段路径');
 await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe('body.latitude');
 await choose(page,'主题','light');
 await page.locator('.codec-result-pane').screenshot({path:'artifacts/ui/tree-position.png',animations:'disabled'});
 const search=page.getByRole('textbox',{name:'搜索字段、路径或值'});
 await search.fill('body.extras[2].value');
 await expect(rows.filter({hasText:'value'})).toHaveCount(1);
 await search.press('Enter');await expect(page.locator('.hex-caption')).toContainText('body.extras[2].value');
 await search.fill('nothing here');await expect(fields).toContainText('没有匹配的字段');
 await page.locator('.hex-byte[data-byte="17"]').click();await expect(search).toHaveValue('');
 await expect(fields.locator('.active')).toContainText('消息流水号');
 await fields.press('Home');await fields.press('ArrowLeft');
 await expect(rows.first()).toHaveAttribute('aria-expanded','false');
 await page.getByRole('tab',{name:'消息 JSON',exact:true}).click();
 await page.getByRole('tab',{name:'字段与字节',exact:true}).click();
 await expect(rows.first()).toHaveAttribute('aria-expanded','false');
});

test('protocol lab virtual field tree locates the last of 100 positions without mounting every record',async({page})=>{
 await register(page,'many-fields-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 JSON 报文');
 const sample=createCodecTemplate('2019',0x0704);
 const position=createCodecTemplate('2019',0x0200).body;
 if(position.type!=='position'||sample.body.type!=='batchLocation')throw new Error('Missing position fixture');
 const records=Array.from({length:100},()=>position.data);
 await page.getByRole('textbox',{name:'结构化消息',exact:true}).fill(JSON.stringify({...sample,body:{...sample.body,data:{kind:'normal',records}}}));
 await click('编码');
 await choose(page,'字节视图','reassembled');
 await click('折叠全部字段');await click('展开全部字段');
 const tree=page.getByRole('tree',{name:'字段映射'});
 await tree.press('End');await tree.press('Enter');
 await expect(page.locator('.hex-caption')).toContainText('body.records[99].time');
 await expect(page.locator('.hex-byte.highlight')).toHaveCount(6);
 await expect(page.locator('.hex-byte.highlight').last()).toBeInViewport();
 expect(await tree.getByRole('treeitem').count()).toBeLessThan(60);
 await tree.press('Home');await expect(tree.getByRole('treeitem').first()).toHaveAttribute('data-field','body');
});

test('protocol lab bit inspector links attribute groups and position flags to the grid',async({page})=>{
 await register(page,'bits-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(raw);await click('解码 Hex');
 const pane=page.locator('.codec-result-pane'),bits=pane.locator('.bit-inspector');
 const cell=(bit:number)=>bits.locator('[data-bit="'+bit+'"]');
 const highlighted=pane.locator('.hex-byte.highlight'),active=pane.locator('.field-row.active');
 await pane.locator('.field-row[data-field="frames[0].header.properties"]').click();
 await expect(bits).toContainText('0x403A');
 await expect(bits.locator('.bit-detail')).toContainText('本包实际 58 B');
 await expect(bits.locator('.bit-detail')).toContainText('0x03FF');
 await pane.screenshot({path:'artifacts/ui/bits-attributes.png',animations:'disabled'});
 await cell(14).click();await expect(active).toContainText('版本标识');
 await expect(highlighted).toHaveText(['40']);
 await expect(editor.locator('.cm-linked-focus')).toHaveText('40');
 await cell(14).press('ArrowRight');await expect(cell(13)).toBeFocused();
 await cell(13).press('Enter');await expect(active).toContainText('消息体属性');
 await expect(cell(13)).toHaveAttribute('aria-pressed','true');
 await cell(0).click();await expect(active).toContainText('消息体长度');
 await expect(highlighted).toHaveText(['40','3A']);
 await pane.locator('.hex-byte[data-byte="23"]').click();
 await expect(bits).toContainText('紧急报警');
 await click('仅已置位');await expect(bits.locator('.bit-labels button')).toHaveCount(1);
 await cell(0).click();await expect(highlighted).toHaveText(['01']);
 await pane.locator('.hex-byte[data-byte="27"]').click();
 await expect(bits.locator('.bit-labels button')).toHaveCount(2);
 await expect(bits).toContainText('南纬');await expect(bits).toContainText('西经');
 await cell(3).click();await expect(highlighted).toHaveText(['0C']);
 await expect(bits.locator('.bit-detail')).toContainText('0x00000008');
 await choose(page,'字节视图','reassembled');await expect(highlighted).toHaveAttribute('data-byte','7');
 await pane.screenshot({path:'artifacts/ui/bits-status.png',animations:'disabled'});
 await click('已知字段');await expect(cell(31)).toBeDisabled();
 await click('全部');await cell(31).hover();await expect(bits).toContainText('0x80000000');
 await choose(page,'主题','light');await page.setViewportSize({width:640,height:800});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await expectFit(page);await pane.screenshot({path:'artifacts/ui/bits-narrow.png',animations:'disabled'});
 await click('收起位域分析');await expect(cell(31)).toHaveCount(0);
 await click('展开位域分析');await expect(cell(31)).toBeVisible();
 await page.setViewportSize({width:1440,height:900});await expect(editor).toHaveText(raw);
});

test('protocol lab bit inspector follows an escaped byte across a packet boundary',async({page})=>{
 page.setDefaultTimeout(5000);
 await register(page,'bits-parts-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 JSON 报文');
 const message={header:{version:'2019',messageId:512,phoneNumber:'00000000013800000001',serialNumber:1,encryption:0,reserved:false},
  body:{type:'position',data:{alarm:0,status:0x8000037e,latitude:1,longitude:2,altitude:10,speed:123,direction:90,
   time:{year:2026,month:11,day:1,hour:12,minute:0,second:0},extras:[]}},maxBodyBytesPerFrame:5};
 await page.getByRole('textbox',{name:'结构化消息',exact:true}).fill(JSON.stringify(message,null,2));await click('编码');
 const bits=page.locator('.bit-inspector'),highlighted=page.locator('.hex-byte.highlight');
 await page.locator('.field-row[data-field="frames[0].header.properties"]').click();
 await expect(bits).toContainText('本包实际 5 B');
 await bits.locator('[data-bit="13"]').click();await expect(bits).toContainText('分包传输');
 const search=page.getByRole('textbox',{name:'搜索字段、路径或值'});
 await search.fill('body.alarm');await search.press('Enter');await click('仅已置位');
 await expect(bits).toContainText('没有已置位的标志');
 await search.fill('body.status');await search.press('Enter');
 await bits.locator('[data-bit="1"]').click();await expect(highlighted).toHaveText(['7D','02']);
 await choose(page,'字节视图','unescaped');await expect(highlighted).toHaveText(['7E']);
 await bits.locator('[data-bit="8"]').click();await expect(highlighted).toHaveText(['03']);
 await expect(bits.locator('.bit-detail')).toContainText('满载');
 await bits.locator('[data-bit="31"]').click();await expect(highlighted).toHaveText(['80']);
 await choose(page,'字节视图','reassembled');await expect(highlighted).toHaveAttribute('data-byte','4');
 await bits.locator('[data-bit="1"]').click();await choose(page,'字节视图','wire');
 await expect(highlighted).toHaveText(['7D','02']);
});

test('protocol lab bit inspector uses explicit legacy context and the selected batch record',async({page})=>{
 await register(page,'bits-edition-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const fixtures=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures;
 const raw=(name:string)=>fixtures.find((f:{name:string})=>f.name===name).expected.hex;
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const search=page.getByRole('textbox',{name:'搜索字段、路径或值'});
 const select=async(path:string)=>{await search.fill(path);await search.press('Enter');};
 await editor.fill(raw('matrix-2013-0201-encode'));
 for(const version of ['2013','2011']){
  await choose(page,'编辑器协议版本',version);await click('解码 Hex');
  await select('body.position.alarm');
  await expect(page.locator('.bit-inspector header')).toContainText(version);
  await expect(page.locator('[data-bit="31"]')).toHaveAccessibleName(version==='2013'?/非法开门/:/未解释位/);
 }
 await choose(page,'编辑器协议版本','2019');
 await editor.fill(raw('fragmented-2019-blind-batch-encode'));await click('解码 Hex');
 await select('body.records[1].status');
 await page.locator('[data-bit="3"]').click();
 await expect(page.locator('.field-row.active')).toHaveAttribute('data-field','body.records[1].status');
 await choose(page,'字节视图','reassembled');
 await expect(page.locator('.hex-byte.highlight')).toHaveAttribute('data-byte','42');
});

test('protocol lab bit composer previews a copy, preserves the source and allows checksum samples',async({page})=>{
 page.setDefaultTimeout(6000);
 await register(page,'compose-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(raw);await click('解码 Hex');
 await page.locator('.hex-byte[data-byte="27"]').click();
 await click('编辑位域');
 const dialog=page.getByRole('dialog',{name:'编辑位域'});
 const bit=(n:number)=>dialog.locator('[data-toggle-bit="'+n+'"]');
 const generate=dialog.getByRole('button',{name:'生成 HEX 副本'});
 await expect(generate).toBeDisabled();
 await bit(0).click();await bit(0).press('ArrowLeft');await expect(bit(1)).toBeFocused();await bit(1).press('Space');
 await expect(dialog.locator('.bit-word-change')).toContainText('0x0000000F');
 await expect(dialog.locator('.hex-byte.highlight')).toHaveText(['0F','9C']);
 await expect(dialog.locator('.bit-frames')).toContainText('9F → 9C');
 await dialog.screenshot({path:'artifacts/ui/compose-position.png',animations:'disabled'});
 const locate=dialog.getByRole('button',{name:/定位变化/});
 for(const value of ['0F','9C','0F']){
  await locate.click();
  await expect(dialog.locator('.hex-byte.caret')).toHaveText(value);
  await expect(dialog.locator('.hex-byte.highlight')).toHaveCount(2);
 }
 await click('前后对比');await expect(dialog.locator('.cm-mergeView')).toBeVisible();
 await expect(dialog.locator('.cm-changedText').first()).toBeVisible();
 await dialog.screenshot({path:'artifacts/ui/compose-compare.png',animations:'disabled'});
 await dialog.getByRole('button',{name:'网格',exact:true}).click();
 await dialog.getByText('自动重算校验码',{exact:true}).click();
 await expect(dialog).toContainText('应为 9C');
 await expect(dialog.locator('.hex-byte.highlight')).toHaveText(['0F']);
 await expect(dialog).toContainText('保留原校验码');
 await dialog.getByText('自动重算校验码',{exact:true}).click();
 await expect(generate).toBeEnabled();
 await dialog.locator('.bit-deltas button').filter({hasText:'ACC'}).click();
 await expect(dialog.locator('.bit-word-change')).toContainText('0x0000000E');
 await click('重置');await expect(generate).toBeDisabled();
 await bit(1).click();await bit(0).click();
 await generate.click();
 await expect(editor).toHaveText(raw.replace('0000000C','0000000F').replace(/9F7E$/,'9C7E'));
 await click('解码 Hex');await page.locator('.hex-byte[data-byte="27"]').click();
 await expect(page.locator('.bit-inspector header')).toContainText('0x0000000F');
 await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();
 await expect(editor).toHaveText(raw);
 await choose(page,'主题','light');await page.setViewportSize({width:640,height:760});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await click('编辑位域');await bit(31).click();await expect(generate).toBeEnabled();
 await expect(dialog).toContainText('0x8000000C');
 await expectFit(page);await dialog.screenshot({path:'artifacts/ui/compose-narrow.png',animations:'disabled'});
 await click('取消');await expect(dialog).toHaveCount(0);
 await click('编辑位域');await expect(generate).toBeDisabled();
});

test('protocol lab bit composer creates a HEX copy from JSON without rewriting the input',async({page})=>{
 await register(page,'compose-json-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 JSON 报文');
 const text=JSON.stringify(createCodecTemplate('2019',0x0200));
 const editor=page.getByRole('textbox',{name:'结构化消息',exact:true});
 await editor.fill(text);await click('编码');
 const search=page.getByRole('textbox',{name:'搜索字段、路径或值'});
 await search.fill('body.status');await search.press('Enter');
 await click('编辑位域');
 await page.locator('[data-toggle-bit="0"]').click();
 await click('生成 HEX 副本');await click('解码 Hex');
 await search.fill('body.status');await search.press('Enter');
 await expect(page.locator('.bit-inspector header')).toContainText('0x00000002');
 await page.getByRole('tab',{name:'未命名-1.json',exact:true}).click();
 await expect(editor).toHaveText(text);
});

test('protocol lab bit composer permits explicit header changes and stale checksum copies',async({page})=>{
 page.setDefaultTimeout(6000);
 await register(page,'compose-header-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(raw);await click('解码 Hex');
 await page.locator('.hex-byte[data-byte="3"]').click();await click('编辑位域');
 const dialog=page.getByRole('dialog',{name:'编辑位域'});
 await dialog.locator('[data-toggle-bit="0"]').click();
 await expect(dialog).toContainText('0x403B');await expect(dialog).toContainText('不调整报文结构');
 await dialog.getByText('自动重算校验码',{exact:true}).click();
 await expect(dialog).toContainText('应为 9E');
 await click('生成 HEX 副本');await expect(editor).toHaveText(raw.replace('403A','403B'));
 await click('解码 Hex');await expect(page.locator('.lab-editor')).toContainText('校验');
});

test('protocol lab bit composer isolates late results and changes both fragments of a batch',async({page})=>{
 page.setDefaultTimeout(6000);
 await register(page,'compose-multi-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const fixtures=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures;
 const raw=fixtures.find((f:{name:string})=>f.name==='fragmented-2019-blind-batch-encode').expected.hex;
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(raw);await click('解码 Hex');
 const search=page.getByRole('textbox',{name:'搜索字段、路径或值'});
 await search.fill('body.records[0].alarm');await search.press('Enter');
 await click('编辑位域');
 const dialog=page.getByRole('dialog',{name:'编辑位域'});
 const generate=dialog.getByRole('button',{name:'生成 HEX 副本'});
 let unblock!:()=>void,blocked=false;
 const gate=new Promise<void>(resolve=>{unblock=resolve;});
 await page.route('**/api/v1/rpc',async route=>{
  if(route.request().postDataJSON().operation==='labPreviewBits'&&!blocked){
   blocked=true;await gate;
  }
  await route.continue();
 });
 try{
  await dialog.locator('[data-toggle-bit="31"]').click();
  await expect.poll(()=>blocked).toBe(true);await expect(generate).toBeDisabled();
  await dialog.locator('[data-toggle-bit="1"]').click();
  await expect(dialog).toContainText('0x80000003');
  await expect(generate).toBeEnabled();
  const late=page.waitForResponse(r=>r.request().postDataJSON()?.operation==='labPreviewBits');
  unblock();await late;
  await dialog.getByRole('button',{name:'#2'}).click();
  await expect(dialog.locator('.hex-byte.highlight').first()).toHaveText('03');
  await dialog.getByRole('button',{name:'#1'}).click();
  await expect(dialog.locator('.hex-byte.highlight').first()).toHaveText('80');
  await generate.click();await click('解码 Hex');
  await search.fill('body.records[0].alarm');await search.press('Enter');
  await expect(page.locator('.bit-inspector header')).toContainText('0x80000003');
 }finally{unblock();}
});

test('protocol lab data inspector follows grid selections, escapes, and decoded signs',async({page,context})=>{
 page.setDefaultTimeout(5000);
 await register(page,'interpret-'+Date.now());
 await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(raw);await click('解码 Hex');
 const pane=page.locator('.codec-result-pane'),grid=pane.getByRole('grid');
 const data=pane.getByRole('region',{name:'数据解释器'});
 const cell=(n:number)=>grid.locator('.hex-byte[data-byte="'+n+'"]');
 await cell(28).click();
 await grid.press('Shift+ArrowRight');
 await expect(data).toContainText('UInt16');
 await grid.press('Shift+ArrowRight');await grid.press('Shift+ArrowRight');
 await expect(data).toContainText('00 0F 42 40');
 await expect.poll(async()=>(await editor.locator('.cm-linked-focus').allTextContents()).join('')).toBe('000F4240');
 await expect(data).toContainText('1078071040');
 await expect(data.locator('.data-context')).toHaveCount(0);
 await click('复制 UInt32 大端');
 await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe('1000000');
 await cell(28).click();
 await expect(pane.getByRole('tree')).toBeVisible();
 await click('数据解释器');
 await expect(data).toContainText('1.000000°');
 await expect(data.locator('.data-context')).toContainText('-1.000000°');
 await expect(data).toContainText('100000.0 km');
 await pane.screenshot({path:'artifacts/ui/data-inspector.png',animations:'disabled'});
 await pane.locator('.data-sizes').getByText('2 B',{exact:true}).click();
 await expect(data).toContainText('UInt16');
 await expect(data).toContainText('1.5 km/h');
 await expect(data.locator('.data-context')).toHaveCount(0);
 await cell(16).click();
 await expect(data).toContainText('7D 01 7D 02');await expect(data).toContainText('转义字节');
 await choose(page,'字节视图','unescaped');
 await expect(data).toContainText('7D 7E');await expect(data).toContainText('UInt16');
 await choose(page,'字节视图','reassembled');
 await expect(data).toContainText('在上方网格');
 await cell(22).click();await expect(data).toContainText('2024-02-29 12:34:56');
 await choose(page,'主题','light');await page.setViewportSize({width:640,height:760});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await expectFit(page);await pane.screenshot({path:'artifacts/ui/data-time.png',animations:'disabled'});
 await click('字段映射');await expect(pane.locator('.field-row.active')).toHaveAttribute('data-field','body.time');
 await cell(7).click();await expect(pane.locator('.bit-inspector')).toBeVisible();
 await click('输入');await expect(editor).toHaveText(raw);
});

test('protocol lab data inspector works on unframed source bytes and bounds long selections',async({page})=>{
 page.setDefaultTimeout(5000);
 await register(page,'raw-interpret-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const raw='D6 d0 ce C4 '+'FF'.repeat(100);
 await editor.fill(raw);await click('网格');await click('数据解释器');
 const pane=page.locator('.codec-input-pane'),grid=pane.getByRole('grid');
 const data=pane.getByRole('region',{name:'数据解释器'});
 await grid.locator('.hex-byte[data-byte="3"]').click();
 for(let i=0;i<3;i++)await grid.press('Shift+ArrowLeft');
 await expect(data).toContainText('中文');
 await expect(data).toContainText('-690958652');
 await expect.poll(()=>data.evaluate(el=>getComputedStyle(el).getPropertyValue('--hex-body').trim())).not.toBe('');
 await data.getByText('中文',{exact:true}).scrollIntoViewIfNeeded();
 await pane.screenshot({path:'artifacts/ui/data-source.png',animations:'disabled'});
 await pane.locator('.data-sizes').getByText('8 B',{exact:true}).click();
 await expect(data).toContainText('UInt64');
 await grid.press('ControlOrMeta+End');
 await expect(pane.locator('.data-sizes button').last()).toBeDisabled();
 await grid.press('ControlOrMeta+a');
 await expect(data).toContainText('最多解释 64 字节');
 await grid.press('Escape');await expect(data).toContainText('在上方网格');
 await click('文本');await expect(editor).toHaveText(raw);
});

test('protocol lab diagnostics locates independent length and checksum failures and repairs a copy',async({page})=>{
 page.setDefaultTimeout(5000);
 await register(page,'diagnose-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 const input=raw.replace('403A','403b').replace('7E02','7e 02');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill(input);await click('解码 Hex');
 const pane=page.locator('.codec-result-pane'),report=pane.locator('.lab-diagnosis');
 await expect(report).toContainText('2 个问题');
 await expect(report).toContainText('声明 59 B，实际 58 B');
 await expect(report).toContainText('当前 9F，原帧应为 9E');
 await expect(report).toContainText('最终校验码为 9F');
 await expect(report.locator('.hex-byte.highlight')).toHaveText(['40','3B']);
 await pane.screenshot({path:'artifacts/ui/diagnose-length.png',animations:'disabled'});
 await report.locator('[data-check=checksum]').click();
 await expect(report.locator('.hex-byte.highlight')).toHaveText(['9F']);
 await expect(report.locator('.hex-byte.highlight')).toBeInViewport();
 await click('预览修复');
 await expect(report.locator('.cm-changedText').first()).toBeVisible();
 await pane.screenshot({path:'artifacts/ui/diagnose-repair.png',animations:'disabled'});
 await click('生成修复副本');await expect(editor).toHaveText(raw);
 await click('解码 Hex');await expect(pane.getByRole('tree')).toBeVisible();
 await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();
 await expect(editor).toHaveText(input);
 await editor.fill(raw);await expect(report).toHaveCount(0);
 await click('解码 Hex');await expect(pane.getByRole('tree')).toBeVisible();
});

test('protocol lab diagnostics stops at invalid escapes and never guesses missing bytes',async({page})=>{
 page.setDefaultTimeout(5000);
 await register(page,'diagnose-bad-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 await editor.fill('7E 7D 03 7E');await click('解码 Hex');
 const report=page.locator('.lab-diagnosis');
 await expect(report.locator('.hex-byte.highlight')).toHaveText(['7D','03']);
 await expect(report.locator('[data-check=checksum]')).toHaveCount(0);
 await expect(report.getByText('预览修复')).toHaveCount(0);
 await editor.fill('7E 01 02');await click('解码 Hex');await expect(report).toContainText('需要首尾');
 await choose(page,'主题','light');await page.setViewportSize({width:640,height:760});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await click('输入');await editor.fill('7E80010005000000000001002A0029020000847E');await click('解码 Hex');
 await expect(report).toContainText('核对所选协议版本');
 await expect(report.getByText('预览修复')).toHaveCount(0);
 await expectFit(page);
});

test('protocol lab pins isolate snapshots, diagnostics and new runs within a document',async({page})=>{
 page.setDefaultTimeout(6000);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await register(page,'pin-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 const input=raw.replace('7E02','7e 02');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const pane=page.locator('.codec-result-pane'),tabs=pane.getByRole('tablist',{name:'分析结果'});
 await editor.fill(input);await click('解码 Hex');
 await pane.locator('.hex-byte[data-byte="27"]').click();
 await expect(pane.locator('.bit-inspector header')).toContainText('0x0000000C');
 await expect(tabs).toHaveCount(0);await click('固定结果');
 const first=tabs.getByRole('tab',{name:'#1 · 0x0200'});
 await expect(first).toHaveAttribute('aria-selected','true');
 await editor.fill(raw.replace('403A','403B'));await expect(pane.locator('.bit-inspector')).toBeVisible();
 await click('解码 Hex');await click('预览修复');await click('固定结果');
 const second=tabs.getByRole('tab',{name:'#2 · 报文诊断'});
 await expect(second).toHaveAttribute('aria-selected','true');
 await choose(page,'编辑器协议版本','2013');
 await editor.fill('7E80010005000000000001002A0029020000847E');
 await click('解码 Hex');await expect(pane.locator('.codec-result-context')).toContainText('0x8001');
 await click('解码 Hex');await expect(tabs.getByRole('tab')).toHaveCount(3);
 await first.click();await expect(pane.locator('.bit-inspector header')).toContainText('0x0000000C');
 await expect(pane.locator('.codec-result-context')).toContainText('2019');
 await pane.screenshot({path:'artifacts/ui/lab-pinned.png',animations:'disabled'});
 await click('从固定结果新建原文副本');await expect(editor).toHaveText(input);
 await expect(tabs).toHaveCount(0);
 await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();
 await expect(first).toHaveAttribute('aria-selected','true');
 await expect(editor).toHaveText('7E80010005000000000001002A0029020000847E');
 await second.click();await expect(pane.locator('.cm-changedText').first()).toBeVisible();
 await click('生成修复副本');await expect(editor).toHaveText(raw);
 await click('解码 Hex');await expect(pane.locator('.codec-result-context')).toContainText('2019');
 await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();
 await choose(page,'主题','light');await page.setViewportSize({width:640,height:800});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await expectFit(page);await expect(second).toBeInViewport();
 await pane.screenshot({path:'artifacts/ui/lab-pinned-light.png',animations:'disabled'});
 await click('关闭固定结果 #1 · 0x0200');await expect(second).toHaveAttribute('aria-selected','true');
 await click('关闭固定结果 #2 · 报文诊断');await expect(tabs).toHaveCount(0);
 await expect(pane.locator('.codec-result-context')).toContainText('0x8001');
 expect(errors).toEqual([]);
});

const registrationParts=[
  '7E010060240100000000000000000001000000030001000B00026964393837363534333231747970653030313233343536373831323334353637527E',
  '7E010060240100000000000000000001000100030002383837363534333231494430303030313233343536373831323334353637383837363534407E',
  '7E0100600E010000000000000000000100020003000333323101544553542D3030303031567E',
 ];

test('protocol lab packet notebook runs, pins, folds and reassembles the selected section',async({page})=>{
 page.setDefaultTimeout(5500);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await register(page,'packets-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const pane=page.locator('.codec-result-pane');
 const parts=registrationParts;
 const ack='7e 80010005000000000001002A0029020000847E';
 const text=['### 平台通用应答','# @version 2013',ack+'  // 定位上报成功','',
  '### 终端注册','# @version 2019','# 流水号逐包递增',...parts].join('\n');
 await editor.fill(text);
 const run=(line:number)=>page.locator('[data-packet-line="'+line+'"]');
 await expect(page.locator('[data-packet-line]')).toHaveCount(4);
 await run(3).click();
 await expect(pane.locator('.codec-result-context')).toContainText('0x8001');
 await click('固定结果');
 await run(9).click();
 await expect(pane).toContainText('当前为分包 2/3');
 await expect(pane.locator('.field-row').first()).toBeVisible();
 await editor.press('ControlOrMeta+Shift+Enter');
 await expect(pane.locator('.lab-parts')).toContainText('递增流水');
 await expect(pane.locator('.codec-result-context')).toContainText('86 B');
 await expect(editor.locator('.cm-packet-result')).toHaveCount(3);
 await pane.locator('.lab-part-bar button').last().click();
 await expect(pane.locator('.lab-parts')).toContainText('第 10 行');
 await expect(pane.locator('.lab-parts')).toContainText('14 B');
 await click('检查区块');
 await expect(editor.locator('[data-check=packet]')).toHaveCount(3);
 await page.locator('.lab-editor').screenshot({path:'artifacts/ui/lab-notebook.png',animations:'disabled'});
 await click('固定结果');
 await pane.getByRole('tab',{name:'#1 · 0x8001'}).click();
 await click('从固定结果新建原文副本');await expect(editor).toHaveText(ack);
 await click('解码 Hex');await expect(pane.locator('.codec-result-context')).toContainText('2013');
 await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();
 await expect(run(9)).toBeVisible();
 await page.locator('.lab-editor .cm-foldGutter span:visible').first().click();
 await expect(run(3)).toHaveCount(0);await expect(run(8)).toBeVisible();
 await page.locator('.cm-foldPlaceholder').first().click();
 await run(8).click();await editor.press('ControlOrMeta+/');
 await expect(run(8)).toHaveCount(0);await run(9).click();await click('重组分包');
 await expect(page.locator('.lab-editor')).toContainText('已找到 2/3 包');
 await editor.press('ControlOrMeta+z');await expect(run(8)).toBeVisible();
 await editor.press('ControlOrMeta+Enter');await expect(pane).toContainText('当前为分包');
 await click('保存');await click('确认');await expect(page.locator('.lab-status')).toHaveText('已保存');
 expect(errors).toEqual([]);
});


test('protocol lab keeps packet metadata and decodes fields when a captured checksum is wrong',async({page})=>{
 page.setDefaultTimeout(6000);
 await register(page,'checksum-preview-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const pane=page.locator('.codec-result-pane');
 const source=['### 注册分包','# @version 2019',...registrationParts].join('\n').replace(/567E$/,'577E');
 await editor.fill(source);
 await click('检查全文');
 await expect(editor.locator('[data-check=error]')).toHaveAttribute('data-packet-hint',/分包 3\/3 · 校验码不匹配$/);
 await page.locator('[data-packet-line="5"]').click();
 await expect(pane).toContainText('分包 3/3 · 校验码不匹配 · 当前 57，原帧应为 56');
 await expect(pane.locator('.field-row').first()).toBeVisible();
 await click('重组分包');
 await expect(pane.locator('.lab-part-bar button[data-error=true]')).toHaveCount(1);
 await expect(pane).toContainText('分包 3/3 · 第 5 行 · 校验码不匹配');
 await expect(pane.locator('.codec-result-context')).toContainText('86 B');
 await click('定位校验码');
 await expect(pane.locator('.lab-parts')).toContainText('#3/3');
 await expect(pane.locator('.hex-byte.highlight')).toHaveText(['57']);
 await expect(pane.getByText('新建 JSON 副本')).toHaveCount(0);
 await page.locator('.lab-editor').screenshot({path:'artifacts/ui/lab-checksum.png',animations:'disabled'});
 await click('固定结果');
 await editor.fill('# @version 2013\n7E80010005000000000001002A0029020000857E');
 await click('解码 Hex');
 await expect(pane).toContainText('当前 85，原帧应为 84');
 await expect(pane.getByRole('tree')).toBeVisible();
 await pane.getByRole('tab',{name:'报文诊断',exact:true}).click();
 await click('预览修复');
 await expect(pane.locator('.cm-changedText').first()).toBeVisible();
 await pane.getByRole('tab',{name:'#1 · 0x0100'}).click();
 await expect(pane).toContainText('分包 3/3 · 第 5 行 · 校验码不匹配');
 await expect(pane.locator('.hex-byte.highlight')).toHaveText(['57']);
});

test('protocol lab packet notebook preserves annotations across grid changes, saves and reloads',async({page})=>{
 page.setDefaultTimeout(6000);
 await register(page,'notes-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const source='### 测试\n# @version 2013\n7E 7D 03 7E  // 错误转义\n\n7e 80010005000000000001002A0029020000847E # 应答';
 await editor.fill(source);
 await page.locator('[data-packet-line="3"]').click();
 await expect(page.locator('.lab-editor')).toContainText('转义无效');
 await click('固定结果');
 await page.locator('[data-packet-line="5"]').click();
 await expect(page.locator('.codec-result-context')).toContainText('0x8001');
 await click('网格');
 const grid=page.locator('.hex-source');
 await grid.locator('.hex-byte[data-byte="1"]').click();
 await grid.getByRole('textbox',{name:'输入 HEX 字节'}).fill('88');
 await click('应用字节修改');await click('文本');
 await expect(editor).toHaveText(source.replace('8001','8801'),{useInnerText:true});
 await editor.press('ControlOrMeta+z');await expect(editor).toHaveText(source,{useInnerText:true});
 await click('保存');await page.getByRole('dialog').getByRole('textbox').fill('多行报文');await click('确认');
 await expect(page.locator('.lab-status')).toHaveText('已保存');
 await click('关闭标签：多行报文');await page.locator('.lab-node').first().click();
 await expect(editor).toHaveText(source,{useInnerText:true});
 await choose(page,'主题','light');await page.setViewportSize({width:640,height:800});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await page.locator('[data-packet-line="5"]').click();
 await expect(page.locator('.codec-result-context')).toBeVisible();
 await expectFit(page);await click('输入');await expectFit(page);
});

test('protocol lab inline hints check sections without uploading drafts or replacing pinned results',async({page,context})=>{
 page.setDefaultTimeout(6000);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await register(page,'hints-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const requests:{operation:string;input:{rows:unknown[]}}[]=[];
 page.on('request',req=>{
  if(req.url().endsWith('/api/v1/rpc')&&req.method()==='POST'){
   const data=req.postDataJSON();
   if(['labCheck','labInspect','labDiagnose'].includes(data.operation))requests.push(data);
  }
 });
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const pane=page.locator('.codec-result-pane');
 const status=page.locator('.lab-checks [role=status]');
 const ack='7E80010005000000000001002A0029020000847E';
 const part='7E010060240100000000000000000001000000030001000B00026964393837363534333231747970653030313233343536373831323334353637527E';
 const text=['### 平台通用应答','# @version 2013',ack+'  // 成功',ack.replace('847E','857E'),'',
  '### 终端注册','# @version 2019',part,'7E 7D 03 7E'].join('\n');
 await editor.fill(text);
 await expect(editor.locator('[data-check=preview]')).toHaveCount(3);
 await expect(editor.locator('[data-check=preview]').first()).toHaveAttribute('data-packet-hint',/0x8001/);
 await expect(editor).toHaveText(text,{useInnerText:true});
 expect(requests).toEqual([]);
 await page.locator('[data-packet-line="3"]').click();await click('固定结果');
 const pin=pane.getByRole('tab',{name:'#1 · 0x8001'});
 await click('检查区块');
 await expect(status).toHaveText('区块 2 行 · 1 异常');
 expect(requests.at(-1)?.input.rows).toEqual([ack,ack.replace('847E','857E')].map(text=>({text,format:'hex',version:'2013'})));
 await expect(editor.locator('[data-check=error]')).toHaveAttribute('data-packet-hint',/校验码不匹配/);
 await click('检查全文');
 await expect(status).toHaveText('全文 4 行 · 2 异常');
 await page.keyboard.press('F8');
 await expect(editor.locator('.cm-activeLine')).toHaveAttribute('data-packet-hint',/校验码不匹配/);
 await expect(editor.locator('[data-check=packet]')).toHaveAttribute('data-packet-hint',/2019 · 分包 1\/3/);
 await expect(editor.locator('[data-check=ok]')).toHaveAttribute('data-packet-hint',/2013 · ✓/);
 // Hints sit above the first byte, even for wrapped packets and short errors.
 const positions=await editor.locator('[data-packet-hint]').evaluateAll(lines=>lines.map(line=>{
  const first=document.createTreeWalker(line,NodeFilter.SHOW_TEXT).nextNode()!;
  const range=document.createRange();
  range.setStart(first,0);range.setEnd(first,1);
  const byte=range.getBoundingClientRect();
  return {x:byte.left,offset:byte.top-line.getBoundingClientRect().top};
 }));
 expect(positions).toHaveLength(4);
 expect(positions.every(p=>p.offset>=15&&Math.abs(p.x-positions[0].x)<1)).toBe(true);
 await expect(pin).toHaveAttribute('aria-selected','true');
 await editor.press('ControlOrMeta+Home');
 await page.locator('.lab-editor .cm-foldGutter span:visible').first().click();
 await expect(page.locator('[data-packet-line="4"]')).toHaveCount(0);
 await editor.press('F8');
 const active=editor.locator('.cm-activeLine');
 await expect(active).toHaveAttribute('data-packet-hint',/校验码不匹配/);
 await editor.press('F8');await expect(active).toHaveAttribute('data-packet-hint',/转义无效/);
 await editor.press('F8');await expect(active).toHaveAttribute('data-packet-hint',/校验码不匹配/);
 await editor.press('Shift+F8');await expect(active).toHaveAttribute('data-packet-hint',/转义无效/);
 await click('上一个异常');await expect(active).toHaveAttribute('data-packet-hint',/校验码不匹配/);
 await expect(pin).toHaveAttribute('aria-selected','true');
 await page.locator('.lab-editor').screenshot({path:'artifacts/ui/lab-hints.png',animations:'disabled'});
 await context.grantPermissions(['clipboard-write','clipboard-read']);
 await editor.press('ControlOrMeta+a');await editor.press('ControlOrMeta+c');
 await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(text);
 await editor.press('ArrowLeft');
 await click('行内提示');await expect(editor.locator('[data-packet-hint]')).toHaveCount(0);
 await click('行内提示');await expect(editor.locator('[data-check=error]')).toHaveCount(2);
 expect(requests.map(r=>r.operation)).toEqual(['labInspect','labCheck','labCheck']);
 await click('新建 HEX 报文');
 await expect(status).toBeEmpty();
 await editor.fill(['# @version 2020',part,'### 有效区块','# @version 2013',ack].join('\n'));
 await click('检查全文');
 await expect(editor.locator('[data-check=error]')).toHaveAttribute('data-packet-hint',/版本无效/);
 await expect(editor.locator('[data-check=ok]')).toHaveCount(1);
 expect(requests.at(-1)?.input.rows).toEqual([{text:ack,format:'hex',version:'2013'}]);
 await choose(page,'编辑器协议版本','2013');
 await expect(status).toBeEmpty();
 await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();
 await expect(status).toHaveText('全文 4 行 · 2 异常');
 await expect(editor.locator('[data-check=error]')).toHaveCount(2);
 await expect(pin).toHaveAttribute('aria-selected','true');
 expect(requests.map(r=>r.operation)).toEqual(['labInspect','labCheck','labCheck','labCheck']);
 await choose(page,'主题','light');await page.setViewportSize({width:640,height:800});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 if(!await editor.isVisible())await click('输入');
 await expectFit(page);await expect(editor.locator('[data-check=error]')).toHaveCount(2);
 await page.locator('.codec-input-pane').screenshot({path:'artifacts/ui/lab-hints-light.png',animations:'disabled'});
 await editor.fill(ack);
 await expect(editor.locator('[data-check=error]')).toHaveCount(0);
 await expect(status).toBeEmpty();
 expect(errors).toEqual([]);
});

test('protocol lab links HEX source, grid and fields without moving the caret or decoding again',async({page})=>{
 page.setDefaultTimeout(5000);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await register(page,'link-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const pane=page.locator('.codec-result-pane'),grid=pane.getByRole('grid');
 const toggle=page.getByRole('button',{name:'报文联动',exact:true});
 const marks=(kind:string)=>editor.locator('.cm-linked-'+kind).evaluateAll(nodes=>nodes.map(n=>n.textContent).join(''));
 const cell=(n:number)=>grid.locator('.hex-byte[data-byte="'+n+'"]');
 const raw='7E0200001C0000000000010007000000000000000301DCC89C073D8AA4000A01E5 00 5a 2612312104190B7E';
 await editor.fill(['### 方向 00 5a','# @version 2013',raw+' // 00 5a',raw].join('\n'));
 await page.locator('[data-packet-line="3"]').click();
 await expect(toggle).toHaveAttribute('aria-pressed','true');
 await expect(grid).toBeVisible();
 const requests:string[]=[];
 page.on('request',req=>{if(req.postData()?.includes('labInspect'))requests.push(req.url());});
 const position=page.locator('.codec-input-pane .code-editor-status span').first();
 const caret=await position.textContent();
 await cell(34).click();
 await expect.poll(()=>marks('field')).toBe('00 5a');
 await expect.poll(()=>marks('focus')).toBe('5a');
 await expect(grid).toBeFocused();
 await expect(position).toHaveText(caret!);
 await expect(pane.locator('.field-row.active')).toContainText('90°');
 await page.locator('.lab-editor').screenshot({path:'artifacts/ui/lab-linked-bytes.png',animations:'disabled'});
 await grid.press('Shift+ArrowLeft');
 await expect.poll(()=>marks('focus')).toBe('00 5a');
 await expect(grid).toBeFocused();
 await grid.press('ArrowLeft');
 await expect.poll(()=>marks('focus')).toBe('E5');
 await pane.locator('[data-field="body.direction"]').click();
 await expect.poll(()=>marks('field')).toBe('00 5a');
 await expect.poll(()=>marks('focus')).toBe('');
 await editor.locator('.cm-linked-field').first().click({position:{x:1,y:6}});
 await expect(cell(33)).toHaveClass(/caret/);
 await expect(editor).toBeFocused();
 await editor.press('Shift+ArrowRight');
 for(let i=0;i<4;i++)await page.keyboard.press('Shift+ArrowRight');
 await expect(grid.locator('.hex-byte.highlight')).toHaveText(['00','5A']);
 await expect.poll(()=>marks('focus')).toBe('00 5a');
 await expect(editor).toBeFocused();
 await toggle.click();
 await expect.poll(()=>marks('focus')).toBe('');
 await cell(34).click();await expect.poll(()=>marks('field')).toBe('');
 await toggle.click();await expect.poll(()=>marks('focus')).toBe('5a');
 await page.locator('.lab-editor .cm-foldGutter span:visible').first().click();
 await expect(editor.locator('.cm-foldPlaceholder')).toBeVisible();
 await cell(33).click();await expect.poll(()=>marks('focus')).toBe('00');
 await expect(grid).toBeFocused();
 await choose(page,'主题','light');
 await page.setViewportSize({width:640,height:800});
 if(await page.locator('.lab-library').isVisible())await click('协议实验室');
 await click('输入');await expectFit(page);
 await expect(editor.locator('.cm-linked-focus').first()).toBeInViewport();
 await page.setViewportSize({width:1440,height:1000});
 await click('固定结果');
 await editor.fill(raw);
 await expect(toggle).toHaveAttribute('data-paused','true');
 await page.mouse.move(5,5);await toggle.hover();
 await expect(page.getByRole('tooltip')).toContainText('已暂停');
 await cell(33).click();await expect.poll(()=>marks('field')).toBe('');
 await expect.poll(()=>marks('focus')).toBe('');
 await toggle.click();
 if(!await page.locator('.lab-library').isVisible())await click('协议实验室');
 await click('新建 HEX 报文');
 await expect(toggle).toHaveAttribute('aria-pressed','false');
 expect(requests).toEqual([]);expect(errors).toEqual([]);
});

test('protocol lab links reordered fragments, restored escape pairs and checksum diagnostics',async({page})=>{
 page.setDefaultTimeout(5000);
 await register(page,'link-parts-'+Date.now());
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
 await click('协议实验室');await click('新建 HEX 报文');
 const editor=page.getByRole('textbox',{name:'原始 Hex',exact:true});
 const pane=page.locator('.codec-result-pane');
 const marks=(kind:string)=>editor.locator('.cm-linked-'+kind).evaluateAll(nodes=>nodes.map(n=>n.textContent).join(''));
 const parts=[registrationParts[1],registrationParts[2].replace(/567E$/,'577E'),registrationParts[0]];
 await editor.fill(['### 分包','# @version 2019',...parts].join('\n'));
 await page.locator('[data-packet-line="3"]').click({modifiers:['Shift']});
 await click('定位校验码');await expect.poll(()=>marks('error')).toBe('57');
 await choose(page,'字节视图','reassembled');
 await pane.locator('[data-field="body.terminalModel"]').click();
 await expect(editor.locator('.cm-line:has(.cm-linked-field)')).toHaveCount(2);
 await expect.poll(()=>marks('field')).toBe(parts[0].slice(44,62)+parts[2].slice(74,-4));
 await editor.locator('.cm-linked-field').first().click({position:{x:1,y:6}});
 await expect(pane.locator('.hex-byte.caret')).toHaveAttribute('data-byte','36');
 await expect(pane.locator('.lab-parts')).toContainText('#2/3');
 const raw=JSON.parse(await readFile('examples/fixtures/message-matrix.json','utf8')).fixtures.find((f:{name:string})=>f.name==='matrix-2019-0200-encode').expected.hex;
 await editor.fill(raw);await click('解码 Hex');
 await expect(pane.locator('.codec-result-context')).toContainText('0x0200');
 await choose(page,'字节视图','unescaped');
 await pane.locator('.hex-byte[data-byte="16"]').click();
 await expect.poll(()=>marks('focus')).toBe('7D02');
 await expect.poll(()=>marks('field')).toBe('7D017D02');
 await editor.locator('.cm-linked-focus').first().click({position:{x:1,y:6}});
 await editor.press('ArrowLeft');
 await expect(pane.locator('.hex-byte.caret')).toHaveAttribute('data-byte','15');
 await expect.poll(()=>marks('focus')).toBe('7D01');
});
