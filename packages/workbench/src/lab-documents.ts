import type {FrameDiagnosis,LabNode,LabSource,ProjectOperations} from './project-contracts.ts';
import {selectedTarget,type CheckPlan,type PacketHint,type PacketHints,type LabTarget} from './lab-packets.ts';
import {stateBytes,type ViewStateStore} from './view-state-store.ts';

export type LabResult=ProjectOperations['labInspect']['output'];
type Diagnose=(source:LabSource,error:unknown)=>Promise<FrameDiagnosis|null>;
export const maxLabBytes=1024*1024;
export const maxLabTabs=16;
export function dirty(doc:LabDocument){
 return !doc.baseline||doc.source.text!==doc.baseline.text||doc.source.version!==doc.baseline.version;
}

export interface PinnedResult {
 readonly id:number;
 readonly source:LabSource;
 readonly lines?:number[];
 readonly revision:number;
 readonly result?:LabResult;
 readonly diagnosis?:FrameDiagnosis;
 readonly error?:string;
 readonly bytes:number;
}

// Pinned payloads must survive ordinary view-cache eviction. Limit the total
// retained across the whole session, including the original inspection input.
export const maxPinnedResults=8;
const maxPinnedBytes=16*1024*1024;
const budgets=new WeakMap<ViewStateStore,{count:number;bytes:number}>();

export class LabDocument {
 key:string;
 name:string;
 source:LabSource;
 baseline?:LabSource;
 entry?:LabNode;
 saving=false;
 pending=false;
 checking=false;
 report?:{hints:PacketHints;issues:number[];section:boolean};
 checkError?:string;
 private queued?:LabTarget;
 revision=0;
 target?:LabTarget;
 private running?:Promise<void>;
 error?:string;
 libraryError?:string;
 diagnosis?:FrameDiagnosis;
 state:'initial'|'current'|'stale'='initial';
 readonly pins:PinnedResult[]=[];
 selectedPin?:PinnedResult;
 private budget;
 liveId=1;
 private generation=0;
 private cache:ViewStateStore;
 private scope;
 constructor(store:ViewStateStore,key:string,name:string,source:LabSource,entry?:LabNode,modified=false){
  this.cache=store;this.key=key;this.name=name;this.source=source;
  this.entry=entry;this.baseline=modified?undefined:source;
  this.scope=store.scope(['lab',key]);
  this.budget=budgets.get(store)??{count:0,bytes:0};
  budgets.set(store,this.budget);
 }
 get active(){return this.scope.valid;}
 get result(){return this.cache.read<LabResult>(this.scope,'result')?.value;}
 get canPin(){
  return this.active&&!this.pending&&!this.selectedPin&&
   (!!this.diagnosis||this.state==='current'&&!!this.result);
 }
 pin(){
  if(!this.canPin)return;
  const snapshot={id:this.liveId,source:this.target?.source??this.source,lines:this.target?.lines,revision:this.revision,result:this.diagnosis?undefined:this.result,diagnosis:this.diagnosis,error:this.error};
  const bytes=stateBytes(snapshot);
  if(this.budget.count>=maxPinnedResults||this.budget.bytes+bytes>maxPinnedBytes)return 'full';
  this.budget.count++;this.budget.bytes+=bytes;
  this.selectedPin={...snapshot,bytes};
  this.pins.push(this.selectedPin);
  // Promote the existing view in place, keeping its field and byte selection.
  this.liveId++;
  this.cache.write(this.scope,'result',undefined,'data');
  this.state='initial';this.target=undefined;this.diagnosis=undefined;this.error=undefined;
 }
 removePin(pin:PinnedResult){
  const index=this.pins.indexOf(pin);
  if(index<0)return;
  this.pins.splice(index,1);
  this.budget.count--;this.budget.bytes-=pin.bytes;
  this.cache.drop([...this.scope.path,'result:'+pin.id]);
  if(this.selectedPin===pin)this.selectedPin=this.hasLive?undefined:this.pins[index]??this.pins[index-1];
 }
 get hasLive(){return this.state!=='initial'||this.pending;}
 edit(change:Partial<Pick<LabSource,'text'|'version'>>){
  this.source={...this.source,...change};
  this.report=undefined;this.checkError=undefined;
  this.generation++;this.revision++;this.queued=undefined;this.target=undefined;
  this.error=undefined;this.libraryError=undefined;
  this.diagnosis=undefined;
  if(this.state==='current')this.state='stale';
 }
 saved(entry:LabNode,snapshot:LabSource){
  this.name=entry.name;this.entry=entry;this.baseline=snapshot;
 }
 close(){
  for(const pin of [...this.pins])this.removePin(pin);
  this.cache.drop(this.scope.path);
 }
 async check(plan:CheckPlan,section:boolean,request:(rows:LabSource[])=>Promise<ProjectOperations['labCheck']['output']>,failure:(e:unknown)=>string){
  if(!this.active||this.checking)return;
  const revision=this.revision;
  this.checking=true;this.report=undefined;this.checkError=undefined;
  try{
   const summaries=plan.rows.length?await request(plan.rows):[];
   if(!this.active||this.revision!==revision)return;
   const hints=new Map<number,PacketHint>();
   for(const line of plan.invalid)hints.set(line,{error:'badVersion'});
   summaries.forEach((value,i)=>hints.set(plan.lines[i],{...value,version:plan.rows[i].version}));
   const issues=[...hints].filter(([,v])=>v.error).map(([line])=>line).sort((a,b)=>a-b);
   this.report={hints,issues,section};
  }catch(error){
   if(this.active&&this.revision===revision)this.checkError=failure(error);
  }finally{this.checking=false;}
 }
 async inspect(request:(source:LabSource,target:LabTarget)=>Promise<LabResult>,failure:(error:unknown,target:LabTarget)=>string,diagnose?:Diagnose,target:LabTarget={source:this.source}){
  if(!this.active)return;
  this.selectedPin=undefined;
  if(this.pending){this.queued=target;this.generation++;return this.running;}
  this.running=this.execute(target,request,failure,diagnose);
  return this.running;
 }
 private resetSelection(){
  const scope=this.cache.scope([...this.scope.path,'result:'+this.liveId]);
  for(const key of ['hex-cursor','field','frame']){
   if(this.cache.read(scope,key))this.cache.write(scope,key,key==='frame'?0:undefined);
  }
 }
 private async execute(target:LabTarget,request:(source:LabSource,target:LabTarget)=>Promise<LabResult>,failure:(error:unknown,target:LabTarget)=>string,diagnose?:Diagnose){
  const stamp=++this.generation;
  this.cache.drop([...this.scope.path,'result:'+this.liveId,'report']);
  this.pending=true;this.error=undefined;this.diagnosis=undefined;
  try{
   const value=await request(target.source,target);
   if(!this.active||stamp!==this.generation)return;
   this.target=selectedTarget(target,value.rows);
   this.resetSelection();
   this.cache.write(this.scope,'result',value,'data');
   this.state='current';
  }catch(error){
   if(!this.active||stamp!==this.generation)return;
   this.target=target;
   this.cache.write(this.scope,'result',undefined,'data');
   this.error=failure(error,target);
   this.state='stale';
   if(diagnose&&target.source.format==='hex'&&target.group===undefined){
    const report=await diagnose(target.source,error);
    if(this.active&&stamp===this.generation&&report)this.diagnosis=report;
   }
  }finally{
   this.pending=false;
   if(this.queued&&this.active){
    const next=this.queued;this.queued=undefined;
    await this.execute(next,request,failure,diagnose);
   }
  }
 }
}
