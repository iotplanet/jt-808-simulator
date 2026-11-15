import test from 'node:test';
import assert from 'node:assert/strict';
import {ManualInteractions,manualInteractions} from '../src/manual-interaction.ts';

test('late responses remain attached to the original run and terminal across view changes',async()=>{
 const pending=[];const adapter={call:async(operation,input)=>{assert.equal(operation,'runInteract');return new Promise(resolve=>pending.push({input,resolve}));}};
 const store=manualInteractions(adapter);assert.equal(store,manualInteractions(adapter));
 const a={runId:'run-a',terminalId:'a',body:{type:'heartbeat'}},b={...a,terminalId:'b'};
 const doneA=store.send(a),doneB=store.send(b);
 assert.equal(store.read(store.key('run-a','a')).pending,true);
 pending[1].resolve({state:'success',requestId:'b-request'});await doneB;
 assert.equal(store.read(store.key('run-a','b')).result.requestId,'b-request');
 assert.equal(store.read(store.key('run-a','a')).pending,true);
 pending[0].resolve({state:'timeout',requestId:'a-request'});await doneA;
 assert.equal(store.read(store.key('run-a','a')).result.state,'timeout');
 assert.equal(store.read(store.key('run-a','b')).result.requestId,'b-request');
 assert.equal(store.read(store.key('run-b','a')).result,undefined);
 assert.equal(manualInteractions({...adapter}).read(store.key('run-a','a')).result,undefined);
});

test('duplicate clicks do not resend and detached listeners do not own the request',async()=>{
 let resolve,calls=0,notifications=0;
 const store=new ManualInteractions({call:()=>{calls++;return new Promise(r=>resolve=r);}});
 const input={runId:'run',terminalId:'t',rawHex:'7E00017E'};
 const unsubscribe=store.subscribe(()=>notifications++);
 const sent=store.send(input);unsubscribe();await store.send(input);assert.equal(calls,1);
 resolve({state:'sent',raw:true});await sent;
 assert.equal(notifications,1);assert.equal(store.read(store.key('run','t')).result.raw,true);
});

test('manual results and outstanding requests are bounded; rejected calls release pending state',async()=>{
 const store=new ManualInteractions({call:async()=>({state:'sent'})});
 for(let i=0;i<40;i++)await store.send({runId:'run',terminalId:String(i),rawHex:'7E'});
 assert.equal(store.read(store.key('run','0')).result,undefined);
 assert.equal(store.read(store.key('run','39')).result.state,'sent');
 const pending=[];const busy=new ManualInteractions({call:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))});
 const tasks=Array.from({length:16},(_,i)=>busy.send({runId:'run',terminalId:String(i),rawHex:'7E'}));
 await assert.rejects(busy.send({runId:'run',terminalId:'17',rawHex:'7E'}),error=>error.detail.code==='interaction.busy');
 pending[0].reject(new Error('terminal offline'));for(const request of pending.slice(1))request.resolve({state:'sent'});
 await Promise.all(tasks);assert.equal(busy.read(busy.key('run','0')).pending,false);
 assert.equal(busy.read(busy.key('run','0')).error,'terminal offline');
});
