import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ViewStateStore} from '../src/view-state-store.ts';
import {LabDocument,dirty} from '../src/lab-documents.ts';
import {defaultWorkbenchLayout,readWorkbenchLayout,writeWorkbenchLayout} from '../src/workbench-layout.ts';

test('lab dock choice persists independently of the active document and legacy project preference',()=>{
 const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
 const choice={...defaultWorkbenchLayout,leftTool:'lab',leftWidth:338};
 writeWorkbenchLayout('alice',choice,storage);
 assert.deepEqual(readWorkbenchLayout('alice',storage),choice);
 assert.deepEqual(readWorkbenchLayout('bob',storage),defaultWorkbenchLayout);
});
const source={text:'7e',format:'hex',version:'2019'};
test('saving a snapshot while typing retains later edits and independent document state',()=>{
 const store=new ViewStateStore();
 const a=new LabDocument(store,'a','same',source);
 const b=new LabDocument(store,'b','same',source);
 a.edit({text:'7e 01'});
 const snapshot=a.source;
 a.edit({text:'7e 02'});
 a.saved({name:'saved',id:'i',revision:2},snapshot);
 assert.ok(dirty(a));assert.equal(a.source.text,'7e 02');
 assert.equal(b.source.text,'7e');assert.ok(!dirty(b));
 a.close();assert.ok(!a.active);assert.ok(b.active);
});
test('superseded inspection responses, errors and eviction cannot modify drafts or closed views',async()=>{
 const store=new ViewStateStore(2048,1);
 const d=new LabDocument(store,'a','a',source);
 let finish;
 const pending=d.inspect(()=>new Promise(done=>finish=done),String);
 d.edit({version:'2011'});finish({derived:'late'});await pending;
 assert.equal(d.result,undefined);
 await d.inspect(async()=>({derived:'ok'}),String);
 assert.equal(d.result.derived,'ok');
 store.write(store.scope(['other']),'other',true);
 assert.equal(d.result,undefined);assert.equal(d.source.text,'7e');
 const last=d.inspect(()=>new Promise((_,fail)=>finish=fail),String);
 d.close();finish(Error('late'));await last;assert.equal(d.error,undefined);
});

test('closing all 16 documents releases their session cache across repeated batches',async()=>{
 const store=new ViewStateStore();
 for(let pass=0;pass<2;pass++){
  const docs=Array.from({length:16},(_,i)=>new LabDocument(store,pass+':'+i,'sample',source));
  for(const d of docs)await d.inspect(async()=>({derived:'snapshot'}),String);
  assert.equal(store.usage.entries,16);
  for(const d of docs)d.close();
  assert.deepEqual(store.usage,{entries:0,bytes:0});
 }
});

test('a burst of retries only schedules the latest explicitly checked input',async()=>{
 const d=new LabDocument(new ViewStateStore(),'doc','sample',source);
 const calls=[];
 let finish;
 const request=async value=>{
  calls.push(value.text);
  if(calls.length===1)await new Promise(resolve=>finish=resolve);
  return {derived:value.text};
 };
 const first=d.inspect(request,String);
 d.edit({text:'01'});const older=d.inspect(request,String);
 d.edit({text:'02'});const last=d.inspect(request,String);
 assert.deepEqual(calls,['7e']);finish();
 await Promise.all([first,older,last]);
 assert.deepEqual(calls,['7e','02']);assert.equal(d.result.derived,'02');
});

test('diagnostic repair previews never survive source changes, retries or closed documents',async()=>{
 const doc=new LabDocument(new ViewStateStore(),'diag','sample',source);
 const inspect=async()=>{throw Error('strict');};
 let finish;
 const run=doc.inspect(inspect,String,()=>new Promise(resolve=>finish=resolve));
 await Promise.resolve();
 doc.edit({text:'7E 01 7E'});
 finish({repair:'late'});await run;
 assert.equal(doc.diagnosis,undefined);
 await doc.inspect(inspect,String,async()=>({repair:'copy'}));
 assert.equal(doc.state,'stale');assert.match(doc.error,/strict/);
 assert.equal(doc.diagnosis.repair,'copy');
 const retry=doc.inspect(inspect,String,()=>new Promise(resolve=>finish=resolve));
 await Promise.resolve();assert.equal(doc.diagnosis,undefined);
 doc.close();finish({repair:'closed'});await retry;
 assert.equal(doc.diagnosis,undefined);
});
