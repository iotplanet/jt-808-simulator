import {test} from "node:test";
import assert from "node:assert/strict";
import {startTask,pendingStart,discardStart} from "../src/task-intent.ts";
for(const withoutRandomUUID of [false,true])test(`lost response and reload preserve the original request identity and complete input${withoutRandomUUID?" on HTTP without randomUUID":""}`,async(t)=>{
  if(withoutRandomUUID){
    const descriptor=Object.getOwnPropertyDescriptor(globalThis.crypto,"randomUUID");
    Object.defineProperty(globalThis.crypto,"randomUUID",{value:undefined,configurable:true});
    t.after(()=>{if(descriptor)Object.defineProperty(globalThis.crypto,"randomUUID",descriptor);else delete globalThis.crypto.randomUUID;});
  }
  const saved=new Map();const requests=[];let fail=true;
  const adapter={preference:async key=>saved.get(key)??null,setPreference:async(key,value)=>saved.set(key,value),call:async(_,request)=>{requests.push(structuredClone(request));if(fail)throw new Error("lost response");return {id:"original-task"};}};
  const intent={kind:"batch",profile:{formatVersion:1,groups:[{range:{start:"00000000000000000001",end:"00000000000000000002"}}]},resources:{"scene.json":"{\"formatVersion\":1}"}};
  await assert.rejects(startTask(adapter,intent),/lost response/);const pending=await pendingStart(adapter,"batch");assert.equal(pending.profile.groups[0].range.start,"00000000000000000001");
  fail=false;const task=await startTask(adapter,{...intent,profile:{changed:true}});assert.equal(task.id,"original-task");assert.deepEqual(requests[0],requests[1]);assert.equal(await pendingStart(adapter,"batch"),null);
  fail=true;await assert.rejects(startTask(adapter,intent));assert.notEqual(requests[2].requestId,requests[0].requestId);for(const request of requests)assert.match(request.requestId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);await discardStart(adapter,"batch");assert.equal(await pendingStart(adapter,"batch"),null);
});
