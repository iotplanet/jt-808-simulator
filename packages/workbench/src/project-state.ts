import type {ProjectConfig,ProjectDetails,ProjectSummary,RunGroupSummary} from './contracts.ts';
import type {ProjectAdapter,ProjectSelection,StartProjects,StopProjects} from './project-contracts.ts';
import {requestId} from './project-adapters.ts';
import {HostError,hostError} from './contracts.ts';
export const initialProject:ProjectConfig={
 serverDefaults:{host:'127.0.0.1',tcpPort:3927,udpPort:3721},
 profile:{formatVersion:1,server:{transport:'tcp',host:'127.0.0.1',port:3927},scenario:'builtin:register-location',duration:'60s',rampUp:'1s',groups:[{name:'2011 TCP',version:'2011',range:{start:'013800000001',end:'013800000030'},count:30,server:{transport:'tcp'}},{name:'2013 UDP',version:'2013',range:{start:'013900000001',end:'013900000030'},count:30,server:{transport:'udp'}},{name:'2019 TCP',version:'2019',range:{start:'00000000015800000001',end:'00000000015800000040'},count:40,server:{transport:'tcp'}}]},
 resources:{},execution:{duration:{mode:'finite',duration:'60s'},reconnect:{mode:'finite',attempts:3},failure:'continue',recovery:{source:'builtin'}},
 retention:{recentSeconds:86400,recentBytes:268435456,anomalyBeforeSeconds:30,anomalyAfterSeconds:30,anomalyBytes:67108864,metricBucketSeconds:60,metricRetentionSeconds:2592000,historyRuns:1000},
};
export interface ProjectDraft {baseRevision:number;name:string;description:string;config:ProjectConfig;dirty:boolean;editorText?:Record<string,string>;editorErrors?:Record<string,string>;resourceDraft?:{name:string;content:string}}
export function draftOf(details:ProjectDetails):ProjectDraft {return {baseRevision:details.revision.revision,name:details.summary.name,description:details.summary.description,config:structuredClone(details.revision.config),dirty:false};}
export function selections(projects:ProjectSummary[],ids:string[]):ProjectSelection[]{return ids.map(id=>{const project=projects.find(p=>p.id===id);if(!project)throw new HostError({category:'configuration',code:'project.selectionUnavailable',message:'Project is not in the current account list; refresh and retry.'});return {projectId:id,revision:project.revision};});}
export interface ProjectControlReceipt {operation:'start'|'stop';group:RunGroupSummary}
/** Attribute a response to its actual members, including retries of an older request. */
export function recordProjectControl(previous:Record<string,ProjectControlReceipt>,operation:ProjectControlReceipt['operation'],group:RunGroupSummary):Record<string,ProjectControlReceipt>{
 const next={...previous};const receipt={operation,group};
 for(const member of group.members)next[member.projectId]=receipt;
 return next;
}
// An unknown result keeps the exact intent, including epoch and revisions. It
// must never be silently updated to the latest draft or a different session.
export class ProjectControls {
 readonly scope:string;
 private value:{operation:'projectsStart';input:StartProjects}|{operation:'projectsStop';input:StopProjects}|null=null;
 private storage:Pick<Storage,'getItem'|'setItem'|'removeItem'>|undefined;
 get pending(){return this.value;}
 set pending(value:typeof this.value){this.value=value;try{if(value)this.storage?.setItem(`jt808.project-intent.${this.scope}`,JSON.stringify(value));else this.storage?.removeItem(`jt808.project-intent.${this.scope}`);}catch{/* Keep the in-memory intent if device storage is disabled. */}}
 constructor(scope:string,storage?:Pick<Storage,'getItem'|'setItem'|'removeItem'>){
  this.scope=scope;try{this.storage=storage??globalThis.sessionStorage;const raw=this.storage?.getItem(`jt808.project-intent.${scope}`);if(raw){const intent=JSON.parse(raw);if(['projectsStart','projectsStop'].includes(intent.operation)&&typeof intent.input?.requestId==='string'&&typeof intent.input?.controlEpoch==='string')this.value=intent;}}catch{/* Invalid local cache cannot create a command. */}
 }
 private failed(error:unknown):never{if(!['network','io','interrupted'].includes(hostError(error).detail.category))this.pending=null;throw error;}
 async start(adapter:ProjectAdapter,projects:ProjectSelection[],epoch:string){
  if(adapter.scope!==this.scope)throw new HostError({category:'interrupted',code:'session.changed',message:'启动意图不属于当前会话。'});
  if(this.pending&&this.pending.operation!=='projectsStart')throw new HostError({category:'conflict',code:'control.pending',message:'请先重试或放弃上一次控制意图。'});
  const input=this.pending?.input as StartProjects|undefined??{controlEpoch:epoch,requestId:requestId(),projects:structuredClone(projects)};
  this.pending={operation:'projectsStart',input};try{const result=await adapter.call('projectsStart',input);this.pending=null;return result;}catch(error){return this.failed(error);}
 }
 async stop(adapter:ProjectAdapter,projectIds:string[],epoch:string){
  if(adapter.scope!==this.scope)throw new HostError({category:'interrupted',code:'session.changed',message:'停止意图不属于当前会话。'});
  if(this.pending&&this.pending.operation!=='projectsStop')throw new HostError({category:'conflict',code:'control.pending',message:'请先重试或放弃上一次控制意图。'});
  const input=this.pending?.input as StopProjects|undefined??{controlEpoch:epoch,requestId:requestId(),projectIds:[...projectIds]};
  this.pending={operation:'projectsStop',input};try{const result=await adapter.call('projectsStop',input);this.pending=null;return result;}catch(error){return this.failed(error);}
 }
}
