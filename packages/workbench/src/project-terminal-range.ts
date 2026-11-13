import type {GroupConfig} from './contracts.ts';

export type GroupRangeField='start'|'end'|'count';
export interface GroupRangeInspection {
 errors:Partial<Record<GroupRangeField,string>>;
 capacity?:bigint;allocatedEnd?:string;suggestedEnd?:string;
}

/** Phone numbers remain decimal strings; inclusive range arithmetic must be exact. */
export function inspectGroupRange(group:Pick<GroupConfig,'version'|'range'|'count'>):GroupRangeInspection{
 const {version,range,count}=group,width=version==='2019'?20:12;
 const result:GroupRangeInspection={errors:{}};
 for(const key of ['start','end'] as const){
  const value=range[key];
  if(!value||/[^0-9]/.test(value))result.errors[key]='请输入仅包含 0～9 的终端号码，保留需要的前导零。';
  else if(value.length>width)result.errors[key]=`${version} 终端号码最多 ${width} 位，当前输入了 ${value.length} 位。`;
 }
 const validCount=Number.isInteger(count)&&count>=1&&count<=4294967295;
 if(!validCount)result.errors.count='终端数量必须是 1～4294967295 的整数，实际运行还受宿主终端上限限制。';
 if(!result.errors.start&&validCount){
  const last=(BigInt(range.start)+BigInt(count)-1n).toString();
  if(last.length<=width){
   result.allocatedEnd=last.padStart(range.start.length,'0');
   result.suggestedEnd=last.padStart(Math.max(range.start.length,result.errors.end?0:range.end.length),'0');
  }else result.errors.count=`从当前起始号码分配 ${count} 个终端会超出 ${version} 的 ${width} 位号码范围。`;
 }
 if(result.errors.start||result.errors.end)return result;
 const start=BigInt(range.start),end=BigInt(range.end);
 if(start>end){result.errors.end='结束号码不能小于起始号码。';return result;}
 result.capacity=end-start+1n;
 if(validCount&&BigInt(count)>result.capacity)result.errors.count=`当前号段最多容纳 ${result.capacity} 个终端，已设置 ${count} 个；请扩大号段或减少数量。`;
 return result;
}

export function firstGroupRangeIssue(groups:readonly GroupConfig[]){
 for(const [index,group] of groups.entries()){
  const inspection=inspectGroupRange(group);
  for(const field of ['start','end','count'] as const){
   const message=inspection.errors[field];
   if(message)return {index,field,message:`分组 ${index+1}${group.name?`（${group.name}）`:''}：${message}`};
  }
 }
}
