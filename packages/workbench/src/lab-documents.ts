import type {FrameDiagnosis,LabNode,LabSource,ProjectOperations} from './project-contracts.ts';
import type {ViewStateStore} from './view-state-store.ts';

export type LabResult=ProjectOperations['labInspect']['output'];
type Diagnose=(source:LabSource,error:unknown)=>Promise<FrameDiagnosis|null>;
export const maxLabBytes=1024*1024;
export const maxLabTabs=16;
export function dirty(doc:LabDocument){
 return !doc.baseline||doc.source.text!==doc.baseline.text||doc.source.version!==doc.baseline.version;
}

export class LabDocument {
 key:string;
 name:string;
 source:LabSource;
 baseline?:LabSource;
 entry?:LabNode;
 saving=false;
 pending=false;
 private queued=false;
 private running?:Promise<void>;
 error?:string;
 diagnosis?:FrameDiagnosis;
 state:'initial'|'current'|'stale'='initial';
 private generation=0;
 private cache:ViewStateStore;
 private scope;
 constructor(store:ViewStateStore,key:string,name:string,source:LabSource,entry?:LabNode,modified=false){
  this.cache=store;this.key=key;this.name=name;this.source=source;
  this.entry=entry;this.baseline=modified?undefined:source;
  this.scope=store.scope(['lab',key]);
 }
 get active(){return this.scope.valid;}
 get result(){return this.cache.read<LabResult>(this.scope,'result')?.value;}
 edit(change:Partial<Pick<LabSource,'text'|'version'>>){
  this.source={...this.source,...change};
  this.generation++;this.queued=false;
  this.error=undefined;
  this.diagnosis=undefined;
  if(this.state==='current')this.state='stale';
 }
 saved(entry:LabNode,snapshot:LabSource){
  this.name=entry.name;this.entry=entry;this.baseline=snapshot;
 }
 close(){this.cache.drop(this.scope.path);}
 async inspect(request:(source:LabSource)=>Promise<LabResult>,failure:(error:unknown)=>string,diagnose?:Diagnose){
  if(!this.active)return;
  if(this.pending){this.queued=true;this.generation++;return this.running;}
  this.running=this.execute(request,failure,diagnose);
  return this.running;
 }
 private async execute(request:(source:LabSource)=>Promise<LabResult>,failure:(error:unknown)=>string,diagnose?:Diagnose){
  const stamp=++this.generation;
  this.pending=true;this.error=undefined;this.diagnosis=undefined;
  try{
   const value=await request(this.source);
   if(!this.active||stamp!==this.generation)return;
   if(this.cache.read(this.scope,'hex-cursor'))this.cache.write(this.scope,'hex-cursor',undefined);
   if(this.cache.read(this.scope,'field'))this.cache.write(this.scope,'field',undefined);
   if(this.cache.read(this.scope,'frame'))this.cache.write(this.scope,'frame',0);
   this.cache.write(this.scope,'result',value,'data');
   this.state='current';
  }catch(error){
   if(!this.active||stamp!==this.generation)return;
   this.error=failure(error);
   this.state='stale';
   if(diagnose&&this.source.format==='hex'){
    const report=await diagnose(this.source,error);
    if(this.active&&stamp===this.generation&&report)this.diagnosis=report;
   }
  }finally{
   this.pending=false;
   if(this.queued&&this.active){
    this.queued=false;
    await this.inspect(request,failure,diagnose);
   }
  }
 }
}
