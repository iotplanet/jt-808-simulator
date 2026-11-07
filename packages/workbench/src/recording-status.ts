import type {PacketGap,PacketPersistenceHealth} from './contracts';
import {formatDateTime as recordingTime} from './display-time.ts';
export {formatDateTime as recordingTime} from './display-time.ts';
export function recordingRange(first:unknown,last:unknown,timeZone?:string):string{
 if(!first&&!last)return '发生时间未提供';
 if(first===last)return recordingTime(first,timeZone);
 return `${recordingTime(first,timeZone)} ～ ${recordingTime(last,timeZone)}`;
}
export function recordingCount(value:unknown):string{return typeof value==='number'&&Number.isFinite(value)&&value>=0?value.toLocaleString('zh-CN'):'未提供';}
export function recordingBytes(value:unknown):string{
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)return '未提供';
 if(value<1024)return `${value.toLocaleString('zh-CN')} B`;
 const units=['KiB','MiB','GiB','TiB'];let amount=value/1024,index=0;
 while(amount>=1024&&index<units.length-1){amount/=1024;index++;}
 return `${amount.toLocaleString('zh-CN',{maximumFractionDigits:1})} ${units[index]}`;
}
export function packetPersistenceHealth(value:unknown):Partial<PacketPersistenceHealth>|undefined{
 return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Partial<PacketPersistenceHealth>:undefined;
}
export interface RecordingGapNotice {title:string;description:string;normal:boolean;count:string}
export function recordingGapNotice(gap:PacketGap,persistence?:Partial<PacketPersistenceHealth>):RecordingGapNotice{
 const unit=gap.reason==='projectPacketRetention'?'个记录片段':gap.reason==='hostBudget'?'个历史文件':'条记录';
 const count=gap.affectedEvents>0?`${recordingCount(gap.affectedEvents)} ${unit}`:'影响数量无法确定';
 switch(gap.reason){
  case 'writerQueueOrIoLoss':return {title:'部分收发记录未保存',description:persistence?.lastError?'记录保存曾发生错误，具体原因见“保留与落盘”。':persistence&&persistence.lastError===null?'记录队列未接收全部事件，可能是队列已满或已关闭。':'记录队列未接收全部事件，或保存过程中发生错误。',normal:false,count};
  case 'retention':case 'projectPacketRetention':return {title:'早期记录已按保留策略清理',description:'达到记录保存时间或容量上限后，系统会清理旧记录；累计交互指标继续保留。',normal:true,count};
  case 'hostBudget':return {title:'早期记录已按总容量上限清理',description:'执行端达到产物容量上限后清理了旧记录；累计交互指标继续保留。',normal:true,count};
  case 'recordTooLarge':return {title:'超大记录未保存',description:'记录超过单条保存大小上限，相关详细内容未保存。',normal:false,count};
  case 'incompleteTail':return {title:'部分记录未写入完整',description:'恢复运行记录时发现未写完的文件尾部；已完整保存的记录仍可查看。',normal:false,count};
  case 'corruptSegment':return {title:'部分记录文件校验失败',description:'部分已保存记录未通过完整性校验，无法展示相应内容。',normal:false,count};
  case 'missingOrInvalidSegment':return {title:'部分记录文件不可用',description:'记录文件缺失或引用无效，无法展示相应内容。',normal:false,count};
  default:return {title:'部分收发记录不可用',description:`执行端返回了尚未识别的记录状态：${gap.reason}。`,normal:false,count};
 }
}
