import {HostError,hostError} from './contracts.ts';
import type {Json,SimulatorError} from './contracts.ts';
import type {ProjectAdapter,ProjectOperations} from './project-contracts.ts';

export interface InteractionState {pending:boolean;result?:Json;error?:string;diagnostic?:SimulatorError}
const empty:InteractionState={pending:false};
/** Account adapter owns a bounded cache; mounted views subscribe without owning execution. */
export class ManualInteractions {
 private entries=new Map<string,InteractionState>();
 private listeners=new Set<()=>void>();
 private adapter:Pick<ProjectAdapter,'call'>;
 constructor(adapter:Pick<ProjectAdapter,'call'>){this.adapter=adapter;}
 key(runId:string,terminalId:string){return JSON.stringify([runId,terminalId]);}
 read=(key:string)=>this.entries.get(key)??empty;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
 private publish(key:string,value:InteractionState){this.entries.delete(key);this.entries.set(key,value);for(const listener of this.listeners)listener();}
 async send(input:ProjectOperations['runInteract']['input']){
  const key=this.key(input.runId,input.terminalId);
  if(this.read(key).pending)return;
  // Never evict in-flight requests. A caller cannot accumulate an unbounded queue.
  if([...this.entries.values()].filter(entry=>entry.pending).length>=16)throw new HostError({category:'conflict',code:'interaction.busy',message:'Too many manual interactions are pending; wait and retry.'});
  if(!this.entries.has(key)&&this.entries.size>=32){const oldest=[...this.entries].find(([,entry])=>!entry.pending);if(oldest)this.entries.delete(oldest[0]);}
  this.publish(key,{pending:true});
  try{const result=await this.adapter.call('runInteract',input);this.publish(key,{pending:false,result});}
  catch(error){const diagnostic=hostError(error).detail;this.publish(key,{pending:false,error:diagnostic.message,diagnostic});}
 }
}
const caches=new WeakMap<ProjectAdapter,ManualInteractions>();
export function manualInteractions(adapter:ProjectAdapter){let cache=caches.get(adapter);if(!cache){cache=new ManualInteractions(adapter);caches.set(adapter,cache);}return cache;}
