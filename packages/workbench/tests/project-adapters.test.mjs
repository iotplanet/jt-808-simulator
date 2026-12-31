import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createProjectConnection,nativeProjectTransport} from '../src/project-adapters.ts';
import {ProjectControls,recordProjectControl} from '../src/project-state.ts';
const user=name=>({user:{id:name,username:name,createdAt:'now'},expiresAt:'later'});
test('桌面「关于」可在登录前打开，保存声明不传入文件路径，取消监听后不再响应',async()=>{
 const listeners=new Map(),calls=[];
 const connection=createProjectConnection(nativeProjectTransport({
  listen:async(name,handler)=>{listeners.set(name,handler);return()=>listeners.delete(name);},
  invoke:async(...args)=>{calls.push(args);},
 }));
 let opened=0;
 const stop=await connection.onAboutRequested(()=>opened++);
 listeners.get('show-about')();
 assert.equal(opened,1);
 const content='===== Project | JT808 Simulator | 0.1.0 | Apache-2.0 =====\n';
 await connection.saveLicenses(content);
 assert.deepEqual(calls,[['save_licenses',{content}]]);
 stop();
 assert.equal(listeners.has('show-about'),false);
});
test('桌面端只请求宿主打开固定的项目主页',async()=>{
 const calls=[];
 const connection=createProjectConnection(nativeProjectTransport({invoke:async(...args)=>{calls.push(args);}}));
 await connection.openRepository();
 assert.deepEqual(calls,[['open_repository',{}]]);
});
test('persistent UI scope survives login generations but remains endpoint and account specific',async()=>{
 let generation=0;
 const transport={kind:'web',endpoint:'https://example.test',account:async(_op,input)=>({generation:String(++generation),session:user(input.username)}),request:async()=>null,events:()=>()=>{}};
 const connection=createProjectConnection(transport);
 const first=connection.bind(await connection.login('alice','password'));
 const again=connection.bind(await connection.login('alice','password'));
 assert.notEqual(first.scope,again.scope);assert.equal(first.preferenceScope,again.preferenceScope);
 const bob=connection.bind(await connection.login('bob','password'));assert.notEqual(again.preferenceScope,bob.preferenceScope);
 const other=createProjectConnection({...transport,endpoint:'desktop-local'});
 assert.notEqual(first.preferenceScope,other.bind(await other.login('alice','password')).preferenceScope);
});
test('control receipts follow response members across group starts, independent stops and retried requests',()=>{
 const start={id:'start-group',requestId:'start-both',createdAt:'now',members:[{projectId:'a',runId:'run-a',error:null},{projectId:'b',runId:'run-b',error:null}]};
 const started=recordProjectControl({},'start',start);
 const stopped=recordProjectControl(started,'stop',{id:'stop-group',requestId:'stop-b',createdAt:'later',members:[{projectId:'b',runId:'run-b',error:null}]});
 assert.equal(stopped.a.operation,'start');assert.equal(stopped.a.group.requestId,'start-both');assert.equal(stopped.b.operation,'stop');assert.equal(started.b.operation,'start');assert.equal(stopped.c,undefined);
 const retried=recordProjectControl(stopped,'start',start);
 assert.equal(retried.a.group.requestId,'start-both');assert.equal(retried.b.group.requestId,'start-both');assert.equal(retried.c,undefined);
 assert.deepEqual(retried.a.group.members,start.members);assert.equal(stopped.b.group.requestId,'stop-b');
});
for(const kind of ['web','desktop'])test(`${kind}: session generations fence late results, events and original control intents`,async()=>{
 let listener;let resolve;let calls=[];let current='alice';
 const transport={kind,endpoint:kind,
  account:async(op,input)=>{if(op==='login'){current=input.username;return {generation:current+'-generation',session:user(current)};}if(op==='logout')return null;return null;},
  request:async(g,op,input)=>{calls.push({g,op,input});if(op==='projectResource')return new Promise(r=>resolve=r);return {members:[]};},
  events:(_g,_c,event)=>{listener=event;return()=>{};},openFile:async()=>null,saveFile:async()=>{},
 };
 const connection=createProjectConnection(transport);const alice=await connection.login('alice','password');const a=connection.bind(alice);
 const pending=a.call('projectResource',{projectId:'private',name:'scene.json'});let received=[];a.subscribe('',e=>received.push(e),assert.fail);
 const controls=new ProjectControls(a.scope);transport.request=async(g,op,input)=>{calls.push({g,op,input});throw {category:'network',message:'response lost'};};
 await assert.rejects(controls.start(a,[{projectId:'private',revision:1}],'0'));const original=structuredClone(controls.pending.input);
 transport.request=async(g,op,input)=>{calls.push({g,op,input});return {members:[]};};await controls.start(a,[{projectId:'different',revision:2}],'9');assert.deepEqual(calls.at(-1).input,original);
 await connection.logout(alice);const bob=await connection.login('bob','password');const b=connection.bind(bob);
 resolve({content:'alice secret'});await assert.rejects(pending,/会话已切换/);listener({cursor:'a:1',snapshot:{projects:['alice-secret']}});assert.deepEqual(received,[]);
 await assert.rejects(a.call('snapshot',{}));await assert.rejects(controls.start(b,[],'0'),/不属于当前会话/);
 assert.equal(await b.openFile(),null);assert.equal(calls.filter(c=>c.op==='projectImport').length,0);
});
test('native events require both the native generation and subscription identifier; cleanup cancels native subscription',async()=>{
 const handlers=new Map();const invoked=[];
 const bridge={invoke:async(command,args)=>{invoked.push({command,args});return null;},listen:async(name,handler)=>{handlers.set(name,handler);return()=>handlers.delete(name);},openFile:async()=>null,saveFile:async()=>{}};
 const transport=nativeProjectTransport(bridge);let events=[];const stop=transport.events('a','',e=>events.push(e),assert.fail);
 await new Promise(resolve=>setTimeout(resolve,0));const subscriptionId=invoked.find(i=>i.command==='host_subscribe').args.subscriptionId;
 handlers.get('project-event')({generation:'b',subscriptionId,cursor:'secret'});handlers.get('project-event')({generation:'a',subscriptionId:'old',cursor:'secret'});assert.equal(events.length,0);
 handlers.get('project-event')({generation:'a',subscriptionId,cursor:'own'});assert.equal(events[0].cursor,'own');stop();assert.equal(handlers.size,0);assert.equal(invoked.at(-1).command,'host_unsubscribe');
});
test('unknown project control survives reload in its session; known preflight failures do not remain unknown',async()=>{
 const data=new Map();const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const adapter={scope:'web/alice/session-1',call:async()=>{throw {category:'network',message:'lost response'};}};
 const first=new ProjectControls(adapter.scope,storage);await assert.rejects(first.start(adapter,[{projectId:'p',revision:1}],'0'));const original=structuredClone(first.pending.input);
 const reload=new ProjectControls(adapter.scope,storage);assert.deepEqual(reload.pending.input,original);
 let seen;adapter.call=async(_op,input)=>{seen=input;return {members:[]};};await reload.start(adapter,[{projectId:'changed',revision:7}],'8');assert.deepEqual(seen,original);assert.equal(data.size,0);
 const bob=new ProjectControls('web/bob/session-2',storage);assert.equal(bob.pending,null);
 adapter.call=async()=>{throw {category:'capacity',message:'no capacity'};};await assert.rejects(reload.start(adapter,[],'0'));assert.equal(reload.pending,null);
});
test('Web and native project transports agree on project operations, ownership errors and file cancellation',async()=>{
 const fixture=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../../../examples/contracts/projects.json',import.meta.url),'utf8'));
 const seen=[];const result=async(operation,input)=>{seen.push({operation,input});if(operation==='projectGet'&&input.projectId==='foreign')throw {category:'notFound',message:'resource not found'};return fixture.project;};
 for(const native of [false,true]){
  const transport=native?nativeProjectTransport({invoke:async(command,args)=>command==='account_call'?{generation:'native-context',session:fixture.session}:result(args.request.operation,args.request.input),listen:async()=>()=>{},openFile:async()=>null,saveFile:async()=>{}}):{kind:'web',endpoint:'web',account:async()=>({generation:'web-context',session:fixture.session}),request:(_g,op,input)=>result(op,input),events:()=>()=>{},openFile:async()=>null,saveFile:async()=>{}};
  const connection=createProjectConnection(transport);const ctx=await connection.login('alice','test-password');const adapter=connection.bind(ctx);
  assert.deepEqual(await adapter.call('projectGet',{projectId:'owned',revision:1}),fixture.project);
  await assert.rejects(adapter.call('projectGet',{projectId:'foreign'}),e=>e.detail.category==='notFound'&&e.message==='resource not found');
  assert.equal(await adapter.openFile(),null);
 }
 assert.deepEqual(seen[0],seen[2]);assert.deepEqual(seen[1],seen[3]);
});

test('shared resource operations retain fixed source and project revisions through Web and Desktop transports',async()=>{
 const {initialProject}=await import('../src/project-state.ts');
 const operations=[
  ['sharedResourceList',{kind:'server',offset:20,limit:20}],
  ['sharedResourceGet',{resourceId:'server-a',revision:2}],
  ['sharedResourceCreate',{name:'共享场景',description:'原文',data:{kind:'scenario',content:'{"formatVersion":1,"name":"exact","variables":{"seed":18446744073709551615},"steps":[]}'}}],
  ['sharedResourceSave',{resourceId:'server-a',expectedRevision:2,name:'环境',description:'TCP/UDP',data:{kind:'server',host:'localhost',tcpPort:3927,udpPort:3721}}],
  ['sharedResourceDelete',{resourceId:'server-a',expectedRevision:3}],
  ['sharedResourceUsage',{resourceId:'server-a',offset:0,limit:20}],
  ['sharedResourceApply',{resourceId:'server-a',revision:2,target:{type:'groupServer',index:1},inherited:true,config:initialProject}],
  ['sharedResourceUpdatesPreview',{resourceId:'server-a',revision:3,projects:[{projectId:'project-a',revision:5},{projectId:'project-b',revision:8}]}],
  ['sharedResourceUpdatesApply',{resourceId:'server-a',revision:3,projects:[{projectId:'project-a',revision:5},{projectId:'project-b',revision:8}]}],
 ];
 const payloads=[];
 for(const native of [false,true]){
  const seen=[];const result=async(operation,input)=>{seen.push({operation,input:structuredClone(input)});return {echo:operation};};
  const transport=native?nativeProjectTransport({invoke:async(command,args)=>command==='account_call'?{generation:'native-context',session:user('alice')}:result(args.request.operation,args.request.input),listen:async()=>()=>{},openFile:async()=>null,saveFile:async()=>{}}):{kind:'web',endpoint:'web',account:async()=>({generation:'web-context',session:user('alice')}),request:(_g,op,input)=>result(op,input),events:()=>()=>{},openFile:async()=>null,saveFile:async()=>{}};
  const connection=createProjectConnection(transport);const context=await connection.login('alice','test-password');const adapter=connection.bind(context);
  for(const [op,input]of operations)assert.deepEqual(await adapter.call(op,input),{echo:op});
  payloads.push(seen);
 }
 assert.deepEqual(payloads[0],payloads[1]);assert.deepEqual(payloads[0],operations.map(([operation,input])=>({operation,input})));
 assert.match(payloads[1][2].input.data.content,/18446744073709551615/);
 assert.deepEqual(payloads[1].at(-1).input.projects,[{projectId:'project-a',revision:5},{projectId:'project-b',revision:8}]);
});


test('Web and native tree moves send stable project anchors and the visible sort unchanged',async()=>{
 const input={projectId:'project-a',targetProjectId:'project-b',placement:'after',fromSort:'nameDesc'};
 for(const native of [false,true]){
  const seen=[];
  const bridge={invoke:async(command,args)=>{if(command==='account_call')return {generation:'native',session:user('alice')};seen.push(args.request);return null;},listen:async()=>()=>{},openFile:async()=>null,saveFile:async()=>{}};
  const transport=native?nativeProjectTransport(bridge):{kind:'web',endpoint:'https://example.test',account:async()=>({generation:'web',session:user('alice')}),request:async(_g,operation,input)=>{seen.push({operation,input});return null;},events:()=>()=>{},openFile:async()=>null,saveFile:async()=>{}};
  const connection=createProjectConnection(transport),adapter=connection.bind(await connection.login('alice','password'));
  assert.equal(await adapter.call('projectMove',input),null);
  assert.deepEqual(seen,[{operation:'projectMove',input}]);
 }
});

test('dashboard reads share the authenticated Web/native RPC and fence late account data',async()=>{
 for(const native of [false,true]){
  let resolve;const requests=[];
  const response=async(operation,input)=>{requests.push({operation,input});return new Promise(r=>resolve=r);};
  const transport=native?nativeProjectTransport({invoke:async(command,args)=>command==='account_call'?{generation:args.request.input.username,session:user(args.request.input.username)}:response(args.request.operation,args.request.input),listen:async()=>()=>{},openFile:async()=>null,saveFile:async()=>{}}):{kind:'web',endpoint:'web',account:async(_op,input)=>({generation:input.username,session:user(input.username)}),request:(_g,op,input)=>response(op,input),events:()=>()=>{}};
  const connection=createProjectConnection(transport),adapter=connection.bind(await connection.login('alice','password'));
  const pending=adapter.call('dashboard',{});await connection.login('bob','password');resolve({projects:{total:99}});
  await assert.rejects(pending,/会话已切换/);assert.deepEqual(requests,[{operation:'dashboard',input:{}}]);
 }
});

test('Web and Desktop error bridges preserve optional diagnostic metadata and unknown future fields',async()=>{
 const errors=[
  {category:'io',message:'legacy diagnostic',path:'old.path',rawHex:'7E00'},
  {category:'conflict',message:'host original',path:'projects',rawHex:'7E00',code:'project.phoneOccupied',messageParams:{phone:'00000000015800000001',target:'tcp://127.0.0.1:3927'},future:{value:'preserved'}},
 ];
 for(const native of [false,true])for(const original of errors){
  const fail=async()=>{throw structuredClone(original);};
  const transport=native?nativeProjectTransport({invoke:async command=>command==='account_call'?{generation:'native',session:user('alice')}:fail(),listen:async()=>()=>{},openFile:async()=>null,saveFile:async()=>{}}):{kind:'web',endpoint:'web',account:async()=>({generation:'web',session:user('alice')}),request:fail,events:()=>()=>{},openFile:async()=>null,saveFile:async()=>{}};
  const connection=createProjectConnection(transport),adapter=connection.bind(await connection.login('alice','test-password'));
  await assert.rejects(adapter.call('projectGet',{projectId:'example'}),error=>{assert.deepEqual(error.detail,original);assert.equal(error.message,original.message);return true;});
 }
});
test('工作区操作不接收外部路径，Web 不提供本机目录接口',async()=>{
 const calls=[];
 const {workspace}=createProjectConnection(nativeProjectTransport({invoke:async(...args)=>{calls.push(args);}}));
 await workspace.info();
 await workspace.openDirectory();
 await workspace.retry();
 assert.deepEqual(calls,[['workspace_info',{}],['open_workspace_directory',{}],['retry_workspace',{}]]);
 assert.equal(createProjectConnection({kind:'web',endpoint:'https://example.test'}).workspace,undefined);
});
