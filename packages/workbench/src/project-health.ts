import {translate as t} from './localization.ts';
import {formatNumber} from './localization.ts';
import type {RunHealth} from './contracts';

export const runLifecycleLabels={get accepted(){return t('monitor:lifecycle.accepted');},get running(){return t('shell:states.running');},get stopping(){return t('shell:states.stopping');},get finished(){return t('shell:states.finished');}};
export const recordingOnlyHealth=(health:RunHealth)=>health.state==='degraded'&&health.reasons.length>0&&health.reasons.every(reason=>reason==='observation queue overflow'||reason==='packet persistence failure');
export const runHealthLabel=(health:RunHealth)=>health.state==='degraded'?recordingOnlyHealth(health)?t('monitor:health.recordingIncomplete'):t('monitor:health.hasIssues'):t('monitor:health.noIssues');

export interface RunHealthNotice {key:string;title:string;description:string}
function record(value:unknown):Record<string,unknown>{return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function count(value:unknown):number|undefined{return typeof value==='number'&&Number.isFinite(value)&&value>=0?value:undefined;}

/** Use execution counters only; retained anomaly pages are incomplete evidence. */
export function runHealthNotices(health:RunHealth,snapshot?:unknown):RunHealthNotice[]{
 const state=record(snapshot),traffic=record(record(record(state.metrics).total).traffic);
 const scenes=Object.values(record(state.scenarios)).map(record);
 const failedSteps=count(record(state.scenarioSummary).failedSteps)??(scenes.length&&scenes.every(scene=>count(scene.failedSteps)!==undefined)?scenes.reduce((total,scene)=>total+(count(scene.failedSteps)??0),0):undefined);
 return [...new Set(health.reasons)].map(key=>{
  switch(key){
   case 'request timeout':return {key,title:count(traffic.timedOutOperations)===undefined?t('monitor:health.timeouts',{amount:''}):t('monitor:health.timeoutCount',{value:formatNumber(count(traffic.timedOutOperations)!)}),description:t('monitor:health.timeoutHint')};
   case 'observation queue overflow':return {key,title:count(health.droppedObservations)===undefined?t('monitor:health.unsavedRecords',{amount:''}):t('monitor:health.recordCount',{value:formatNumber(count(health.droppedObservations)!)}),description:t('monitor:health.recordingHint')};
   case 'scenario failure':return {key,title:failedSteps?t('monitor:health.failedStepCount',{value:formatNumber(failedSteps)}):t('monitor:health.scenarioIssues'),description:t('monitor:health.scenarioHint')};
   case 'waitingReconnect':return {key,title:t('monitor:health.waitReconnect'),description:t('monitor:health.waitReconnectHint')};
   case 'failed':return {key,title:t('monitor:health.terminalFailed'),description:t('monitor:health.terminalFailedHint')};
   case 'workspace persistence failure':return {key,title:t('monitor:health.workspacePersistence'),description:t('monitor:health.workspacePersistenceHint')};
   case 'packet persistence failure':return {key,title:t('monitor:health.packetPersistence'),description:t('monitor:health.packetPersistenceHint')};
   case 'run failed':return {key,title:t('monitor:health.runFailed'),description:t('monitor:health.runFailedHint')};
   case 'host interrupted':return {key,title:t('monitor:health.interrupted'),description:t('monitor:health.interruptedHint')};
   default:return {key,title:key.startsWith('persistence:')?t('monitor:health.persistence'):t('monitor:health.other'),description:key};
  }
 });
}

/** Current connection state must never be inferred from cumulative failures. */
export function terminalConnectionSummary(snapshot:unknown){
 const summary=record(record(snapshot).terminalSummary);
 if(['total','online','reconnecting','failed','other'].every(key=>count(summary[key])!==undefined))return {total:Number(summary.total),online:Number(summary.online),reconnecting:Number(summary.reconnecting),failed:Number(summary.failed),other:Number(summary.other)};
 const terminals=record(snapshot).terminals;
 if(!Array.isArray(terminals)||!terminals.length)return null;
 const states=terminals.map(terminal=>record(terminal).state);
 const online=states.filter(state=>state==='online').length;
 const reconnecting=states.filter(state=>state==='waitingReconnect'||state==='reconnecting').length;
 const failed=states.filter(state=>state==='failed').length;
 return {total:states.length,online,reconnecting,failed,other:states.length-online-reconnecting-failed};
}
