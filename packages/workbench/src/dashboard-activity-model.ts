import {counter} from './dashboard-model.ts';

export type ActivityRange='day'|'week'|'month';
export type ActivityMetric='traffic'|'starts'|'failed'|'timeouts';
export const activityRanges=[['day','dashboard:day'],['week','dashboard:week'],['month','dashboard:month']] as const;
export const activityMetrics=[['traffic','dashboard:frameCount'],['starts','dashboard:starts'],['failed','dashboard:failed'],['timeouts','dashboard:requestTimeout']] as const;
export interface ActivityCounts {sentFrames:string;receivedFrames:string;failedOperations:string;timedOutOperations:string;starts:string}
export interface ActivityData {from:string;until:string;collectedAt:string;hours:{at:string;counts:ActivityCounts;hasMetrics:boolean}[]}
export interface ActivityCell {date:string;hour:number;at:number;counts:ActivityCounts;hasMetrics:boolean;future:boolean}
export interface ActivityDay {date:string;cells:ActivityCell[]}
export function activityWindow(range:ActivityRange,now=new Date()){
 const until=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
 const from=new Date(now.getFullYear(),now.getMonth(),now.getDate()-(range==='month'?29:range==='week'?6:0));
 return {from:from.toISOString(),until:until.toISOString()};
}
const dateKey=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
const empty=():ActivityCounts=>({sentFrames:'0',receivedFrames:'0',failedOperations:'0',timedOutOperations:'0',starts:'0'});
export function activityDays(data:ActivityData):ActivityDay[]{
 const from=new Date(data.from),until=Date.parse(data.until),now=Date.parse(data.collectedAt),days:ActivityDay[]=[],cells=new Map<string,ActivityCell>();
 for(let date=new Date(from);date.getTime()<until;date=new Date(date.getFullYear(),date.getMonth(),date.getDate()+1)){
  const key=dateKey(date);const row:ActivityDay={date:key,cells:[]};
  for(let hour=0;hour<24;hour++){
   const at=new Date(date.getFullYear(),date.getMonth(),date.getDate(),hour).getTime();
   const cell={date:key,hour,at,counts:empty(),hasMetrics:false,future:at>now};row.cells.push(cell);cells.set(`${key}/${hour}`,cell);
  }
  days.push(row);
 }
 for(const sample of data.hours){
  const date=new Date(sample.at),cell=cells.get(`${dateKey(date)}/${date.getHours()}`);if(!cell)continue;
  cell.hasMetrics ||= sample.hasMetrics;
  for(const key of Object.keys(cell.counts) as (keyof ActivityCounts)[])cell.counts[key]=String((counter(cell.counts[key])??0n)+(counter(sample.counts[key])??0n));
 }
 return days;
}
export function activityValue(counts:ActivityCounts,metric:ActivityMetric):bigint{
 const n=(key:keyof ActivityCounts)=>counter(counts[key])??0n;
 return metric==='traffic'?n('sentFrames')+n('receivedFrames'):metric==='starts'?n('starts'):metric==='failed'?n('failedOperations'):n('timedOutOperations');
}
/** Five bounded levels. Ratios stay exact even beyond JS's safe integer range. */
export function activityLevel(value:bigint,max:bigint):number{return value<=0n||max<=0n?0:1+Number((value*3n)/max);}
