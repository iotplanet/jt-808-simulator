import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readLoginPreference,loginWithPreference} from '../src/login-preference.ts';
import {createProjectConnection,nativeProjectTransport,browserProjectTransport} from '../src/project-adapters.ts';

const account={generation:'current-window',session:{user:{id:'alice-id',username:'Alice',createdAt:'now'},expiresAt:'later'}};
function preferenceFixture(){
 const values=new Map();
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 return {values,storage};
}

test('successful remembered login stores only canonical username and checkbox preference',async()=>{
 const {values,storage}=preferenceFixture(),calls=[];
 const connection={login:async(...args)=>{calls.push(args);return account;}};
 assert.deepEqual(readLoginPreference(storage),{username:'',remember:false});
 assert.equal(await loginWithPreference(connection,'alice','test-private-password',true,storage),account);
 assert.deepEqual(calls,[['alice','test-private-password',true]]);
 assert.deepEqual(readLoginPreference(storage),{username:'Alice',remember:true});
 assert.deepEqual(JSON.parse([...values.values()][0]),{username:'Alice',remember:true});
 assert.ok(!JSON.stringify([...values]).includes('test-private-password'));
 await loginWithPreference(connection,'alice','test-private-password',false,storage);
 assert.equal(readLoginPreference(storage).remember,false);
});

test('failed password verification leaves previous login preference intact',async()=>{
 const {values,storage}=preferenceFixture();
 await loginWithPreference({login:async()=>account},'alice','test-password',true,storage);
 const before=[...values];
 await assert.rejects(loginWithPreference({login:async()=>{throw new Error('wrong password');}},'bob','wrong-password',false,storage),/wrong password/);
 assert.deepEqual([...values],before);
});

test('unavailable or malformed preferences cannot prevent login',async()=>{
 const disabled={getItem:()=>{throw new Error('storage disabled');},setItem:()=>{throw new Error('storage disabled');}};
 assert.deepEqual(readLoginPreference(disabled),{username:'',remember:false});
 assert.equal(await loginWithPreference({login:async()=>account},'alice','test-password',true,disabled),account);
 for(const value of ['not json','null','{"username":4,"remember":true}','{"username":"a","remember":"yes"}']){
  assert.deepEqual(readLoginPreference({getItem:()=>value}),{username:'',remember:false});
 }
});

test('native session restore uses one opaque session call; login sends opt-in flag without credential-vault calls',async()=>{
 const calls=[];
 const bridge={invoke:async(command,args)=>{calls.push({command,args});return account;},listen:async()=>()=>{},openFile:async()=>null,saveFile:async()=>{}};
 const connection=createProjectConnection(nativeProjectTransport(bridge));
 assert.deepEqual(await connection.current(),account);
 assert.deepEqual(calls,[{command:'account_call',args:{request:{operation:'session',input:{}}}}]);
 await connection.login('alice','test-password',true);
 assert.deepEqual(calls.at(-1).args.request,{operation:'login',input:{username:'alice',password:'test-password',remember:true}});
 await connection.login('alice','test-password');
 assert.equal(calls.at(-1).args.request.input.remember,false);
 assert.equal(connection.loginMemory,undefined);
});

test('native persistence warnings survive the adapter and do not undo login',async()=>{
 const warning={...account,notice:'已登录，但未能保存保持登录状态；下次打开请重新登录。'};
 const connection=createProjectConnection({kind:'desktop',endpoint:'local',account:async()=>warning});
 assert.deepEqual(await connection.login('alice','test-password',true),warning);
});

test('web transport posts remember flag using same-origin cookies and keeps credentials out of session response',async t=>{
 t.mock.method(globalThis,'fetch',async(path,options)=>{
  assert.equal(path,'/api/v1/session');assert.equal(options.credentials,'same-origin');
  assert.deepEqual(JSON.parse(options.body),{username:'alice',password:'test-password',remember:true});
  return new Response(JSON.stringify(account),{status:200});
 });
 const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
 Object.defineProperty(globalThis,'window',{configurable:true,value:{location:{origin:'http://localhost:3000'}}});
 t.after(()=>{if(previous)Object.defineProperty(globalThis,'window',previous);else delete globalThis.window;});
 const connection=createProjectConnection(browserProjectTransport());
 assert.deepEqual(await connection.login('alice','test-password',true),account);
});
