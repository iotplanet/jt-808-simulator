import type {Json,PacketGap,ProjectConfig,ScenarioPage} from './contracts';
import {groupServer} from './project-connections.ts';

export function record(value:unknown):Record<string,unknown>{return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
export function word(value:unknown,fallback='未提供'):string{return typeof value==='string'&&value?value:fallback;}
export function count(value:unknown):number|undefined{return typeof value==='number'&&Number.isFinite(value)&&value>=0?value:undefined;}
export type StatusTone='default'|'accent'|'success'|'warning'|'danger';
const statuses:Record<string,[string,StatusTone]>={
 passed:['通过','success'],failed:['失败','danger'],cancelled:['已取消','default'],skipped:['已跳过','default'],interrupted:['已中断','warning'],
 running:['运行中','accent'],waiting:['等待手动推进','warning'],online:['在线','success'],finished:['已结束','default'],
 connecting:['连接中','accent'],connected:['已连接','success'],recovering:['正在恢复','warning'],exhausted:['重试已耗尽','warning'],stopped:['已停止','default'],
 send:['发送','accent'],receive:['接收','success'],state:['状态变化','default'],timeout:['请求超时','danger'],requestTimeout:['请求超时','danger'],
 requestFailure:['请求失败','danger'],connectionFailure:['连接异常 / 重连','warning'],stepFailed:['步骤失败','danger'],
 sent:['已发送','accent'],received:['已接收','success'],success:['操作成功','success'],succeeded:['成功','success'],matched:['已匹配应答','success'],
 prepared:['已准备','default'],endpointReady:['端点就绪','accent'],registering:['正在注册','accent'],registered:['已注册','success'],authenticating:['正在鉴权','accent'],waitingReconnect:['等待重连','warning'],
 retry:['请求重试','warning'],reconnect:['计划重连','warning'],diagnostic:['诊断信息','warning'],duplicate:['重复应答','warning'],late:['迟到应答','warning'],unmatched:['未匹配应答','warning'],
};
export function statusPresentation(value:unknown):[string,StatusTone]{const key=word(value,'');const normalized=key?key[0].toLowerCase()+key.slice(1):key;return statuses[normalized]??[key||'尚无结果','default'];}
export function anomalyTitle(kind:string):[string,StatusTone]{return kind.startsWith('stepFailure:')?[`步骤失败 · ${kind.slice(12)||'未提供路径'}`,'danger']:statusPresentation(kind);}
export function scenarioPresentation(page:ScenarioPage){
 const progress=record(page.progress);
 const active=Array.isArray(progress.activeSteps)?progress.activeSteps.filter((step):step is string=>typeof step==='string'):[];
 return {name:word(progress.scenarioName,'未提供场景名称'),completed:count(progress.completedSteps),failed:count(progress.failedSteps),
  dropped:count(progress.droppedSteps)??count(page.dropped),retained:count(progress.retainedSteps),active,waiting:word(progress.waitingStep,''),
  state:progress.outcome??(progress.finished===true?'finished':active.length?'running':progress.waitingStep?'waiting':null),
  detailMissing:page.historyGap===true,available:page.total};
}
export function stepDuration(step:Record<string,unknown>):string{
 if(typeof step.startedAt!=='string'||typeof step.endedAt!=='string')return '未提供';
 const ms=Date.parse(step.endedAt)-Date.parse(step.startedAt);
 return Number.isFinite(ms)&&ms>=0?`${ms.toLocaleString('zh-CN')} ms`:'时间不可用';
}
export function stepIdentity(step:Record<string,unknown>):string{return JSON.stringify([step.stepPath??step.stepId,step.startedAt,step.endedAt,step.requestId]);}
export function metricGapPresentation(gap:PacketGap){
 const known:Record<string,[string,string,boolean]>={
  metricSamplingGap:['采样曾中断','该时段缺少细粒度采样，后续差量不能还原中断期间的逐桶分布。',false],
  metricRetention:['早期指标已按保存期限清理','属于正常保留策略，累计计数继续保留。',true],
  metricCapacity:['早期指标已按明细容量清理','达到运行指标明细行数上限，累计计数继续保留。',true],
  metricHostCapacity:['早期指标已按执行端容量清理','达到执行端指标明细行数上限，累计计数继续保留。',true],
 };
 const [title,description,normal]=known[gap.reason]??['部分指标明细不可用',`执行端返回状态：${gap.reason}。`,false];
 return {title,description,normal};
}
export function evidenceGap(reason:string):string{
 const reasons:Record<string,string>={anomalyRetention:'异常证据已按保留策略清理',hostBudget:'证据已按执行端容量上限清理',anomalyBeforeEviction:'部分异常前文未保留',anomalyWindowCapacity:'异常窗口已达到数量上限',anomalyMemoryBudget:'异常证据已达到内存上限',corruptSegment:'记录未通过完整性校验',missingOrInvalidSegment:'记录文件缺失或无效',retention:'记录已按保留策略清理'};
 return reasons[reason]??`证据不可用（${reason}）`;
}
export const metricFields=[
 ['sentMessages','发送消息','accent'],['receivedMessages','接收消息','accent'],['successfulOperations','成功操作','success'],
 ['failedOperations','失败操作','danger'],['timedOutOperations','超时操作','danger'],['decodeErrors','解码错误','danger'],
 ['retries','重试','warning'],['confirmedPositionPoints','确认位置点','success'],
] as const;
export function metricValue(counts:unknown,key:string):number|undefined{return count(record(counts)[key]);}

export function frozenGroups(config:ProjectConfig){
 return config.profile.groups.map((group,index)=>({
  key:String(index),name:group.name||`分组 ${index+1}`,version:group.version,count:group.count,start:group.range.start,end:group.range.end,
  server:groupServer(config,index),scenario:group.scenario??config.profile.scenario??'未配置',
 }));
}
export function sessionPresentation(response:unknown){
 const envelope=record(response);const original=envelope.original;
 const body=record(original);const data=record(body.data);
 const rows=Array.isArray(original)?original:Array.isArray(body.records)?body.records:Array.isArray(data.records)?data.records:null;
 return {recognized:rows!==null,rows:(rows??[]).map(record),total:count(body.total)??count(data.total),queriedAt:envelope.queriedAt};
}
export type ManualTemplate='heartbeat'|'position'|'batchLocation';
export interface PositionDraft {latitude:string;longitude:string;speed:string;altitude:string;direction:string}
export const initialPosition:PositionDraft={latitude:'31.2304',longitude:'121.4737',speed:'12.3',altitude:'10',direction:'90'};
export function manualTemplate(kind:ManualTemplate,fields:PositionDraft,now:Date=new Date()):Json{
 if(kind==='heartbeat')return {type:'heartbeat'};
 function scaled(key:keyof PositionDraft,label:string,scale:number,max:number){
  const source=fields[key].trim();const number=source===''?NaN:Number(source);const encoded=Math.round(number*scale);
  if(!Number.isFinite(number)||number<0||number>max||!Number.isSafeInteger(encoded)||Math.abs(encoded-number*scale)>Number.EPSILON*Math.max(1,Math.abs(encoded))*2)throw new Error(`${label}超出范围或精度。`);
  return encoded;
 }
 const position={alarm:0,status:3,latitude:scaled('latitude','北纬（0～90°，最多 6 位小数）',1e6,90),longitude:scaled('longitude','东经（0～180°，最多 6 位小数）',1e6,180),
  speed:scaled('speed','速度（0～6553.5 km/h，最多 1 位小数）',10,6553.5),altitude:scaled('altitude','海拔（0～65535 m，整数）',1,65535),direction:scaled('direction','方向（0～359°，整数）',1,359),
  time:{year:now.getFullYear(),month:now.getMonth()+1,day:now.getDate(),hour:now.getHours(),minute:now.getMinutes(),second:now.getSeconds()},extras:[]};
 return kind==='position'?{type:kind,data:position}:{type:kind,data:{kind:'normal',records:[position]}};
}
export function manualDraft(source:string){
 try{const value:Json=JSON.parse(source);const body=record(value);return {value,type:word(body.type,''),error:typeof body.type==='string'?null:'报文正文需要包含 type 字段。'};}
 catch{return {value:null,type:'',error:'草稿尚不是完整 JSON，请切换到“原始 JSON”继续编辑。'};}
}
