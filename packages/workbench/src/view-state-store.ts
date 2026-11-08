export type ViewPath=readonly string[];
export interface ViewScope {path:ViewPath;valid:boolean}
type Entry={scope:ViewScope;value:unknown;bytes:number;kind:'state'|'data'};

/** Session-only LRU. Configuration drafts continue to live in the workbench. */
export class ViewStateStore {
 private entries=new Map<string,Entry>();
 // Unused paths can be collected even if no cache operation visits them again.
 private scopes=new Map<string,WeakRef<ViewScope>>();
 private collected=new FinalizationRegistry<{key:string;ref:WeakRef<ViewScope>}>(({key,ref})=>{
  if(this.scopes.get(key)===ref)this.scopes.delete(key);
 });
 private requests=new Map<string,{scope:ViewScope;pending:Promise<unknown>}>();
 private bytes=0;
 readonly maxBytes:number;
 readonly maxEntries:number;
 constructor(maxBytes=32*1024*1024,maxEntries=2048){this.maxBytes=maxBytes;this.maxEntries=maxEntries;}

 scope(path:ViewPath):ViewScope {
  const key=JSON.stringify(path);let scope=this.scopes.get(key)?.deref();
  if(!scope){
   scope={path:[...path],valid:true};const ref=new WeakRef(scope);
   this.scopes.set(key,ref);this.collected.register(scope,{key,ref});
  }
  return scope;
 }
 private id(scope:ViewScope,key:string){return JSON.stringify([...scope.path,key]);}
 read<T>(scope:ViewScope,key:string):{value:T}|undefined {
  if(!scope.valid)return;
  const id=this.id(scope,key),entry=this.entries.get(id);if(!entry)return;
  this.entries.delete(id);this.entries.set(id,entry);
  return {value:entry.value as T};
 }
 write(scope:ViewScope,key:string,value:unknown,kind:'state'|'data'='state',bytes=stateBytes(value)){
  if(!scope.valid)return;
  const id=this.id(scope,key),previous=this.entries.get(id);
  if(previous){this.bytes-=previous.bytes;this.entries.delete(id);}
  if(bytes>this.maxBytes/4)return;
  this.entries.set(id,{scope,value,bytes,kind});this.bytes+=bytes;
  while(this.bytes>this.maxBytes||this.entries.size>this.maxEntries){
   const disposable=[...this.entries].find(([,entry])=>entry.kind==='data')??this.entries.entries().next().value;
   if(!disposable)break;
   this.entries.delete(disposable[0]);this.bytes-=disposable[1].bytes;
  }
 }
 drop(path:ViewPath){
  const matches=(candidate:ViewPath)=>path.every((part,i)=>candidate[i]===part);
  for(const [id,ref] of this.scopes){const scope=ref.deref();if(!scope||matches(scope.path)){if(scope)scope.valid=false;this.scopes.delete(id);}}
  for(const [id,entry] of this.entries)if(matches(entry.scope.path)){this.bytes-=entry.bytes;this.entries.delete(id);}
  for(const [id,request] of this.requests)if(matches(request.scope.path))this.requests.delete(id);
 }
 query<T>(scope:ViewScope,key:string,load:()=>Promise<T>):Promise<T>{
  const id=this.id(scope,key),existing=this.requests.get(id);
  if(existing?.scope===scope)return existing.pending as Promise<T>;
  const pending=Promise.resolve().then(load);this.requests.set(id,{scope,pending});
  // A closed tab's old promise must never remove a reopened tab's request.
  void pending.finally(()=>{if(this.requests.get(id)?.pending===pending)this.requests.delete(id);}).catch(()=>{});
  return pending;
 }
 get usage(){return {entries:this.entries.size,bytes:this.bytes};}
}

/** Bounded estimate, including strings; shared and cyclic values are counted once. */
export function stateBytes(value:unknown):number {
 const seen=new Set<object>();let nodes=0;const limit=1024*1024*1024;
 const size=(item:unknown,depth=0):number=>{
  if(++nodes>100000||depth>128)return limit;
  if(typeof item==='string')return Math.min(limit,item.length*2+16);
  if(!item||typeof item!=='object')return 16;
  if(seen.has(item))return 0;seen.add(item);
  let bytes=32;
  if(Array.isArray(item)){
   for(const value of item){bytes+=size(value,depth+1);if(bytes>=limit)return limit;}
  }else for(const key in item){
   if(!Object.hasOwn(item,key))continue;
   bytes+=key.length*2+size((item as Record<string,unknown>)[key],depth+1);if(bytes>=limit)return limit;
  }
  return bytes;
 };
 return size(value);
}
