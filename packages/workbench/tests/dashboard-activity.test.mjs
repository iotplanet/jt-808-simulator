import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activityDays,activityLevel,activityValue,activityWindow} from '../src/dashboard-activity-model.ts';

test('activity calendar includes today in bounded 1, 7 and 30 local day ranges',()=>{
 const now=new Date(2026,10,8,15,30,12);
 for(const [range,length] of [['day',1],['week',7],['month',30]]){
  const window=activityWindow(range,now);const data={...window,collectedAt:now.toISOString(),hours:[]};
  const days=activityDays(data);assert.equal(days.length,length);assert.equal(days.at(-1).date,'2026-11-08');assert.equal(days[0].cells.length,24);
  assert.equal(days.at(-1).cells[15].future,false);assert.equal(days.at(-1).cells[16].future,true);
 }
});
test('activity heat levels and summaries preserve integers beyond u64, distinguish absence and zero',()=>{
 const now=new Date(2026,10,8,15),at=new Date(2026,10,8,10).toISOString(),huge=18446744073709551625n;
 const counts={sentFrames:String(huge),receivedFrames:'10',failedOperations:'3',timedOutOperations:'2',starts:'1'};
 const days=activityDays({...activityWindow('day',now),collectedAt:now.toISOString(),hours:[{at,counts,hasMetrics:true},{at,counts,hasMetrics:false}]});
 const cell=days[0].cells[10];assert.equal(activityValue(cell.counts,'traffic'),2n*(huge+10n));
 assert.equal(activityValue(cell.counts,'failed'),6n);assert.equal(activityValue(cell.counts,'timeouts'),4n);assert.equal(activityValue(cell.counts,'starts'),2n);
 assert.equal(cell.hasMetrics,true);assert.equal(days[0].cells[11].hasMetrics,false);
 assert.equal(activityLevel(0n,huge),0);assert.equal(activityLevel(1n,huge),1);assert.equal(activityLevel(huge,huge),4);
});
