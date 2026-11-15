import {formatNumber} from './localization.ts';
import type {ProjectSummary} from './contracts.ts';

export interface DashboardSnapshot {
 collectedAt:string;
 projects:{total:number;active:number;autoRun:number;continuous:number};
 configuration:{terminals:number;tcp:number;udp:number;editions:Record<string,number>};
 history:{total:number;passed:number;failed:number;cancelled:number;interrupted:number};
 resources:{servers:number;scenarios:number};
 live:{runIds:string[];terminals:number;online:number;reconnecting:number;failed:number;traffic:Record<string,string>};
 recentProjects:ProjectSummary[];
 runStarts:{date:string;starts:number}[];
}
export interface DashboardSample {at:number;sent:number|null;received:number|null}
export interface DashboardSeries {previous?:DashboardSnapshot;samples:DashboardSample[]}
export const dashboardSeriesLimit=60;
export function counter(value:string|undefined):bigint|null{return value!==undefined&&/^\d+$/.test(value)?BigInt(value):null;}
export function dashboardCount(value:number|string|undefined):string{
 if(value===undefined)return '—';
 if(typeof value==='number')return Number.isFinite(value)?formatNumber(value):'—';
 const parsed=counter(value);return parsed===null?'—':formatNumber(parsed);
}
export function dashboardBytes(value:string|undefined):string{
 const parsed=counter(value);if(parsed===null)return '—';
 const units=['B','KiB','MiB','GiB','TiB'];let unit=0,divisor=1n;
 while(unit<units.length-1&&parsed>=divisor*1024n){unit++;divisor*=1024n;}
 // Round in integer arithmetic before formatting: counters never pass through Number.
 const tenths=(parsed*10n+divisor/2n)/divisor;
 const digits=unit?`${formatNumber(tenths/10n)}${tenths%10n?`.${tenths%10n}`:''}`:formatNumber(parsed);
 return `${digits} ${units[unit]}`;
}
export function dashboardPercent(part:number,total:number):number{return total>0?Math.max(0,Math.min(100,part/total*100)):0;}
/** Rates use exact integer subtraction before conversion. Membership changes,
 * counter resets, partial runtimes and visibility/error gaps break the line. */
export function appendDashboardSample(series:DashboardSeries,next:DashboardSnapshot):DashboardSeries {
 const at=Date.parse(next.collectedAt);if(!Number.isFinite(at))return {samples:series.samples};
 const previous=series.previous,elapsed=previous?(at-Date.parse(previous.collectedAt))/1000:0;
 const compatible=previous&&elapsed>0&&elapsed<=20&&previous.live.runIds.length===previous.projects.active&&next.live.runIds.length===next.projects.active&&[...previous.live.runIds].sort().join('\0')===[...next.live.runIds].sort().join('\0');
 const rate=(key:string)=>{if(!compatible)return null;const a=counter(previous.live.traffic[key]),b=counter(next.live.traffic[key]);return a!==null&&b!==null&&b>=a?Number(b-a)/elapsed:null;};
 return {previous:next,samples:[...series.samples,{at,sent:rate('sentFrames'),received:rate('receivedFrames')}].slice(-dashboardSeriesLimit)};
}
export function dashboardSuccess(traffic:Record<string,string>):string {
 const passed=counter(traffic.successfulOperations),failed=counter(traffic.failedOperations);
 if(passed===null||failed===null||passed+failed===0n)return '—';
 return `${Number(passed*1000n/(passed+failed))/10}%`;
}
