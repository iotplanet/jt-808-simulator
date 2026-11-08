import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeWindowChrome} from '../../../apps/desktop/src/window-chrome.ts';
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function environment(){
 const root={dataset:{theme:'dark'}};
 let observed,observer;
 const previous=globalThis.MutationObserver;
 globalThis.MutationObserver=class {
  constructor(callback){this.callback=callback;observer=this;this.disconnected=false;}
  observe(target,options){observed={target,options};}
  disconnect(){this.disconnected=true;}
 };
 const handlers={},calls=[],errors=[];
 let fullscreen=false;
 const host={configuration:async()=>({style:'macos-overlay',fullscreen:false}),isFullscreen:async()=>{calls.push('fullscreen');return fullscreen;},
  onResized:async callback=>{handlers.resize=callback;return()=>calls.push('unlisten resize');},
  onFocusChanged:async callback=>{handlers.focus=callback;return()=>calls.push('unlisten focus');},
  setTheme:async value=>calls.push(`theme ${value}`)};
 return {root,host,handlers,calls,errors,get observed(){return observed;},get observer(){return observer;},theme:value=>{root.dataset.theme=value;observer.callback();},fullscreen:value=>{fullscreen=value;},restore:()=>{globalThis.MutationObserver=previous;}};
}
test('macOS chrome reserves native controls before rendering and follows theme and fullscreen without polling',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const env=environment();
 try{
  const stop=await initializeWindowChrome(env.root,env.host,error=>env.errors.push(error));await flush();
  assert.equal(env.root.dataset.windowChrome,'macos-overlay');assert.equal(env.root.dataset.windowFullscreen,'false');
  assert.deepEqual(env.observed,{target:env.root,options:{attributes:true,attributeFilter:['data-theme','data-theme-preference']}});
  assert.deepEqual(env.calls,['fullscreen','theme dark']);
  env.fullscreen(true);env.handlers.resize();await flush();assert.equal(env.root.dataset.windowFullscreen,'true');
  env.fullscreen(false);t.mock.timers.tick(200);await flush();assert.equal(env.root.dataset.windowFullscreen,'false','trailing read catches the completed native animation');
  env.theme('light');await flush();assert.equal(env.calls.at(-1),'theme light');
  env.theme('light');await flush();assert.equal(env.calls.filter(c=>c==='theme light').length,1);
  env.root.dataset.themePreference='system';env.observer.callback();await flush();assert.equal(env.calls.at(-1),'theme null','system mode releases forced native appearance');
  env.theme('dark');await flush();assert.equal(env.calls.at(-1),'theme null','system resolution changes must not pin WKWebView to a color');
  const count=env.calls.length;t.mock.timers.tick(60000);await flush();assert.equal(env.calls.length,count,'no background polling');
  stop();assert.equal(env.observer.disconnected,true);assert.ok(env.calls.includes('unlisten resize'));assert.ok(env.calls.includes('unlisten focus'));
  assert.equal(env.root.dataset.windowChrome,undefined);assert.equal(env.root.dataset.windowFullscreen,undefined);assert.deepEqual(env.errors,[]);
 }finally{env.restore();}
});
test('fullscreen reads are serial, coalesce events, recover after failure and fence late results on disposal',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const env=environment();let release;
 try{
  let reads=0;env.host.isFullscreen=()=>{reads++;return new Promise(resolve=>release=resolve);};
  const stop=await initializeWindowChrome(env.root,env.host,error=>env.errors.push(error));await flush();
  env.handlers.resize();env.handlers.focus();t.mock.timers.tick(200);assert.equal(reads,1,'resize bursts never run concurrent IPC reads');
  release(true);await flush();assert.equal(reads,2);assert.equal(env.root.dataset.windowFullscreen,'true');
  stop();release(false);await flush();assert.equal(env.root.dataset.windowFullscreen,undefined,'disposed async result cannot restore native-only styles');
  env.handlers.resize();assert.equal(reads,2);
  env.host.isFullscreen=async()=>{throw new Error('temporary native read');};
  const nextStop=await initializeWindowChrome(env.root,env.host,error=>env.errors.push(error));await flush();assert.equal(env.errors.length,1);
  env.host.isFullscreen=async()=>true;env.handlers.focus();await flush();assert.equal(env.root.dataset.windowFullscreen,'true','next event retries failed query');nextStop();
 }finally{env.restore();}
});
test('rapid theme changes serialize native calls and apply the latest resolved preference',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const env=environment();let release;
 try{
  const themes=[];env.host.setTheme=value=>{themes.push(value);return new Promise(resolve=>release=resolve);};
  const stop=await initializeWindowChrome(env.root,env.host);await flush();assert.deepEqual(themes,['dark']);
  env.theme('light');env.theme('dark');env.theme('light');await flush();assert.deepEqual(themes,['dark']);
  release();await flush();assert.deepEqual(themes,['dark','light'],'intermediate stale choices are skipped');
  stop();release();await flush();assert.deepEqual(themes,['dark','light']);
 }finally{env.restore();}
});
test('late listener installation is released and standard desktops retain their native titlebar',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const env=environment();let install;
 try{
  env.host.onResized=callback=>{env.handlers.resize=callback;return new Promise(resolve=>install=resolve);};
  const stop=await initializeWindowChrome(env.root,env.host);stop();install(()=>env.calls.push('late listener removed'));await flush();
  assert.ok(env.calls.includes('late listener removed'));
  env.host.configuration=async()=>({style:'standard',fullscreen:false});env.calls.length=0;
  const standardStop=await initializeWindowChrome(env.root,env.host);standardStop();await flush();
  assert.equal(env.root.dataset.windowChrome,undefined);assert.deepEqual(env.calls,[],'non-macOS path never queries/subscribes/changes window theme');
 }finally{env.restore();}
});
