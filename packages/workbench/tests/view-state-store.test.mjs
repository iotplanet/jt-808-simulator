import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ViewStateStore,stateBytes} from '../src/view-state-store.ts';

test('view contexts isolate projects, runs and terminals and preserve null/undefined',()=>{
 const store=new ViewStateStore();
 const paths=[['project','A','monitor','run:1','terminal:1'],['project','A','monitor','run:1','terminal:2'],['project','A','monitor','run:2','terminal:1'],['project','B','monitor','run:1','terminal:1']];
 paths.forEach((path,i)=>store.write(store.scope(path),'selection',i));
 paths.forEach((path,i)=>assert.equal(store.read(store.scope(path),'selection')?.value,i));
 const scope=store.scope(['library']);store.write(scope,'empty',undefined);store.write(scope,'null',null);
 assert.deepEqual(store.read(scope,'empty'),{value:undefined});assert.deepEqual(store.read(scope,'null'),{value:null});assert.equal(store.read(scope,'missing'),undefined);
 assert.equal(store.scope(paths[0]),store.scope([...paths[0]]));
});

test('closing a document invalidates old setters and clears descendants without clearing sibling tabs',()=>{
 const store=new ViewStateStore(),monitor=store.scope(['project','A','monitor','run:1']),config=store.scope(['project','A','config']);
 store.write(monitor,'page',2);store.write(config,'page',3);
 store.drop(['project','A','monitor']);assert.equal(monitor.valid,false);store.write(monitor,'page',99);assert.equal(store.read(monitor,'page'),undefined);
 const reopened=store.scope(monitor.path);assert.notEqual(reopened,monitor);assert.equal(reopened.valid,true);assert.equal(store.read(reopened,'page'),undefined);
 assert.equal(store.read(config,'page')?.value,3);store.write(reopened,'page',4);assert.equal(store.read(reopened,'page')?.value,4);
 store.drop([]);assert.deepEqual(store.usage,{bytes:0,entries:0});assert.equal(config.valid,false);assert.equal(reopened.valid,false);
});

test('LRU evicts disposable payloads first, bounds entries and accounts for replacements',()=>{
 const store=new ViewStateStore(400,4),scope=store.scope([]);
 store.write(scope,'filter','important','state',80);store.write(scope,'oldData',{},'data',80);store.write(scope,'newData',{},'data',80);store.read(scope,'oldData');
 store.write(scope,'page',3,'state',80);store.write(scope,'selected','terminal','state',80);
 assert.equal(store.read(scope,'newData'),undefined);assert.equal(store.read(scope,'filter')?.value,'important');assert.equal(store.usage.entries,4);
 store.write(scope,'page',4,'state',20);assert.equal(store.usage.bytes,260);
 store.write(scope,'huge',{},'data',101);assert.equal(store.read(scope,'huge'),undefined);assert.equal(store.usage.bytes,260);
 const tiny=new ViewStateStore(100,100),s=tiny.scope([]);for(let i=0;i<20;i++)tiny.write(s,String(i),i,'state',20);
 assert.equal(tiny.usage.bytes,100);assert.equal(tiny.usage.entries,5);assert.equal(tiny.read(s,'0'),undefined);
});

test('pending requests are shared across remounts, then released on resolution and rejection',async()=>{
 const store=new ViewStateStore(),scope=store.scope(['project','A']);let calls=0,resolve;
 const first=store.query(scope,'poll',()=>{calls++;return new Promise(done=>resolve=done);});
 const second=store.query(store.scope(scope.path),'poll',()=>{throw new Error('duplicate load');});
 assert.equal(first,second);await Promise.resolve();assert.equal(calls,1);resolve('value');assert.equal(await second,'value');
 assert.equal(await store.query(scope,'poll',async()=>++calls),2);
 await assert.rejects(store.query(scope,'poll',async()=>{throw new Error('offline');}),/offline/);
 assert.equal(await store.query(scope,'poll',async()=>++calls),3);
});

test('a late result from a closed tab cannot clear or replace a newly opened request',async()=>{
 const store=new ViewStateStore(),old=store.scope(['project','A','monitor']);let finishOld,finishNew;
 const first=store.query(old,'poll',()=>new Promise(resolve=>finishOld=resolve));await Promise.resolve();store.drop(old.path);
 const reopened=store.scope(old.path),second=store.query(reopened,'poll',()=>new Promise(resolve=>finishNew=resolve));await Promise.resolve();
 finishOld('old');await first;store.write(old,'result','old');assert.equal(store.read(reopened,'result'),undefined);
 assert.equal(store.query(reopened,'poll',()=>{throw new Error('duplicate new request');}),second);finishNew('new');store.write(reopened,'result',await second);assert.equal(store.read(reopened,'result')?.value,'new');
});

test('payload sizing tolerates cycles and shared objects and bounds wide traversal',()=>{
 const object={name:'payload'};object.self=object;assert.ok(stateBytes(object)<1024);
 assert.ok(stateBytes([object,object])<stateBytes([{name:'payload'},{name:'payload'}]));
 assert.equal(stateBytes(Array(100001).fill(null)),1024*1024*1024);
 const store=new ViewStateStore(),scope=store.scope([]);store.write(scope,'large',Array(100001).fill(1),'data');assert.equal(store.usage.entries,0);
});
