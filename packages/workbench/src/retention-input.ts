import {translate as t} from './localization.ts';
import type {RetentionPolicy} from './contracts';

export interface QuantityUnit {value:string;label:string;factor:number}
export interface QuantityDraft {amount:string;unit:string}
export interface RetentionField {label:string;units:readonly QuantityUnit[];minimum:number;maximum:number;baseLabel:string}
export const retentionTimeUnits=[{value:'s',get label(){return t('common:units.s');},factor:1},{value:'m',get label(){return t('common:units.m');},factor:60},{value:'h',get label(){return t('common:units.h');},factor:3600},{value:'d',get label(){return t('common:units.d');},factor:86400}] as const;
export const retentionByteUnits=[{value:'B',get label(){return t('common:units.B');},factor:1},{value:'KiB',get label(){return t('common:units.KiB');},factor:1024},{value:'MiB',get label(){return t('common:units.MiB');},factor:1048576},{value:'GiB',get label(){return t('common:units.GiB');},factor:1073741824}] as const;
const seconds={units:retentionTimeUnits,minimum:1,maximum:4294967295,get baseLabel(){return t('common:units.s');}};
const bytes={units:retentionByteUnits,minimum:1,maximum:Number.MAX_SAFE_INTEGER,get baseLabel(){return t('common:units.B');}};
export const retentionFields:Record<keyof RetentionPolicy,RetentionField>={
 recentSeconds:{...seconds,get baseLabel(){return t('common:units.s');},get label(){return t('projects:retention.packetAge');}},recentBytes:{...bytes,get baseLabel(){return t('common:units.B');},get label(){return t('projects:retention.packetCapacity');}},
 anomalyBeforeSeconds:{...seconds,get baseLabel(){return t('common:units.s');},minimum:0,get label(){return t('projects:retention.before');}},anomalyAfterSeconds:{...seconds,get baseLabel(){return t('common:units.s');},minimum:0,get label(){return t('projects:retention.after');}},anomalyBytes:{...bytes,get baseLabel(){return t('common:units.B');},get label(){return t('projects:retention.evidenceCapacity');}},
 metricBucketSeconds:{...seconds,get baseLabel(){return t('common:units.s');},get label(){return t('projects:retention.bucket');}},metricRetentionSeconds:{...seconds,get baseLabel(){return t('common:units.s');},get label(){return t('projects:retention.metricsAge');}},
 historyRuns:{get label(){return t('projects:retention.runs');},units:[{value:'次',get label(){return t('common:units.runs');},factor:1}],minimum:1,maximum:4294967295,get baseLabel(){return t('common:units.runs');}},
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
 if(!unit||!match||draft.amount.length>128)return {error:t('projects:retention.invalidQuantity')};
 const fraction=match[2]??'',scale=10n**BigInt(fraction.length),total=BigInt(match[1]+fraction)*BigInt(unit.factor);
 if(total%scale!==0n)return {error:t('projects:retention.integerQuantity',{unit:field.baseLabel})};
 const value=total/scale;
 if(value<BigInt(field.minimum))return {error:t('projects:retention.minimumQuantity',{minimum:field.minimum,unit:field.baseLabel})};
 if(value>BigInt(field.maximum))return {error:t('projects:retention.maximumQuantity',{maximum:field.maximum,unit:field.baseLabel})};
 return {value:Number(value)};
}
