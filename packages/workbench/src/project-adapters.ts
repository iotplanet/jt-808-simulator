import {licenseFile} from './license-document.ts';
import {HostError,hostError} from './contracts.ts';
import type {ResourceDocument,SessionSummary} from './contracts.ts';
import type {AccountConnection,AccountContext,Initialization,ProjectAdapter,ProjectEvent,ProjectOperation,ProjectOperations} from './project-contracts.ts';
export function requestId():string {
 const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 return Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
}
export class SessionFence {
 private active='';
 replace(generation:string){this.active=generation;}
 assert(generation:string){if(!this.isCurrent(generation))throw new HostError({category:'interrupted',code:'session.changed',message:'此会话已切换，旧操作结果已丢弃。'});}
 isCurrent(generation:string){return this.active===generation&&generation!=='';}
 clear(generation:string){if(this.active===generation)this.active='';}
}
export interface ProjectTransport {
 workspace?:AccountConnection['workspace'];
 guardClose?:ProjectAdapter['guardClose'];
 kind:'web'|'desktop';endpoint:string;
 openRepository?():Promise<void>;
 onAboutRequested?(show:()=>void):Promise<()=>void>;
 saveLicenses(content:string):Promise<void>;
 account(operation:string,input:Record<string,unknown>):Promise<unknown>;
 request(generation:string,operation:ProjectOperation,input:unknown):Promise<unknown>;
 events(generation:string,cursor:string,event:(event:ProjectEvent)=>void,error:(error:unknown)=>void):()=>void;
 openFile(generation:string):Promise<ResourceDocument|null>;saveFile(generation:string,name:string,content:string):Promise<void>;
}
export function createProjectConnection(transport:ProjectTransport):AccountConnection {
 const fence=new SessionFence();let current:AccountContext|null=null;
 const clearPrivate=(ctx:AccountContext)=>{try{globalThis.sessionStorage?.removeItem(`jt808.project-intent.${transport.endpoint}/${ctx.session.user.id}/${ctx.generation}`);}catch{/* Device storage may be disabled. */}};
 const context=(value:unknown):AccountContext|null=>{
  if(value===null){if(current){fence.clear(current.generation);clearPrivate(current);}current=null;return null;}
  const raw=value as {generation?:string;session?:SessionSummary;authenticated?:boolean;notice?:string};
  if(raw.authenticated===false)return context(null);
  const session=raw.session!;
  const generation=raw.generation??(current?.session.user.id===session.user.id&&current?.session.expiresAt===session.expiresAt?current.generation:requestId());
  if(current&&current.generation!==generation)clearPrivate(current);
  current={generation,session,...typeof raw.notice==='string'?{notice:raw.notice}:{}};fence.replace(generation);return current;
 };
 return {
  kind:transport.kind,workspace:transport.workspace,
  openRepository:transport.openRepository,
  onAboutRequested:transport.onAboutRequested,
  saveLicenses:transport.saveLicenses,
  initialization:async()=>transport.account('initialization',{}) as Promise<Initialization>,
  current:async()=>context(await transport.account('session',{})),
  login:async(username,password,remember=false)=>context(await transport.account('login',{username,password,remember}))!,
  register:async(username,password)=>transport.account('register',{username,password}) as Promise<import('./contracts.ts').UserSummary>,
  async logout(ctx){fence.assert(ctx.generation);await transport.account('logout',{generation:ctx.generation});clearPrivate(ctx);fence.clear(ctx.generation);if(current?.generation===ctx.generation)current=null;},
  async changePassword(ctx,password,next){fence.assert(ctx.generation);await transport.account('changePassword',{generation:ctx.generation,currentPassword:password,newPassword:next});clearPrivate(ctx);fence.clear(ctx.generation);if(current?.generation===ctx.generation)current=null;},
  bind(ctx):ProjectAdapter {
   const generation=ctx.generation;const scope=`${transport.endpoint}/${ctx.session.user.id}/${generation}`;
   return {kind:transport.kind,scope,guardClose:transport.guardClose,preferenceScope:JSON.stringify([transport.endpoint,ctx.session.user.id]),
    async call<K extends ProjectOperation>(operation:K,input:ProjectOperations[K]['input']):Promise<ProjectOperations[K]['output']>{
     fence.assert(generation);try{const result=await transport.request(generation,operation,input);fence.assert(generation);return result as ProjectOperations[K]['output'];}catch(error){fence.assert(generation);throw hostError(error);}
    },
    subscribe(cursor,event,error){fence.assert(generation);return transport.events(generation,cursor,e=>{if(fence.isCurrent(generation))event(e);},e=>{if(fence.isCurrent(generation))error(e);});},
    async openFile(){fence.assert(generation);const file=await transport.openFile(generation);fence.assert(generation);return file;},
    async saveFile(name,content){fence.assert(generation);await transport.saveFile(generation,name,content);fence.assert(generation);},
   };
  },
 };
}
async function jsonRequest(path:string,method='GET',input?:unknown,generation?:string){
 const headers:Record<string,string>={};if(input)headers['Content-Type']='application/json';if(generation)headers['X-JT808-Session']=generation;
 let response:Response;
 try{response=await fetch(path,{method,credentials:'same-origin',headers,body:input?JSON.stringify(input):undefined});}
 catch(error){throw new HostError({category:'network',code:'transport.unavailable',message:error instanceof Error?error.message:String(error)});}
 const raw=await response.text();let data:unknown;try{data=raw?JSON.parse(raw):null;}catch{throw new HostError({category:response.status===401?'authentication':response.status===413?'capacity':'io',...(response.status===401?{code:'account.authentication'}:response.status===413?{code:'file.uploadLimit'}:{}),message:`HTTP ${response.status}: ${raw.slice(0,300)}`});}
 if(!response.ok){const error=hostError(data);if(response.status===401&&(!error.detail.code||error.detail.category!=='authentication'))throw new HostError({...error.detail,category:'authentication',code:'account.authentication'});throw error;}return data;
}
async function download(name:string,content:string){
 const url=URL.createObjectURL(new Blob([content],{type:name.endsWith('.txt')?'text/plain;charset=utf-8':'application/json'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function browserProjectTransport():ProjectTransport {
 return {kind:'web',endpoint:window.location.origin,
  async account(op,input){
   if(op==='initialization')return jsonRequest('/api/v1/initialization');
   if(op==='session'){try{return await jsonRequest('/api/v1/session');}catch(error){if(hostError(error).detail.category==='authentication')return null;throw error;}}
   if(op==='register')return jsonRequest('/api/v1/account/register','POST',input);
   if(op==='changePassword')return jsonRequest('/api/v1/account/password','POST',{currentPassword:input.currentPassword,newPassword:input.newPassword},String(input.generation));
   return jsonRequest('/api/v1/session',op==='logout'?'DELETE':'POST',op==='logout'?undefined:input,op==='logout'?String(input.generation):undefined);
  },
  request:(generation,operation,input)=>jsonRequest('/api/v1/rpc','POST',{operation,input},generation),
  events(generation,cursor,event,error){const stream=new EventSource(`/api/v1/events?cursor=${encodeURIComponent(cursor)}&generation=${encodeURIComponent(generation)}`);stream.onmessage=e=>{try{event(JSON.parse(e.data));}catch(e){error(e);}};stream.onerror=()=>{stream.close();error(new HostError({category:'network',code:'subscription.disconnected',message:'实时订阅已断开，正在重新附着。'}));};return()=>stream.close();},
  async openFile(){return new Promise((resolve,reject)=>{const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.oncancel=()=>resolve(null);input.onchange=async()=>{const file=input.files?.[0];if(!file){resolve(null);return;}try{resolve({name:file.name,content:await file.text(),origin:'browser'});}catch(error){reject(new HostError({category:'io',code:'file.operationFailed',message:error instanceof Error?error.message:String(error)}));}};input.click();});},
  saveLicenses:content=>download(licenseFile,content),
  saveFile:(_generation,name,content)=>download(name,content),
 };
}
export interface NativeProjectBridge {
 guardClose?:ProjectAdapter['guardClose'];
 invoke<T>(command:string,args:Record<string,unknown>):Promise<T>;
 listen<T>(event:string,callback:(payload:T)=>void):Promise<()=>void>;
 openFile(generation:string):Promise<ResourceDocument|null>;saveFile(generation:string,name:string,content:string):Promise<void>;
}
export function nativeProjectTransport(bridge:NativeProjectBridge):ProjectTransport {
 return {kind:'desktop',endpoint:'desktop-local',guardClose:bridge.guardClose,
  workspace:{
   info:()=>bridge.invoke('workspace_info',{}),
   openDirectory:()=>bridge.invoke<void>('open_workspace_directory',{}),
   retry:()=>bridge.invoke<void>('retry_workspace',{}),
  },
  openRepository:()=>bridge.invoke<void>('open_repository',{}),
  onAboutRequested:show=>bridge.listen<void>('show-about',show),
  saveLicenses:content=>bridge.invoke<void>('save_licenses',{content}),
  account:(operation,input)=>bridge.invoke('account_call',{request:{operation,input}}),
  request:(generation,operation,input)=>bridge.invoke('host_call',{generation,request:{operation,input}}),
  events(generation,cursor,event,error){let stopped=false;let unlisten:(()=>void)|undefined;let invalid:(()=>void)|undefined;const subscriptionId=requestId();
   void Promise.all([bridge.listen<ProjectEvent&{generation:string;subscriptionId:string}>('project-event',e=>{if(!stopped&&e.generation===generation&&e.subscriptionId===subscriptionId)event(e);}),bridge.listen<string>('project-session-invalid',g=>{if(!stopped&&g===generation)error(new HostError({category:'authentication',code:'session.expired',message:'此窗口会话已失效，请重新登录。'}));})]).then(async stops=>{
    [unlisten,invalid]=stops;if(stopped){stops.forEach(stop=>stop());return;}
    try{await bridge.invoke('host_subscribe',{generation,subscriptionId,cursor});if(stopped)await bridge.invoke('host_unsubscribe',{subscriptionId});}catch(e){if(!stopped)error(e);}
   }).catch(e=>{if(!stopped)error(e);});
   return()=>{stopped=true;unlisten?.();invalid?.();void bridge.invoke('host_unsubscribe',{subscriptionId}).catch(()=>{});};
  },openFile:g=>bridge.openFile(g),saveFile:(g,n,c)=>bridge.saveFile(g,n,c),
 };
}
