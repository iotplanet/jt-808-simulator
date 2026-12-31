import {test,expect,type Page} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import {initialProject} from '../../packages/workbench/src/project-state';

const origin='http://127.0.0.1:1426';
async function rpc(page:Page,operation:string,input:unknown){const response=await page.request.post('/api/v1/rpc',{headers:{Origin:origin},data:{operation,input}});expect(response.ok(),await response.text()).toBeTruthy();return response.json();}
async function register(page:Page){await page.goto('/');await page.getByRole('button',{name:'注册账号',exact:true}).click();await page.getByLabel('用户名',{exact:true}).fill(`editor-${Date.now()}`);await page.getByLabel('密码',{exact:true}).fill('test-password');await page.getByRole('button',{name:'注册并登录',exact:true}).click();await expect(page.getByText('执行端已连接',{exact:true})).toBeVisible();}
async function theme(page:Page,value:'dark'|'light'){await page.getByRole('button',{name:/主题$/}).click();await page.getByRole('menu',{name:'主题',exact:true}).getByRole('menuitemradio',{name:value==='dark'?'月之暗面':'月之亮面',exact:true}).click();await expect(page.locator('html')).toHaveAttribute('data-theme',value);}

test('code editors load on demand, preserve exact drafts and formatting undo, and adapt to both themes',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const editorRequests:string[]=[];page.on('request',request=>{if(request.url().includes('code-editor-engine-'))editorRequests.push(request.url());});
  await register(page);expect(editorRequests).toHaveLength(0);
  const config=structuredClone(initialProject);
  const source=String.raw`{"formatVersion":1,"name":"editor","variables":{"seed":18446744073709551615,"phone":"00000000019919000001","fraction":1.2300,"escaped":"\u4e2d\u6587"},"steps":[]}`;
  config.resources['scenarios/editor.json']=source;
  const project=await rpc(page,'projectCreate',{name:'代码编辑器验收',description:'独立工作区',config});
  await page.getByRole('treeitem',{name:'代码编辑器验收',exact:true}).click();await page.keyboard.press('Alt+2');
  await page.getByRole('tab',{name:'连接与生成',exact:true}).click();
  await page.getByRole('tablist',{name:'连接与生成编辑方式',exact:true}).getByRole('tab',{name:'JSON 高级编辑',exact:true}).click();
  const limits=page.getByRole('textbox',{name:'连接限制 JSON',exact:true});await expect(limits).toHaveAttribute('contenteditable','true');
  await expect.poll(()=>editorRequests.length).toBe(1);
  await expect(page.locator('.code-editor[data-language="json"] .cm-lineNumbers')).toHaveCount(2);
  await limits.fill('{ unfinished draft');await page.getByRole('button',{name:'连接限制 JSON：格式化 JSON',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('无法格式化');await expect(limits).toHaveText('{ unfinished draft');
  await page.keyboard.press('Alt+1');await page.keyboard.press('Alt+2');await expect(limits).toHaveText('{ unfinished draft');
  await limits.fill('{}');await page.keyboard.press('Alt+3');await page.getByRole('tablist',{name:'场景资源原文编辑方式',exact:true}).getByRole('tab',{name:'JSON 源码',exact:true}).click();
  const resource=page.getByRole('textbox',{name:'场景资源原文',exact:true});await expect(resource).toHaveText(source);
  await page.getByRole('button',{name:'场景资源原文：格式化 JSON',exact:true}).click();
  await expect(resource.locator('.cm-line')).not.toHaveCount(1);await expect(resource).toContainText('18446744073709551615');await expect(resource).toContainText('1.2300');await expect(resource).toContainText(String.raw`\u4e2d\u6587`);
  await page.keyboard.press('ControlOrMeta+z');await expect(resource).toHaveText(source);
  await page.getByRole('button',{name:'场景资源原文：格式化 JSON',exact:true}).click();await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByRole('status')).toContainText('已保存新修订');
  const saved=await rpc(page,'projectGet',{projectId:project.summary.id});
  const exact=saved.revision.config.resources['scenarios/editor.json'];expect(exact).toContain('\n');expect(exact).toContain('18446744073709551615');expect(exact).toContain('1.2300');expect(exact).toContain(String.raw`\u4e2d\u6587`);
  await page.getByRole('button',{name:'场景资源原文：搜索',exact:true}).click();await expect(page.locator('.cm-search')).toBeVisible();await page.keyboard.press('Escape');
  const colors:Record<string,string>={};
  await mkdir('artifacts/ui',{recursive:true});
  for(const mode of ['dark','light'] as const){
    await theme(page,mode);colors[mode]=await page.locator('.cm-editor').evaluate(element=>getComputedStyle(element).backgroundColor);
    await expect(resource).toContainText('18446744073709551615');await page.screenshot({animations:'disabled',path:`artifacts/ui/code-editor-${mode}-resource.png`});
    await page.keyboard.press('Alt+2');await page.getByRole('tab',{name:'连接与生成',exact:true}).click();await page.screenshot({animations:'disabled',path:`artifacts/ui/code-editor-${mode}-config.png`});
    await page.setViewportSize({width:800,height:1000});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(800);await page.setViewportSize({width:1440,height:1000});await page.keyboard.press('Alt+3');
  }
  expect(colors.dark).not.toBe(colors.light);expect(errors).toEqual([]);
  await writeFile('artifacts/ui/code-editor-verification.json',JSON.stringify({at:new Date().toISOString(),colors,editorRequests,errors,exactResource:exact},null,2));
});

test('HEX editing and packet viewers preserve raw bytes and readonly content',async({page})=>{
  await register(page);const config=structuredClone(initialProject);config.profile.server.port=7626;config.serverDefaults={host:'127.0.0.1',tcpPort:7626,udpPort:7627};config.profile.rampUp='0s';config.profile.groups=[{...config.profile.groups[2],count:1}];config.execution.duration={mode:'continuous'};
  const project=await rpc(page,'projectCreate',{name:'HEX 与只读编辑器',description:'',config});
  await page.getByRole('treeitem',{name:'HEX 与只读编辑器',exact:true}).click();await page.getByRole('button',{name:'协议实验室',exact:true}).click();
  await page.getByRole('button',{name:'新建 HEX 报文',exact:true}).click();const hex=page.getByRole('textbox',{name:'原始 Hex',exact:true});const raw='7E 00 7d 02\nzz 7E';await hex.fill(raw);await expect(hex).toHaveText(raw,{useInnerText:true});
  await expect(page.getByRole('button',{name:'原始 Hex：格式化 JSON',exact:true})).toHaveCount(0);
  const projectTab=page.getByRole('tab',{name:'HEX 与只读编辑器 / 项目概览',exact:true});
  await projectTab.click();await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();await expect(hex).toHaveText(raw,{useInnerText:true});
  const started=await rpc(page,'projectsStart',{controlEpoch:'0',requestId:'editor-start',projects:[{projectId:project.summary.id,revision:1}]});const runId=started.members[0].runId;
  try{
    await projectTab.click();await page.keyboard.press('Alt+4');await page.getByRole('link',{name:/^查看报文 /}).first().click();const details=page.getByRole('tablist',{name:'报文详情内容',exact:true});await expect(page.getByRole('textbox',{name:'报文消息体',exact:true})).toHaveAttribute('aria-readonly','true');await expect(page.locator('.packet-detail-content .json-view .cm-lineNumbers')).toBeVisible();await details.getByRole('tab',{name:'原始 Hex',exact:true}).click();const wire=page.getByRole('textbox',{name:'报文原始 Hex',exact:true});await expect(wire).toBeVisible();await expect(wire).toHaveAttribute('aria-readonly','true');
    const original=await wire.innerText();await wire.click();await wire.press('End');await wire.pressSequentially('FF');await expect(wire).toHaveText(original);
    await page.getByRole('button',{name:'发送报文',exact:true}).click();await page.getByRole('tablist',{name:'手动交互显示方式',exact:true}).getByRole('tab',{name:'原始 JSON',exact:true}).click();const rawCheckbox=page.getByRole('checkbox',{name:'原始 Hex（保持输入字节）',exact:true});await page.locator('[data-slot=checkbox]').filter({has:rawCheckbox}).locator('[data-slot=checkbox-content]').click();
    await expect(page.getByRole('textbox',{name:'手动报文',exact:true}).locator('xpath=ancestor::section[contains(@class,"code-editor")]')).toHaveAttribute('data-language','hex');
    await page.screenshot({animations:'disabled',path:'artifacts/ui/code-editor-packet-readonly.png'});
  }finally{await rpc(page,'projectsStop',{controlEpoch:'0',requestId:'editor-stop',projectIds:[project.summary.id]});await expect.poll(async()=>(await rpc(page,'runGet',{runId})).lifecycle).toBe('finished');}

  await page.keyboard.press('Alt+5');
  await page.getByRole('button',{name:'打开运行 '+runId+' 的终端监控',exact:true}).click();
  await page.getByRole('link',{name:/^查看报文 /}).first().click();
  await page.getByRole('tablist',{name:'报文详情内容'}).getByRole('tab',{name:'原始 Hex'}).click();
  const saved=await page.getByRole('textbox',{name:'报文原始 Hex',exact:true}).innerText();
  await page.getByRole('button',{name:'在实验室中分析',exact:true}).click();
  await expect(hex).toHaveText(saved);await expect(page.locator('.codec-result-context')).toContainText('2019');
  await page.getByRole('tab',{name:'未命名-1.hex',exact:true}).click();await expect(hex).toHaveText(raw,{useInnerText:true});
});
