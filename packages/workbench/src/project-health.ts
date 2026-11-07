import type {RunHealth} from './contracts';

export const runLifecycleLabels={accepted:'已接受，准备中',running:'运行中',stopping:'停止中',finished:'已结束'};
export const recordingOnlyHealth=(health:RunHealth)=>health.state==='degraded'&&health.reasons.length>0&&health.reasons.every(reason=>reason==='observation queue overflow'||reason==='packet persistence failure');
export const runHealthLabel=(health:RunHealth)=>health.state==='degraded'?recordingOnlyHealth(health)?'记录不完整':'有异常记录':'暂无异常记录';

export interface RunHealthNotice {key:string;title:string;description:string}
function record(value:unknown):Record<string,unknown>{return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function count(value:unknown):number|undefined{return typeof value==='number'&&Number.isFinite(value)&&value>=0?value:undefined;}
function amount(value:number|undefined,unit:string){return value===undefined?'':` ${value.toLocaleString('zh-CN')} ${unit}`;}

/** Use execution counters only; retained anomaly pages are incomplete evidence. */
export function runHealthNotices(health:RunHealth,snapshot?:unknown):RunHealthNotice[]{
 const state=record(snapshot),traffic=record(record(record(state.metrics).total).traffic);
 const scenes=Object.values(record(state.scenarios)).map(record);
 const failedSteps=scenes.length&&scenes.every(scene=>count(scene.failedSteps)!==undefined)?scenes.reduce((total,scene)=>total+(count(scene.failedSteps)??0),0):undefined;
 return [...new Set(health.reasons)].map(key=>{
  switch(key){
   case 'request timeout':return {key,title:`请求超时${amount(count(traffic.timedOutOperations),'次')}`,description:'请求未在规定时间内等到应答。累计次数在连接恢复后仍会保留。'};
   case 'observation queue overflow':return {key,title:`收发记录未保存${amount(count(health.droppedObservations),'条')}`,description:'内部采集或保存队列未能接收全部记录，历史详情可能不完整。此数量不代表网络丢包或协议交互失败，分项状态见“保留与落盘”。'};
   case 'scenario failure':return {key,title:failedSteps?`场景失败步骤${amount(failedSteps,'个')}`:'终端 / 场景失败记录',description:'终端或场景步骤出现过失败，例如连接失败、应答超时或断言失败。请求超时与场景失败可能来自同一事件，不应相加。'};
   case 'waitingReconnect':return {key,title:'终端等待重连',description:'执行端报告有终端处于等待重连状态，当前数量见终端状态。'};
   case 'failed':return {key,title:'终端失败',description:'执行端报告有终端处于失败状态，具体错误见终端列表和异常上下文。'};
   case 'workspace persistence failure':return {key,title:'工作区保存异常记录',description:'工作区持久化报告过错误，详细状态见“保留与落盘”。'};
   case 'packet persistence failure':return {key,title:'收发记录保存错误',description:'保存收发记录时报告过错误，历史详情可能不可用；不据此判定协议收发失败。详细状态见“保留与落盘”。'};
   case 'run failed':return {key,title:'运行失败',description:'本次运行以失败结束，具体原因见运行报告。'};
   case 'host interrupted':return {key,title:'执行宿主中断',description:'执行宿主曾中断，本运行段未正常完成；恢复后会创建新的运行段。'};
   default:return {key,title:key.startsWith('persistence:')?'运行数据保存异常':'其他运行告警',description:key};
  }
 });
}

/** Current connection state must never be inferred from cumulative failures. */
export function terminalConnectionSummary(snapshot:unknown){
 const terminals=record(snapshot).terminals;
 if(!Array.isArray(terminals)||!terminals.length)return null;
 const states=terminals.map(terminal=>record(terminal).state);
 const online=states.filter(state=>state==='online').length;
 const reconnecting=states.filter(state=>state==='waitingReconnect'||state==='reconnecting').length;
 const failed=states.filter(state=>state==='failed').length;
 return {total:states.length,online,reconnecting,failed,other:states.length-online-reconnecting-failed};
}
