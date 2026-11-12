import type {RetentionPolicy} from './contracts';

export interface QuantityUnit {value:string;label:string;factor:number}
export interface QuantityDraft {amount:string;unit:string}
export interface RetentionField {label:string;units:readonly QuantityUnit[];minimum:number;maximum:number;baseLabel:string}
export const retentionTimeUnits=[{value:'s',label:'秒',factor:1},{value:'m',label:'分钟',factor:60},{value:'h',label:'小时',factor:3600},{value:'d',label:'天',factor:86400}] as const;
export const retentionByteUnits=[{value:'B',label:'字节',factor:1},{value:'KiB',label:'千字节',factor:1024},{value:'MiB',label:'兆字节',factor:1048576},{value:'GiB',label:'吉字节',factor:1073741824}] as const;
const seconds={units:retentionTimeUnits,minimum:1,maximum:4294967295,baseLabel:'秒'};
const bytes={units:retentionByteUnits,minimum:1,maximum:Number.MAX_SAFE_INTEGER,baseLabel:'字节'};
export const retentionFields:Record<keyof RetentionPolicy,RetentionField>={
 recentSeconds:{...seconds,label:'报文保留'},recentBytes:{...bytes,label:'报文容量'},
 anomalyBeforeSeconds:{...seconds,minimum:0,label:'异常前文'},anomalyAfterSeconds:{...seconds,minimum:0,label:'异常后文'},anomalyBytes:{...bytes,label:'证据容量'},
 metricBucketSeconds:{...seconds,label:'聚合间隔'},metricRetentionSeconds:{...seconds,label:'指标保留'},
 historyRuns:{label:'保留运行',units:[{value:'次',label:'次',factor:1}],minimum:1,maximum:4294967295,baseLabel:'次'},
};
export const retentionEditorKey=(key:keyof RetentionPolicy)=>`retention.${key}`;

/** Pick the largest exact integer unit; merely opening a project never rounds or rewrites it. */
export function initialQuantity(value:number,field:RetentionField):QuantityDraft{
 const unit=value>0&&Number.isSafeInteger(value)?[...field.units].reverse().find(unit=>value%unit.factor===0)??field.units[0]:field.units[0];
 return {amount:String(value/unit.factor),unit:unit.value};
}
export function readQuantity(value:number,text:string|undefined,field:RetentionField):QuantityDraft{
 if(text!==undefined)try{const draft=JSON.parse(text);if(typeof draft.amount==='string'&&field.units.some(unit=>unit.value===draft.unit))return {amount:draft.amount,unit:draft.unit};}catch{/* A stale view draft cannot change the configuration. */}
 return initialQuantity(value,field);
}

/** Decimal multiplication uses integers; round-off must never change seconds or bytes. */
export function parseQuantity(draft:QuantityDraft,field:RetentionField):{value:number;error?:undefined}|{value?:undefined;error:string}{
 const unit=field.units.find(unit=>unit.value===draft.unit),match=/^(\d+)(?:\.(\d+))?$/.exec(draft.amount);
 if(!unit||!match||draft.amount.length>128)return {error:'请输入完整的非负数值。'};
 const fraction=match[2]??'',scale=10n**BigInt(fraction.length),total=BigInt(match[1]+fraction)*BigInt(unit.factor);
 if(total%scale!==0n)return {error:`换算后须为整数${field.baseLabel}，请调整数值或单位。`};
 const value=total/scale;
 if(value<BigInt(field.minimum))return {error:`至少为 ${field.minimum} ${field.baseLabel}。`};
 if(value>BigInt(field.maximum))return {error:`换算后超过上限 ${field.maximum} ${field.baseLabel}。`};
 return {value:Number(value)};
}
