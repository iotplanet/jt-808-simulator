import {translate as t} from './localization.ts';
import {formatNumber} from './localization.ts';
import type {PacketGap,PacketPersistenceHealth} from './contracts';
import {formatDateTime as recordingTime} from './display-time.ts';
export {formatDateTime as recordingTime} from './display-time.ts';
export function recordingRange(first:unknown,last:unknown,timeZone?:string):string{
 if(!first&&!last)return t('monitor:recording.noTime');
 if(first===last)return recordingTime(first,timeZone);
 return `${recordingTime(first,timeZone)} ～ ${recordingTime(last,timeZone)}`;
}
export function recordingCount(value:unknown):string{return typeof value==='number'&&Number.isFinite(value)&&value>=0?formatNumber(value):t('monitor:model.notProvided');}
export function recordingBytes(value:unknown):string{
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)return t('monitor:model.notProvided');
 if(value<1024)return `${formatNumber(value)} B`;
 const units=['KiB','MiB','GiB','TiB'];let amount=value/1024,index=0;
 while(amount>=1024&&index<units.length-1){amount/=1024;index++;}
 return `${formatNumber(amount,{maximumFractionDigits:1})} ${units[index]}`;
}
export function packetPersistenceHealth(value:unknown):Partial<PacketPersistenceHealth>|undefined{
 return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Partial<PacketPersistenceHealth>:undefined;
}
export interface RecordingGapNotice {title:string;description:string;normal:boolean;count:string}
export function recordingGapNotice(gap:PacketGap,persistence?:Partial<PacketPersistenceHealth>):RecordingGapNotice{
 const unit=gap.reason==='projectPacketRetention'?t('monitor:recording.segmentUnit',{count:gap.affectedEvents}):gap.reason==='hostBudget'?t('monitor:recording.fileUnit',{count:gap.affectedEvents}):t('monitor:recording.recordUnit',{count:gap.affectedEvents});
 const count=gap.affectedEvents>0?`${recordingCount(gap.affectedEvents)} ${unit}`:t('monitor:recording.countUnknown');
 switch(gap.reason){
  case 'writerQueueOrIoLoss':return {title:t('monitor:recording.unsaved'),description:persistence?.lastError?t('monitor:recording.ioError'):persistence&&persistence.lastError===null?t('monitor:recording.queueLoss'):t('monitor:recording.queueOrIo'),normal:false,count};
  case 'retention':case 'projectPacketRetention':return {title:t('monitor:recording.retention'),description:t('monitor:recording.retentionNote'),normal:true,count};
  case 'hostBudget':return {title:t('monitor:recording.hostBudget'),description:t('monitor:recording.hostBudgetNote'),normal:true,count};
  case 'recordTooLarge':return {title:t('monitor:recording.tooLarge'),description:t('monitor:recording.tooLargeNote'),normal:false,count};
  case 'incompleteTail':return {title:t('monitor:recording.incompleteTail'),description:t('monitor:recording.incompleteTailNote'),normal:false,count};
  case 'corruptSegment':return {title:t('monitor:recording.corrupt'),description:t('monitor:recording.corruptNote'),normal:false,count};
  case 'missingOrInvalidSegment':return {title:t('monitor:recording.missing'),description:t('monitor:recording.missingNote'),normal:false,count};
  default:return {title:t('monitor:recording.unavailable'),description:t('monitor:recording.unknownStatus',{reason:gap.reason}),normal:false,count};
 }
}
