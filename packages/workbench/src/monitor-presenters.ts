import {translate as t} from './localization.ts';
import {formatNumber} from './localization.ts';
import type {Json,PacketGap,ProjectConfig,ScenarioPage} from './contracts';
import {groupServer} from './project-connections.ts';

export function record(value:unknown):Record<string,unknown>{return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
export function word(value:unknown,fallback=t('monitor:model.notProvided')):string{return typeof value==='string'&&value?value:fallback;}
export function count(value:unknown):number|undefined{return typeof value==='number'&&Number.isFinite(value)&&value>=0?value:undefined;}
export type StatusTone='default'|'accent'|'success'|'warning'|'danger';
const statuses:Record<string,[string,StatusTone]>={
 passed:['passed','success'],failed:['failed','danger'],cancelled:['cancelled','default'],skipped:['skipped','default'],interrupted:['interrupted','warning'],
 running:['running','accent'],waiting:['waiting','warning'],online:['online','success'],finished:['finished','default'],
 connecting:['connecting','accent'],connected:['connected','success'],recovering:['recovering','warning'],exhausted:['exhausted','warning'],stopped:['stopped','default'],
 send:['send','accent'],receive:['receive','success'],state:['state','default'],timeout:['timeout','danger'],requestTimeout:['timeout','danger'],
 requestFailure:['requestFailure','danger'],connectionFailure:['connectionFailure','warning'],stepFailed:['stepFailed','danger'],
 sent:['sent','accent'],received:['received','success'],success:['success','success'],succeeded:['succeeded','success'],matched:['matched','success'],
 prepared:['prepared','default'],endpointReady:['endpointReady','accent'],registering:['registering','accent'],registered:['registered','success'],authenticating:['authenticating','accent'],waitingReconnect:['waitingReconnect','warning'],
 retry:['retry','warning'],reconnect:['reconnect','warning'],diagnostic:['diagnostic','warning'],duplicate:['duplicate','warning'],late:['late','warning'],unmatched:['unmatched','warning'],
};
export function statusPresentation(value:unknown):[string,StatusTone]{const key=word(value,'');const normalized=key?key[0].toLowerCase()+key.slice(1):key;const known=statuses[normalized];return known?[t(`monitor:status.${known[0]}`),known[1]]:[key||t('monitor:status.noResult'),'default'];}
export function anomalyTitle(kind:string):[string,StatusTone]{return kind.startsWith('stepFailure:')?[t('monitor:model.stepFailure',{path:kind.slice(12)||t('monitor:model.noPath')}),'danger']:statusPresentation(kind);}
export function scenarioPresentation(page:ScenarioPage){
 const progress=record(page.progress);
 const active=Array.isArray(progress.activeSteps)?progress.activeSteps.filter((step):step is string=>typeof step==='string'):[];
 return {name:word(progress.scenarioName,t('monitor:model.noScenarioName')),completed:count(progress.completedSteps),failed:count(progress.failedSteps),
  dropped:count(progress.droppedSteps)??count(page.dropped),retained:count(progress.retainedSteps),active,waiting:word(progress.waitingStep,''),
  state:progress.outcome??(progress.finished===true?'finished':active.length?'running':progress.waitingStep?'waiting':null),
  detailMissing:page.historyGap===true,available:page.total};
}
export function stepDuration(step:Record<string,unknown>):string{
 if(typeof step.startedAt!=='string'||typeof step.endedAt!=='string')return t('monitor:model.notProvided');
 const ms=Date.parse(step.endedAt)-Date.parse(step.startedAt);
 return Number.isFinite(ms)&&ms>=0?`${formatNumber(ms)} ms`:t('monitor:model.invalidTime');
}
export function stepIdentity(step:Record<string,unknown>):string{return JSON.stringify([step.stepPath??step.stepId,step.startedAt,step.endedAt,step.requestId]);}
export function metricGapPresentation(gap:PacketGap){
 const known:Record<string,[string,string,boolean]>={
  metricSamplingGap:[t('monitor:model.samplingGap'),t('monitor:model.samplingGapNote'),false],
  metricRetention:[t('monitor:model.metricRetention'),t('monitor:model.metricRetentionNote'),true],
  metricCapacity:[t('monitor:model.metricCapacity'),t('monitor:model.metricCapacityNote'),true],
  metricHostCapacity:[t('monitor:model.metricHostCapacity'),t('monitor:model.metricHostCapacityNote'),true],
 };
 const [title,description,normal]=known[gap.reason]??[t('monitor:model.metricGap'),t('monitor:model.hostStatus',{reason:gap.reason}),false];
 return {title,description,normal};
}
export function evidenceGap(reason:string):string{
 const reasons:Record<string,string>={anomalyRetention:t('monitor:evidence.retention'),hostBudget:t('monitor:evidence.hostBudget'),anomalyBeforeEviction:t('monitor:evidence.beforeEviction'),anomalyWindowCapacity:t('monitor:evidence.windowCapacity'),anomalyMemoryBudget:t('monitor:evidence.memory'),corruptSegment:t('monitor:evidence.corrupt'),missingOrInvalidSegment:t('monitor:evidence.missing'),retention:t('monitor:evidence.recordRetention')};
 return reasons[reason]??t('monitor:evidence.unavailable',{reason:reason});
}
export const metricFields=[
 ['sentMessages',()=>t('monitor:metrics.sentMessages'),'accent'],['receivedMessages',()=>t('monitor:metrics.receivedMessages'),'accent'],['successfulOperations',()=>t('monitor:metrics.successfulOperations'),'success'],
 ['failedOperations',()=>t('monitor:metrics.failedOperations'),'danger'],['timedOutOperations',()=>t('monitor:metrics.timedOutOperations'),'danger'],['decodeErrors',()=>t('monitor:metrics.decodeErrors'),'danger'],
 ['retries',()=>t('monitor:metrics.retries'),'warning'],['confirmedPositionPoints',()=>t('monitor:metrics.confirmedPositionPoints'),'success'],
] as const;
export function metricValue(counts:unknown,key:string):number|undefined{return count(record(counts)[key]);}

export function frozenGroups(config:ProjectConfig){
 return config.profile.groups.map((group,index)=>({
  key:String(index),name:group.name||t('monitor:model.groupName',{index:index+1}),version:group.version,count:group.count,start:group.range.start,end:group.range.end,
  server:groupServer(config,index),scenario:group.scenario??config.profile.scenario??t('monitor:model.notConfigured'),
 }));
}
export type ManualTemplate='heartbeat'|'position'|'batchLocation';
export interface PositionDraft {latitude:string;longitude:string;speed:string;altitude:string;direction:string}
export const initialPosition:PositionDraft={latitude:'31.2304',longitude:'121.4737',speed:'12.3',altitude:'10',direction:'90'};
export function manualTemplate(kind:ManualTemplate,fields:PositionDraft,now:Date=new Date()):Json{
 if(kind==='heartbeat')return {type:'heartbeat'};
 function scaled(key:keyof PositionDraft,label:string,scale:number,max:number){
  const source=fields[key].trim();const number=source===''?NaN:Number(source);const encoded=Math.round(number*scale);
  if(!Number.isFinite(number)||number<0||number>max||!Number.isSafeInteger(encoded)||Math.abs(encoded-number*scale)>Number.EPSILON*Math.max(1,Math.abs(encoded))*2)throw new Error(t('monitor:manual.outOfRange',{label:label}));
  return encoded;
 }
 const position={alarm:0,status:3,latitude:scaled('latitude',t('monitor:manual.latitudeRange'),1e6,90),longitude:scaled('longitude',t('monitor:manual.longitudeRange'),1e6,180),
  speed:scaled('speed',t('monitor:manual.speedRange'),10,6553.5),altitude:scaled('altitude',t('monitor:manual.altitudeRange'),1,65535),direction:scaled('direction',t('monitor:manual.directionRange'),1,359),
  time:{year:now.getFullYear(),month:now.getMonth()+1,day:now.getDate(),hour:now.getHours(),minute:now.getMinutes(),second:now.getSeconds()},extras:[]};
 return kind==='position'?{type:kind,data:position}:{type:kind,data:{kind:'normal',records:[position]}};
}
export function manualDraft(source:string){
 try{const value:Json=JSON.parse(source);const body=record(value);return {value,type:word(body.type,''),error:typeof body.type==='string'?null:t('monitor:manual.bodyType')};}
 catch{return {value:null,type:'',error:t('monitor:manual.incompleteJson')};}
}
