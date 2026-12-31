import {readFile} from 'node:fs/promises';
import {languageResources} from '../../packages/workbench/src/localization';
import {test,expect,type Page} from '@playwright/test';
import {initialProject} from '../../packages/workbench/src/project-state';

const names={
 'zh-CN':{menu:'语言',username:'用户名',password:'密码',submit:'登录工作台',appearance:'主题',search:'查找'},
 'zh-TW':{menu:'語言',username:'使用者名稱',password:'密碼',submit:'登入工作台',appearance:'主題',search:'尋找'},
 'zh-HK':{menu:'語言',username:'用戶名稱',password:'密碼',submit:'登入工作台',appearance:'主題',search:'尋找'},
 en:{menu:'Language',username:'Username',password:'Password',submit:'Sign in to workbench',appearance:'Appearance',search:'Find'},
} as const;
const nativeNames={'zh-CN':'简体中文','zh-TW':'繁體中文（台灣）','zh-HK':'繁體中文（香港）',en:'English'} as const;
type Language=keyof typeof names;
async function chooseLanguage(page:Page,from:Language,to:Language){
 await page.getByRole('button',{name:names[from].menu,exact:true}).click();
 await page.getByRole('menuitemradio',{name:nativeNames[to],exact:true}).click();
 await expect(page.locator('html')).toHaveAttribute('lang',to);
 await expect(page.getByRole('button',{name:names[to].menu,exact:true})).toBeVisible();
}

test('startup panel preserves initialization across languages and themes, then opens sign-in',async({page},testInfo)=>{
 const requests:string[]=[];
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 await page.route(/\/api\/v1\/(session|initialization)$/,async route=>{
  requests.push(new URL(route.request().url()).pathname);
  await pending;
  await route.continue();
 });
 try{
  await page.goto('/');
  const panel=page.locator('.workbench-startup');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading',{name:'JT808 Simulator',exact:true})).toBeVisible();
  await expect(panel.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  let from:Language='zh-CN';
  for(const language of ['zh-CN','zh-TW','zh-HK','en'] as const){
   if(language!==from)await chooseLanguage(page,from,language);from=language;
   await expect(panel.getByRole('status')).toHaveText(text(language,'auth.startupTitle'));
   await expect(panel.getByText(text(language,'auth.serverExecution'),{exact:true})).toBeVisible();
   for(const theme of ['dark','light'] as const){
    await page.getByRole('button',{name:names[language].appearance,exact:true}).click();
    await page.getByRole('menuitemradio',{name:text(language,`shell.${theme}`),exact:true}).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    for(const width of [1440,640,360]){
     await page.setViewportSize({width,height:900});
     const bounds=await panel.boundingBox();expect(bounds).not.toBeNull();
     expect(bounds!.x).toBeGreaterThanOrEqual(20);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width-19);
     expect(await panel.evaluate(el=>el.scrollWidth>el.clientWidth)).toBeFalsy();
     await expect(page.locator('.ide-titlebar')).toHaveCount(1);
     if(width!==640)await page.screenshot({path:testInfo.outputPath(`startup-${language}-${theme}-${width}.png`),animations:'disabled'});
    }
    await page.setViewportSize({width:1440,height:1000});
   }
  }
  const originalAccent=await panel.locator('.workbench-startup-mark').evaluate(el=>getComputedStyle(el).color);
  await page.getByRole('button',{name:text('en','shell.accent'),exact:true}).click();
  const violet=page.getByRole('radio',{name:text('en','shell.violet'),exact:true});
  await violet.focus();await page.keyboard.press('Space');await expect(violet).toBeChecked();
  await page.keyboard.press('Escape');
  await expect.poll(()=>panel.locator('.workbench-startup-mark').evaluate(el=>getComputedStyle(el).color)).not.toBe(originalAccent);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(panel.locator('.progress-bar__fill')).toHaveCSS('animation-name','none');
  expect(requests.sort()).toEqual(['/api/v1/initialization','/api/v1/session']);
 }finally{release();}
 await expect(page.locator('.workbench-startup')).toHaveCount(0);
 await expect(page.getByLabel('Username',{exact:true})).toBeVisible();
 await expect(page.getByLabel('Username',{exact:true})).toBeFocused();
});

for(const locale of ['zh-CN','zh-TW','zh-HK','en'] as const){
 test.describe(`initial language ${locale}`,()=>{
  test.use({locale:locale==='en'?'en-GB':locale});
  test('device language is applied to the first authentication view',async({page})=>{
   await page.goto('/');
   await expect(page.locator('html')).toHaveAttribute('lang',locale);
   await expect(page.getByLabel(names[locale].username,{exact:true})).toBeVisible();
   await expect(page.getByLabel(names[locale].password,{exact:true})).toBeVisible();
   await expect(page.getByRole('button',{name:names[locale].submit,exact:true})).toBeVisible();
   await page.getByRole('button',{name:names[locale].menu,exact:true}).click();
   for(const name of Object.values(nativeNames))await expect(page.getByRole('menuitemradio',{name,exact:true})).toBeVisible();
   await expect(page.getByRole('menuitemradio',{name:nativeNames[locale],exact:true})).toHaveAttribute('aria-checked','true');
  });
 });
}

test('manual language is immediate, survives reload and does not change theme or authentication input',async({page})=>{
 await page.goto('/');await page.getByLabel('用户名',{exact:true}).fill('用户原文');
 for(const [from,to] of [['zh-CN','zh-TW'],['zh-TW','zh-HK'],['zh-HK','en'],['en','zh-CN']] as const){
  await chooseLanguage(page,from,to);
  await expect(page.getByLabel(names[to].username,{exact:true})).toHaveValue('用户原文');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 }
 await chooseLanguage(page,'zh-CN','en');await page.reload();
 await expect(page.getByLabel('Username',{exact:true})).toBeVisible();
 await expect(page.locator('html')).toHaveAttribute('lang','en');
});

test('language switching preserves the mounted JSON editor, selection and undo history',async({page})=>{
 const username=`locale-${Date.now()}`;await page.goto('/');
 await page.getByRole('button',{name:'注册账号',exact:true}).click();
 await page.getByLabel('用户名',{exact:true}).fill(username);await page.getByLabel('密码',{exact:true}).fill('test-password');
 await page.getByRole('button',{name:'注册并登录',exact:true}).click();
 await expect(page.getByRole('button',{name:`账号菜单：${username}`,exact:true})).toBeVisible();
 const response=await page.request.post('/api/v1/rpc',{headers:{Origin:'http://127.0.0.1:1426'},data:{operation:'projectCreate',input:{name:'语言切换项目',description:'',config:initialProject}}});
 expect(response.ok(),await response.text()).toBeTruthy();
 await page.getByRole('treeitem',{name:'语言切换项目',exact:true}).click();
 await page.getByRole('button',{name:'协议实验室',exact:true}).click();
 await page.getByRole('button',{name:'新建 JSON 报文',exact:true}).click();
 await page.getByRole('textbox',{name:'结构化消息',exact:true}).fill('{"header":{}}');
 const editor=page.locator('.codec-input-pane .cm-content');await expect(editor).toBeVisible();
 await editor.click();await page.keyboard.press('ControlOrMeta+Home');await page.keyboard.type(' ');
 const original=await editor.textContent();
 await editor.evaluate(element=>{element.setAttribute('data-original-editor','yes');});
 await page.keyboard.press('ControlOrMeta+f');await expect(page.locator('.cm-search input[name=search]')).toBeVisible();
 await page.locator('.cm-search input[name=search]').fill('header');
 await chooseLanguage(page,'zh-CN','en');
 await expect(editor).toHaveAttribute('data-original-editor','yes');await expect(editor).toHaveText(original!);
 await expect(page.locator('.cm-search input[name=search]')).toHaveAttribute('aria-label','Find');
 await expect(page.locator('.cm-search input[name=search]')).toHaveValue('header');
 await page.getByRole('button',{name:'close',exact:true}).click();
 await editor.click();await page.keyboard.press('ControlOrMeta+z');
 expect((await editor.textContent())?.length).toBe(original!.length-1);
 await page.locator('.account-name-button').click();await expect(page.getByRole('menuitem',{name:'Sign out',exact:true})).toBeVisible();
});

async function rpc(page:Page,operation:string,input:unknown){
 const response=await page.request.post('/api/v1/rpc',{headers:{Origin:'http://127.0.0.1:1426'},data:{operation,input}});
 expect(response.ok(),await response.text()).toBeTruthy();return response.json();
}
async function register(page:Page){
 await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();
 await page.getByLabel('用户名',{exact:true}).fill(`i18n-${Date.now()}`);
 await page.getByLabel('密码',{exact:true}).fill('test-password');
 await page.getByRole('button',{name:'注册并登录',exact:true}).click();
 await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();
}

test('dashboard counts switch between four-digit Chinese groups and English groups in place',async({page})=>{
 await page.route('**/api/v1/rpc',async route=>{
  if(route.request().postDataJSON()?.operation!=='dashboard')return route.continue();
  await route.fulfill({json:{
   collectedAt:new Date().toISOString(),
   projects:{total:1,active:1,autoRun:0,continuous:0},
   configuration:{terminals:10000,tcp:10000,udp:0,editions:{'2019':10000}},
   history:{total:0,passed:0,failed:0,cancelled:0,interrupted:0},
   resources:{servers:0,scenarios:0},
   live:{runIds:['sample-run'],terminals:10000,online:10000,reconnecting:0,failed:0,traffic:{
    sentFrames:'970712',receivedFrames:'970699',successfulOperations:'970699',failedOperations:'0',
   }},
   recentProjects:[],runStarts:[],
  }});
 });
 await register(page);
 const home=page.locator('main.project-dashboard');
 let from:Language='zh-CN';
 for(const language of ['zh-CN','zh-TW','zh-HK','en','zh-CN'] as const){
  if(language!==from)await chooseLanguage(page,from,language);
  from=language;
  for(const [metric,chinese,english] of [
   ['currentOnline','1,0000','10,000'],
   ['activeSent','97,0712','970,712'],
   ['activeReceived','97,0699','970,699'],
  ]){
   await expect(home.getByRole('group',{name:text(language,`dashboard.${metric}`),exact:true}).locator('.dashboard-number'))
    .toHaveText(language==='en'?english:chinese);
  }
 }
});

test('terminal monitor formats live counters and keeps the selected phone number across languages',async({page})=>{
 await register(page);
 const name='分组显示验证',config=structuredClone(initialProject);
 config.profile.groups=[{...config.profile.groups[2],count:1}];
 config.profile.rampUp='0s';
 config.execution.duration={mode:'continuous'};
 const project=await rpc(page,'projectCreate',{name,description:'',config});
 const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'monitor-counts',projects:[{projectId:project.summary.id,revision:1}]});
 const runId=started.members[0].runId;
 expect(runId).toBeTruthy();
 try{
  const run=await rpc(page,'runGet',{runId});
  const phone='00000000015800000001';
  const terminal={id:'selected-terminal',phoneNumber:phone,version:'2019',state:'online',pendingRequests:0,reconnectAttempts:0,generation:'1',error:null};
  const summary={total:10000,online:10000,reconnecting:0,failed:0,other:0};
  await page.route('**/api/v1/rpc',async route=>{
   const {operation,input}=route.request().postDataJSON();
   if(input?.runId===runId&&operation==='runMonitor')return route.fulfill({json:{
    run,retainedEvents:0,snapshot:{terminalSummary:summary,metrics:{total:{traffic:{
     successfulOperations:'18446744073709551615',confirmedPositionPoints:465854,failedOperations:0,
    }}}},
   }});
   if(input?.runId===runId&&operation==='runTerminals')return route.fulfill({json:{
    entries:[terminal],selected:terminal,total:10000,created:10000,prepared:10000,offset:0,limit:20,summary,
   }});
   return route.continue();
  });
  await page.getByRole('treeitem',{name,exact:true}).click();
  await page.locator('.current-project').getByRole('button',{name:'终端监控',exact:true}).click();
  const phoneHeading=page.getByRole('heading',{name:phone,exact:true});
  let from:Language='zh-CN';
  for(const language of ['zh-CN','en','zh-HK'] as const){
   if(language!==from)await chooseLanguage(page,from,language);
   from=language;
   const formatted=language==='en'?'10,000':'1,0000';
   for(const [key,value] of [
    ['monitor.run.online',`${formatted} / ${formatted}`],
    ['monitor.run.successful',language==='en'?'18,446,744,073,709,551,615':'1844,6744,0737,0955,1615'],
    ['monitor.metrics.confirmed',language==='en'?'465,854':'46,5854'],
    ['monitor.run.failed','0'],
   ]){
    await expect(page.getByRole('group',{name:text(language,key),exact:true}).locator('strong')).toHaveText(value);
   }
   await expect(page.locator('.monitor-pane-heading p')).toHaveText(text(language,'monitor.terminal.created',{created:formatted,total:formatted}));
   await expect(page.locator('.terminal-state-table .monitor-table-footer')).toContainText(formatted);
   await expect(phoneHeading).toBeVisible();
  }
 }finally{
  await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'monitor-counts-stop',projectIds:[project.summary.id]});
 }
});

for(const storage of ['blocked','invalid'] as const){
 test(`first render tolerates ${storage} language storage`,async({page})=>{
  await page.addInitScript(mode=>{
   if(mode==='blocked')Object.defineProperty(window,'localStorage',{get(){throw new DOMException('disabled','SecurityError');}});
   else localStorage.setItem('jt808.locale','invalid');
   Object.defineProperty(navigator,'languages',{get:()=>['fr-FR','zh-Hant-HK']});
  },storage);
  await page.goto('/');await expect(page.getByLabel(names['zh-HK'].username,{exact:true})).toBeVisible();
  await chooseLanguage(page,'zh-HK','en');await page.getByLabel('Username',{exact:true}).fill('原文不变');
  await chooseLanguage(page,'en','zh-TW');await expect(page.getByLabel(names['zh-TW'].username,{exact:true})).toHaveValue('原文不变');
 });
}

test('four-language date segments retain actual keyboard order, local instant and milliseconds',async({page})=>{
 await register(page);const config=structuredClone(initialProject);
 config.profile.generation={fixedTime:'2026-11-12T10:20:30.123Z',seed:null,timezone:'+08:00'};
 await rpc(page,'projectCreate',{name:'日期键盘',description:'',config});
 await page.getByRole('treeitem',{name:'日期键盘',exact:true}).click();await page.keyboard.press('Alt+2');
 await page.getByRole('tab',{name:'连接与生成',exact:true}).click();
 const picker=page.locator('.monitor-date-picker');await expect(picker).toBeVisible();
 let from:Language='zh-CN';
 for(const to of ['zh-CN','zh-TW','zh-HK','en'] as const){
  if(from!==to)await chooseLanguage(page,from,to);from=to;
  const types=await picker.locator('[role=spinbutton]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-type')));
  expect(types).toEqual(['year','month','day','hour','minute','second']);
  await expect(picker.locator('.date-time-fraction')).toHaveText('.123');
  const year=picker.locator('[data-type=year]');await year.click();await year.press('ArrowRight');
  await expect(picker.locator('[data-type=month]')).toBeFocused();
  await picker.locator('[data-type=second]').click();await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowDown');
  await picker.locator('[data-slot=date-picker-trigger]').click();
  await expect(page.locator('.monitor-date-popover')).toBeVisible();await page.keyboard.press('Escape');
 }
 const original=await picker.locator('[role=spinbutton]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-valuenow')));
 await chooseLanguage(page,'en','zh-CN');
 expect(await picker.locator('[role=spinbutton]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-valuenow')))).toEqual(original);
});

function text(language:Language,key:string,values:Record<string,string|number>={}){
 let value:any=languageResources[language];for(const part of key.split('.'))value=value[part];
 return String(value).replace(/{{(\w+)}}/g,(_,key)=>String(values[key]??''));
}

for(const language of ['zh-CN','zh-TW','zh-HK','en'] as const){
 test(`shared scenario, mixed run, manual send and report remain continuous in ${language}`,async({page})=>{
  await register(page);
  const content=await readFile('examples/scenarios/register-location.json','utf8');
  const shared=await rpc(page,'sharedResourceCreate',{name:'用户场景原文',description:'使用者描述原文',data:{kind:'scenario',content}});
  const config=structuredClone(initialProject);
  config.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};config.profile.server.port=7626;
  config.profile.groups=config.profile.groups.map(g=>({...g,count:1}));config.profile.rampUp='0s';config.execution.duration={mode:'continuous'};
  const applied=await rpc(page,'sharedResourceApply',{resourceId:shared.id,revision:1,target:{type:'scenario',path:'scenarios/shared.json'},inherited:false,config});
  const project=await rpc(page,'projectCreate',{name:'三版混合原文',description:'保持用户描述',config:applied});
  await page.getByRole('treeitem',{name:'三版混合原文',exact:true}).click();
  if(language!=='zh-CN')await chooseLanguage(page,'zh-CN',language);
  const writes:string[]=[],subscriptions:string[]=[];
  page.on('request',request=>{
   if(request.url().includes('/api/v1/events?'))subscriptions.push(request.url());
   if(request.url().endsWith('/rpc')){const op=request.postDataJSON()?.operation;if(/^(projectsStart|projectsStop|runInteract|projectSave|codecEncode|codecDecode)$/.test(op))writes.push(op);}
  });
  await page.getByRole('button',{name:text(language,'shell.startSaved'),exact:true}).click();
  let runId:string|undefined,stopped=false;
  try{
   await expect.poll(async()=>{runId=(await rpc(page,'projectGet',{projectId:project.summary.id})).summary.activeRun?.id;return runId;}).toBeTruthy();
   await expect.poll(async()=>(await rpc(page,'runMonitor',{runId})).snapshot.terminals.filter((t:any)=>t.state==='online').length).toBe(3);
   expect(writes).toEqual(['projectsStart']);
   const monitor=await rpc(page,'runMonitor',{runId});const terminal=monitor.snapshot.terminals[0];
   await page.getByRole('link',{name:text(language,'monitor.terminal.view',{number:terminal.phoneNumber}),exact:true}).click();
   await page.getByRole('button',{name:text(language,'monitor.session.send'),exact:true}).click();
   await page.getByRole('button',{name:text(language,'monitor.manual.send'),exact:true}).click();
   await expect(page.getByLabel(text(language,'monitor.manual.thisInteraction'),{exact:true})).toContainText(text(language,'monitor.manual.serverSuccess'));
   expect(writes).toEqual(['projectsStart','runInteract']);
   const beforeSubscriptions=subscriptions.length;
   const next:Language=language==='en'?'zh-CN':'en';await chooseLanguage(page,language,next);await chooseLanguage(page,next,language);
   expect((await rpc(page,'projectGet',{projectId:project.summary.id})).summary.activeRun.id).toBe(runId);
   await expect(page.locator('.terminal-state-table tbody tr')).toHaveCount(3);
   expect(writes).toEqual(['projectsStart','runInteract']);expect(subscriptions.length).toBe(beforeSubscriptions);
   await rpc(page,'projectsStop',{controlEpoch:'0',requestId:`locale-stop-${Date.now()}`,projectIds:[project.summary.id]});stopped=true;
   await expect.poll(async()=>(await rpc(page,'runGet',{runId})).lifecycle).toBe('finished');
   await page.keyboard.press('Alt+5');
   await page.getByRole('link',{name:text(language,'monitor.history.viewRun',{id:runId!}),exact:true}).click();
   const drawer=page.getByRole('dialog',{name:text(language,'monitor.history.details'),exact:true});
   await drawer.getByRole('tab',{name:text(language,'monitor.history.report'),exact:true}).click();
   const download=page.waitForEvent('download');await drawer.getByRole('button',{name:text(language,'monitor.history.downloadReport'),exact:true}).click();
   const report=JSON.parse(await readFile((await (await download).path())!,'utf8'));expect(report.runId).toBe(runId);
   const saved=await rpc(page,'projectGet',{projectId:project.summary.id});expect(saved.revision.config.resources['scenarios/shared.json']).toBe(content);expect(saved.summary.name).toBe('三版混合原文');expect(saved.summary.revision).toBe(1);
   expect(writes).toEqual(['projectsStart','runInteract']);
  }finally{if(!stopped)await rpc(page,'projectsStop',{controlEpoch:'0',requestId:`locale-finally-${Date.now()}`,projectIds:[project.summary.id]});}
 });
}

test('four languages retain incomplete scenario fields, exact source, editor selection and undo',async({page})=>{
 await register(page);const config=structuredClone(initialProject);
 const content='{"formatVersion":1,"name":"用户场景原文","variables":{"exact":18446744073709551615,"phone":"00000000015800000001","custom":{"unknown":"保留原文"}},"steps":'+JSON.stringify(Array.from({length:60},(_,i)=>({id:`sleep-${i}`,alias:i===20?'用户别名原文':undefined,type:'delay',duration:'1s'})))+'}';
 config.resources['scenarios/exact.json']=content;config.profile.scenario='scenarios/exact.json';
 const project=await rpc(page,'projectCreate',{name:'国际化草稿',description:'',config});
 await page.getByRole('treeitem',{name:'国际化草稿',exact:true}).click();await page.keyboard.press('Alt+3');
 await page.getByRole('button',{name:'编辑步骤 sleep-20',exact:true}).click();await page.getByRole('button',{name:'高级配置',exact:true}).click();await page.getByLabel('步骤 ID',{exact:true}).fill('');
 const side=page.locator('.scenario-step-list');const scroll=await side.evaluate(el=>{el.scrollTop=180;return el.scrollTop;});expect(scroll).toBeGreaterThan(0);
 let from:Language='zh-CN';
 for(const to of ['zh-TW','zh-HK','en','zh-CN'] as const){
  await chooseLanguage(page,from,to);from=to;
  await expect(page.getByLabel(text(to,'scenarios.editor.stepId'),{exact:true})).toHaveValue('');
  await expect(page.getByLabel(text(to,'scenarios.editor.alias'),{exact:true})).toHaveValue('用户别名原文');
  await expect(page.getByRole('button',{name:text(to,'scenarios.editor.restoreInput'),exact:true})).toBeVisible();
  await expect.poll(()=>side.evaluate(el=>el.scrollTop)).toBeCloseTo(scroll,0);
 }
 await page.getByRole('button',{name:'还原未完成输入',exact:true}).click();
 await page.getByRole('tab',{name:'JSON 源码',exact:true}).click();const editor=page.locator('.scenario-editor .cm-content');await expect(editor).toBeVisible();
 await editor.focus();await page.keyboard.press('ControlOrMeta+End');await page.keyboard.insertText(' ');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Shift+ArrowLeft');
 const readSelection=()=>editor.evaluate(root=>{const selection=window.getSelection()!;const offset=(node:Node|null,at:number)=>{const range=document.createRange();range.selectNodeContents(root);range.setEnd(node!,at);return range.toString().length;};return {anchor:offset(selection.anchorNode,selection.anchorOffset),focus:offset(selection.focusNode,selection.focusOffset)};});
 await expect.poll(()=>editor.evaluate(()=>window.getSelection()?.toString())).toBe('}');
 const selection=await readSelection();
 await editor.evaluate(el=>el.setAttribute('data-same-editor','yes'));
 for(const to of ['zh-TW','zh-HK','en','zh-CN'] as const){await chooseLanguage(page,from,to);from=to;await expect(editor).toHaveAttribute('data-same-editor','yes');await editor.focus();await expect.poll(readSelection).toEqual(selection);}
 await editor.focus();await page.keyboard.press('ControlOrMeta+z');
 // Read the whole document through Copy because CodeMirror virtualizes its DOM.
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(value:string)=>{(window as any).__localeSource=value;}}}));
 await page.getByRole('button',{name:'场景资源原文：复制',exact:true}).click();expect(await page.evaluate(()=>(window as any).__localeSource)).toBe(content);
});

test('four-language titlebar, menus and connection forms fit dark and light narrow windows',async({page},testInfo)=>{
 await register(page);await rpc(page,'projectCreate',{name:'窄窗用户项目',description:'',config:initialProject});await page.getByRole('treeitem',{name:'窄窗用户项目',exact:true}).click();await page.keyboard.press('Alt+2');
 await page.evaluate(()=>{document.documentElement.dataset.windowChrome='macos-overlay';document.documentElement.dataset.windowFullscreen='false';});
 let from:Language='zh-CN';
 for(const language of ['zh-CN','zh-TW','zh-HK','en'] as const){
  if(language!==from)await chooseLanguage(page,from,language);from=language;
  for(const theme of ['dark','light'] as const){
   await page.getByRole('button',{name:names[language].appearance,exact:true}).click();await page.getByRole('menuitemradio',{name:text(language,`shell.${theme}`),exact:true}).click();
   for(const width of [640,800,1000,1440]){
    await page.setViewportSize({width,height:1000});
    const tree=page.getByRole('button',{name:text(language,'shell.projectWindow'),exact:true});if(width<=800&&await tree.getAttribute('aria-pressed')==='true')await tree.click();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const languageButton=page.getByRole('button',{name:names[language].menu,exact:true});await expect(languageButton).toBeInViewport();const bounds=await languageButton.boundingBox();expect(bounds!.x).toBeGreaterThan(80);
    await languageButton.click();for(const name of Object.values(nativeNames))await expect(page.getByRole('menuitemradio',{name,exact:true})).toBeInViewport();await page.keyboard.press('Escape');
    await expect(page.getByRole('button',{name:text(language,'shell.startSaved'),exact:true})).toBeInViewport();
    await page.screenshot({path:testInfo.outputPath(`i18n-${language}-${theme}-${width}.png`),animations:'disabled'});
   }
  }
 }
});

test('localized settings labels stay inside their columns without overlapping help or inputs',async({page},testInfo)=>{
 await register(page);await rpc(page,'projectCreate',{name:'配置标签布局',description:'',config:initialProject});
 await page.getByRole('treeitem',{name:'配置标签布局',exact:true}).click();await page.keyboard.press('Alt+2');
 let from:Language='zh-CN';
 for(const language of ['zh-CN','zh-TW','zh-HK','en'] as const){
  if(language!==from)await chooseLanguage(page,from,language);from=language;
  for(const width of [1440,1200,1000,640]){
   await page.setViewportSize({width,height:1000});
   const tree=page.getByRole('button',{name:text(language,'shell.projectWindow'),exact:true});
   if((await tree.getAttribute('aria-pressed')==='true')!==(width>800))await tree.click();
   for(const tool of ['advanced','execution','retention'] as const){
    await page.getByRole('tab',{name:text(language,`projects.tools.${tool}`),exact:true}).click();
    const section=page.locator(`.project-${tool}-settings`);await expect(section).toBeVisible();
    const labels=section.locator('.field-help-label,.retention-field-label');
    await expect(labels.first()).toBeVisible();
    const failures=await labels.evaluateAll(nodes=>nodes.flatMap(node=>{
     const label=node.querySelector('.label')!,help=node.querySelector('.field-help-trigger')!;
     const column=node.getBoundingClientRect(),labelRect=label.getBoundingClientRect(),helpRect=help.getBoundingClientRect();
     const field=node.parentElement!,fieldRect=field.getBoundingClientRect(),cardRect=node.closest('.card')!.getBoundingClientRect();
     const control=field.querySelector(':scope > .input-group,:scope > .input,:scope > .wb-select,:scope > .advanced-choice-options,:scope > .execution-choice-options');
     const controlRect=control?.getBoundingClientRect();
     const outside=(inner:DOMRect,outer:DOMRect)=>inner.left<outer.left-1||inner.right>outer.right+1||inner.top<outer.top-1||inner.bottom>outer.bottom+1;
     const overlap=controlRect&&Math.min(column.right,controlRect.right)-Math.max(column.left,controlRect.left)>1&&Math.min(column.bottom,controlRect.bottom)-Math.max(column.top,controlRect.top)>1;
     return outside(labelRect,column)||outside(helpRect,column)||outside(column,fieldRect)||outside(fieldRect,cardRect)||labelRect.right>helpRect.left+1||overlap?[label.textContent]:[];
    }));
    expect(failures,`${language}, ${tool}, ${width}px`).toEqual([]);
    const headingFailures=await section.locator('.card__header').evaluateAll(nodes=>nodes.flatMap(node=>{
     const title=node.querySelector('.card__title')!,badge=node.querySelector(':scope > .chip');
     const outer=node.getBoundingClientRect(),titleRect=title.getBoundingClientRect(),badgeRect=badge?.getBoundingClientRect();
     const overlaps=badgeRect&&Math.min(titleRect.right,badgeRect.right)-Math.max(titleRect.left,badgeRect.left)>1&&Math.min(titleRect.bottom,badgeRect.bottom)-Math.max(titleRect.top,badgeRect.top)>1;
     return titleRect.left<outer.left-1||titleRect.right>outer.right+1||overlaps?[title.textContent]:[];
    }));
    expect(headingFailures,`${language}, ${tool} headings, ${width}px`).toEqual([]);
    if(language==='en'&&width===1440&&tool==='advanced')await page.screenshot({path:testInfo.outputPath('english-advanced-labels.png'),animations:'disabled'});
   }
  }
 }
});

test('scenario template labels fit four languages without squeezing help or controls',async({page},testInfo)=>{
 await register(page);await rpc(page,'projectCreate',{name:'模板标签布局',description:'',config:initialProject});
 await page.getByRole('treeitem',{name:'模板标签布局',exact:true}).click();await page.keyboard.press('Alt+3');
 await page.getByRole('button',{name:'新建场景',exact:true}).click();await page.getByRole('button',{name:'从模板开始',exact:true}).click();
 const form=page.locator('.scenario-template-form');await expect(form).toBeVisible();
 let from:Language='zh-CN';
 for(const language of ['zh-CN','zh-TW','zh-HK','en'] as const){
  if(language!==from)await chooseLanguage(page,from,language);from=language;
  for(const width of [1440,1000,640]){
   await page.setViewportSize({width,height:1000});
   const tree=page.getByRole('button',{name:text(language,'shell.projectWindow'),exact:true});
   if((await tree.getAttribute('aria-pressed')==='true')!==(width>800))await tree.click();
   const failures=await form.locator('.scenario-template-field').evaluateAll(nodes=>nodes.flatMap(node=>{
    const wrapper=node.querySelector('.field-help-label')??node.querySelector(':scope > .label')!;
    const label=wrapper.matches('.label')?wrapper:wrapper.querySelector('.label')!;
    const help=wrapper.querySelector('.field-help-trigger'),control=node.querySelector(':scope > .input,:scope > .input-group')!;
    const column=wrapper.getBoundingClientRect(),labelRect=label.getBoundingClientRect(),controlRect=control.getBoundingClientRect(),helpRect=help?.getBoundingClientRect();
    const text=document.createRange();text.selectNodeContents(label);const textRect=text.getBoundingClientRect();
    return textRect.left<column.left-1||textRect.right>column.right+1||labelRect.right>(helpRect?.left??Infinity)+1||Math.min(column.right,controlRect.right)-Math.max(column.left,controlRect.left)>1&&Math.min(column.bottom,controlRect.bottom)-Math.max(column.top,controlRect.top)>1?[label.textContent]:[];
   }));
   expect(failures,`${language} template, ${width}px`).toEqual([]);
   if(language==='en'&&width===1440)await page.screenshot({path:testInfo.outputPath('english-template-labels.png'),animations:'disabled'});
  }
 }
});

test('existing toasts and history change language while unfinished advanced inputs survive',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.clock.install();await register(page);
 const project=await rpc(page,'projectCreate',{name:'通知及草稿原文',description:'',config:initialProject});await page.getByRole('treeitem',{name:'通知及草稿原文',exact:true}).click();
 await page.getByLabel('编辑项目名称',{exact:true}).fill('保存后的用户原文');
 await page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/}).click();
 const toast=page.locator('.toast--success');await expect(toast).toContainText('已保存新修订');
 await toast.evaluate(node=>node.setAttribute('data-same-toast','yes'));
 let from:Language='zh-CN';
 for(const to of ['zh-TW','zh-HK','en','zh-CN'] as const){await chooseLanguage(page,from,to);from=to;await expect(toast).toHaveAttribute('data-same-toast','yes');await expect(toast).toContainText(text(to,'projects.savedNotice'));}
 await page.mouse.move(5,100);await page.clock.fastForward(6000);await expect(toast).toHaveCount(0);await page.clock.resume();
 await page.getByRole('button',{name:'通知窗口',exact:true}).click();
 let history=page.locator('.dock-notifications');await expect(history).toContainText('已保存新修订');
 for(const to of ['zh-TW','zh-HK','en','zh-CN'] as const){await chooseLanguage(page,from,to);from=to;await expect(history).toContainText(text(to,'projects.savedNotice'));}
 await page.getByRole('button',{name:'隐藏底部窗口',exact:true}).click();
 await page.locator('.current-project').getByRole('button',{name:'终端配置',exact:true}).click();await page.getByRole('tab',{name:'连接与生成',exact:true}).click();
 const input=page.getByLabel('初始退避',{exact:true});await input.fill('0');
 for(const to of ['zh-TW','zh-HK','en','zh-CN'] as const){await chooseLanguage(page,from,to);from=to;await expect(page.getByLabel(text(to,'projects.advanced.initialBackoff'),{exact:true})).toHaveValue('0');}
 await page.getByLabel('初始退避',{exact:true}).fill('1');
 const saved=await rpc(page,'projectGet',{projectId:project.summary.id});expect(saved.summary.revision).toBe(2);
});

test('localized notification queues stay bounded and private across account changes',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await register(page);
 const project=await rpc(page,'projectCreate',{name:'通知边界原文',description:'',config:initialProject});
 await page.getByRole('treeitem',{name:'通知边界原文',exact:true}).click();
 await page.getByLabel('编辑项目名称',{exact:true}).fill('保留未保存名称');
 let attempts=0;
 await page.route('**/api/v1/rpc',async route=>{
  if(route.request().postDataJSON().operation!=='projectSave')return route.continue();
  const id=++attempts;
  await route.fulfill({status:409,json:{category:'conflict',code:'project.phoneOccupied',message:`private-notification-${id}`,messageParams:{phone:String(id).padStart(20,'0'),target:'tcp://127.0.0.1:3927'}}});
 });
 for(let index=1;index<=103;index++){
  await page.keyboard.press('ControlOrMeta+s');await expect.poll(()=>attempts).toBe(index);
  await expect(page.getByRole('toolbar',{name:'项目操作',exact:true}).getByRole('button',{name:/^保存/})).toBeEnabled();
 }
 const active=page.locator('.workbench-notifications [data-slot="toast"]:not([data-exiting="true"])');
 await expect(active).toHaveCount(3);
 await page.getByRole('button',{name:'通知窗口',exact:true}).click();
 const history=page.locator('.dock-notifications');await expect(history.locator('.dock-notification')).toHaveCount(100);
 let from:Language='zh-CN';
 for(const to of ['zh-TW','zh-HK','en','zh-CN'] as const){
  await chooseLanguage(page,from,to);from=to;
  await expect(active).toHaveCount(3);await expect(history.locator('.dock-notification')).toHaveCount(100);
  await expect(history).toContainText(text(to,'shell.recentNotifications',{count:100}));
  await expect(page.getByLabel(text(to,'overview.editName'),{exact:true})).toHaveValue('保留未保存名称');
 }
 expect((await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(1);
 await page.unroute('**/api/v1/rpc');
 await page.locator('.account-name-button').click();await page.getByRole('menuitem',{name:'退出登录',exact:true}).click();
 await register(page);await expect(active).toHaveCount(0);
 await page.getByRole('button',{name:'通知窗口',exact:true}).click();
 await expect(history.locator('.dock-notification')).toHaveCount(0);await expect(history).not.toContainText('保留未保存名称');
});

test('four-language scene comparison retains invalid JSON, split width and fullscreen context',async({page},testInfo)=>{
 await register(page);const content=(await readFile('examples/scenarios/register-location.json','utf8')).replace('"steps": [','"variables":{"exact":18446744073709551615,"phone":"00000000015800000001","custom":"用户原文"},\n "steps": [');
 await rpc(page,'sharedResourceCreate',{name:'多语言分栏原文',description:'用户描述原文',data:{kind:'scenario',content}});
 await page.getByRole('tab',{name:'公共资源',exact:true}).click();await page.getByRole('tab',{name:'场景库',exact:true}).click();await page.getByRole('button',{name:'打开场景 多语言分栏原文',exact:true}).click();await page.getByRole('button',{name:'编辑步骤 position',exact:true}).click();await page.getByRole('button',{name:'满屏编辑',exact:true}).click();
 const message=page.locator('.scenario-message-form').first(),source=message.locator('.cm-content');
 await message.getByRole('radio',{name:'左右对照',exact:true}).click();await expect(message).toHaveClass(/is-split/);
 const handle=message.getByRole('separator');await handle.focus();await handle.press('ArrowRight');const width=await handle.getAttribute('aria-valuenow');
 await source.fill('{"type":"position","data":');await source.evaluate(node=>node.setAttribute('data-same-fragment','yes'));
 // The language menu is behind the full-screen modal. Selecting a language after
 // closing it exercises the same shared menu used by the normal workbench.
 await page.getByRole('button',{name:'退出满屏编辑',exact:true}).click();
 let from:Language='zh-CN';
 for(const language of ['zh-CN','zh-TW','zh-HK','en'] as const){
  if(language!==from)await chooseLanguage(page,from,language);from=language;
  for(const theme of ['dark','light'] as const){
   await page.getByRole('button',{name:names[language].appearance,exact:true}).click();await page.getByRole('menuitemradio',{name:text(language,`shell.${theme}`),exact:true}).click();
   await page.getByRole('button',{name:text(language,'scenarios.workspace.fullscreen'),exact:true}).click();
   for(const viewport of [1440,1000,800,640]){
    await page.setViewportSize({width:viewport,height:1000});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport);
    await expect(page.getByRole('button',{name:text(language,'scenarios.workspace.exitFullscreen'),exact:true})).toBeInViewport();
    await expect(source).toHaveText('{"type":"position","data":');
    await expect(message.getByRole('radio',{name:text(language,'scenarios.editor.split'),exact:true})).toBeChecked();
    if(viewport===1440){await expect(message).toHaveClass(/is-split/);await expect(handle).toHaveAttribute('aria-valuenow',width!);}
    await page.screenshot({path:testInfo.outputPath(`i18n-scene-${language}-${theme}-${viewport}.png`),animations:'disabled'});
   }
   await page.getByRole('button',{name:text(language,'scenarios.workspace.exitFullscreen'),exact:true}).click();
   await page.setViewportSize({width:1440,height:1000});
  }
 }
 await expect(page.getByRole('button',{name:'Save as v2',exact:true})).toBeDisabled();
});

test('language menu supports keyboard selection before login',async({page})=>{
 await page.goto('/');const trigger=page.getByRole('button',{name:'语言',exact:true});
 await trigger.focus();await trigger.press('Enter');await page.keyboard.press('End');await page.keyboard.press('Enter');
 await expect(page.locator('html')).toHaveAttribute('lang','en');await expect(page.getByLabel('Username',{exact:true})).toBeVisible();await expect(page.getByRole('menuitemradio')).toHaveCount(0);
 await page.getByRole('button',{name:'Language',exact:true}).focus();await page.getByRole('button',{name:'Language',exact:true}).press('ArrowDown');await expect(page.getByRole('menuitemradio',{name:'English',exact:true})).toBeFocused();await page.keyboard.press('Home');await expect(page.getByRole('menuitemradio',{name:'简体中文',exact:true})).toBeFocused();await page.keyboard.press('ArrowDown');await expect(page.getByRole('menuitemradio',{name:'繁體中文（台灣）',exact:true})).toBeFocused();await page.keyboard.press('Enter');
 await expect(page.locator('html')).toHaveAttribute('lang','zh-TW');await expect(page.getByLabel('使用者名稱',{exact:true})).toBeVisible();
});

test('difference editors retain selections, wrapping and navigation across languages and reopening',async({page})=>{
 await register(page);await rpc(page,'sharedResourceCreate',{name:'差异服务器原文',description:'保留用户描述',data:{kind:'server',host:'example.test',tcpPort:3927,udpPort:3721}});
 const project=await rpc(page,'projectCreate',{name:'差异上下文',description:'',config:initialProject});await page.getByRole('treeitem',{name:'差异上下文',exact:true}).click();await page.keyboard.press('Alt+2');
 await page.getByRole('button',{name:'引用公共服务器',exact:true}).click();
 const drawer=page.locator('.shared-resource-drawer');await drawer.getByRole('row').filter({hasText:'差异服务器原文'}).getByRole('gridcell').nth(1).click();
 const disclosure=()=>drawer.getByRole('button',{name:text(from,'scenarios.resourcePicker.diff'),exact:true});let from:Language='zh-CN';
 await disclosure().click();const diff=drawer.locator('.code-diff'),editor=diff.locator('.cm-merge-b .cm-content');
 await diff.getByRole('button',{name:'配置差异：下一处差异',exact:true}).click();await diff.getByRole('button',{name:'配置差异：自动换行',exact:true}).click();
 await editor.locator('.cm-line').filter({hasText:'example.test'}).dblclick();
 const selection=()=>editor.evaluate(root=>{const s=window.getSelection()!;const offset=(node:Node|null,at:number)=>{const r=document.createRange();r.selectNodeContents(root);r.setEnd(node!,at);return r.toString().length;};return {anchor:offset(s.anchorNode,s.anchorOffset),focus:offset(s.focusNode,s.focusOffset)};});
 await expect.poll(()=>editor.evaluate(()=>window.getSelection()?.toString())).not.toBe('');const selected=await selection();
 // The drawer owns focus; close and reopen its contents to reach the shared language menu.
 await page.getByRole('button',{name:'关闭资源抽屉',exact:true}).click();
 for(const to of ['zh-TW','zh-HK','en','zh-CN'] as const){
  await chooseLanguage(page,from,to);from=to;await page.getByRole('button',{name:text(to,'terminals.referenceServer'),exact:true}).click();
  await expect(diff).toHaveAttribute('data-wrap','true');await expect(disclosure()).toHaveAttribute('aria-expanded','true');await expect(diff.locator('.code-diff-count')).toContainText('1 /');
  await editor.focus();await expect.poll(selection).toEqual(selected);
  await disclosure().click();await expect(editor).toHaveCount(0);await disclosure().click();await editor.focus();await expect.poll(selection).toEqual(selected);
  await page.getByRole('button',{name:text(to,'scenarios.resourcePicker.close'),exact:true}).click();
 }
 expect((await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(1);
});

test('localized help and scenario guide remain usable in four languages, themes and window sizes',async({page},testInfo)=>{
 await register(page);const project=await rpc(page,'projectCreate',{name:'帮助布局原文',description:'',config:initialProject});await page.getByRole('treeitem',{name:'帮助布局原文',exact:true}).click();
 await page.evaluate(()=>{document.documentElement.dataset.windowChrome='macos-overlay';document.documentElement.dataset.windowFullscreen='false';});
 let from:Language='zh-CN';
 for(const language of ['zh-CN','zh-TW','zh-HK','en'] as const){
  if(language!==from)await chooseLanguage(page,from,language);from=language;
  for(const theme of ['dark','light'] as const){
   await page.getByRole('button',{name:names[language].appearance,exact:true}).click();await page.getByRole('menuitemradio',{name:text(language,`shell.${theme}`),exact:true}).click();
   const tree=page.getByRole('button',{name:text(language,'shell.projectWindow'),exact:true});if(await tree.getAttribute('aria-pressed')!=='true')await tree.click();await page.locator('.current-project').getByRole('button',{name:text(language,'shell.configuration'),exact:true}).click();await page.getByRole('tab',{name:text(language,'projects.tools.execution'),exact:true}).click();
   for(const width of [1440,1000,800,640]){
    await page.setViewportSize({width,height:1000});const tree=page.getByRole('button',{name:text(language,'shell.projectWindow'),exact:true});if(width<=800&&await tree.getAttribute('aria-pressed')==='true')await tree.click();
    await page.getByRole('button',{name:text(language,'common.fieldHelp',{label:text(language,'projects.execution.durationValue')}),exact:true}).click();
    const help=page.getByRole('tooltip');await expect(help).toBeInViewport();const bounds=await help.boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width+1);await page.keyboard.press('Escape');
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
   }
   await page.setViewportSize({width:1440,height:1000});if(await tree.getAttribute('aria-pressed')!=='true')await tree.click();await page.locator('.current-project').getByRole('button',{name:text(language,'shell.scenes'),exact:true}).click();await tree.click();await page.getByRole('tab',{name:text(language,'projects.tools.guide'),exact:true}).click();
   for(const width of [1440,1000,800,640]){
    await page.setViewportSize({width,height:1000});const guide=page.locator('.scenario-authoring-guide');await expect(guide).toBeVisible();
    for(const key of ['document','steps','messages','rules'])await guide.getByRole('tab',{name:text(language,`scenarios.guide.${key}Tab`),exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({path:testInfo.outputPath(`i18n-help-${language}-${theme}-${width}.png`),animations:'disabled'});
   }
   await page.setViewportSize({width:1440,height:1000});
  }
 }
 expect((await rpc(page,'projectGet',{projectId:project.summary.id})).summary.revision).toBe(1);
});
