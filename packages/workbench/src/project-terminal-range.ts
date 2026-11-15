import {translate as t,type MessageDescriptor} from './localization.ts';
import type {GroupConfig} from './contracts.ts';

export type GroupRangeField='start'|'end'|'count';
export interface GroupRangeInspection {
 errors:Partial<Record<GroupRangeField,string>>;
 diagnostics?:Partial<Record<GroupRangeField,MessageDescriptor>>;
 capacity?:bigint;allocatedEnd?:string;suggestedEnd?:string;
}

/** Phone numbers remain decimal strings; inclusive range arithmetic must be exact. */
export function inspectGroupRange(group:Pick<GroupConfig,'version'|'range'|'count'>):GroupRangeInspection{
 const {version,range,count}=group,width=version==='2019'?20:12;
 const result:GroupRangeInspection={errors:{},diagnostics:{}};
 const fail=(field:GroupRangeField,key:string,params:Record<string,unknown>={})=>{result.errors[field]=t(key,params);result.diagnostics![field]={key,params};};
 for(const key of ['start','end'] as const){
  const value=range[key];
  if(!value||/[^0-9]/.test(value))fail(key,'terminals:rangeDigits');
  else if(value.length>width)fail(key,'terminals:rangeWidth',{version:version,width:width,length:value.length});
 }
 const validCount=Number.isInteger(count)&&count>=1&&count<=4294967295;
 if(!validCount)fail('count','terminals:rangeCount');
 if(!result.errors.start&&validCount){
  const last=(BigInt(range.start)+BigInt(count)-1n).toString();
  if(last.length<=width){
   result.allocatedEnd=last.padStart(range.start.length,'0');
   result.suggestedEnd=last.padStart(Math.max(range.start.length,result.errors.end?0:range.end.length),'0');
  }else fail('count','terminals:rangeOverflow',{count:count,version:version,width:width});
 }
 if(result.errors.start||result.errors.end)return result;
 const start=BigInt(range.start),end=BigInt(range.end);
 if(start>end){fail('end','terminals:reversedRange');return result;}
 result.capacity=end-start+1n;
 if(validCount&&BigInt(count)>result.capacity)fail('count','terminals:rangeCapacityError',{capacity:result.capacity,count:count});
 return result;
}

export function firstGroupRangeIssue(groups:readonly GroupConfig[]){
 for(const [index,group] of groups.entries()){
  const inspection=inspectGroupRange(group);
  for(const field of ['start','end','count'] as const){
   const message=inspection.errors[field];
   if(message)return {index,field,diagnostic:inspection.diagnostics?.[field],message:t('terminals:rangeIssue',{index:index+1,name:group.name?`（${group.name}）`:'',message:message})};
  }
 }
}
