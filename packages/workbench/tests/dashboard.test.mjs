import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appendDashboardSample,counter,dashboardBytes,dashboardCount,dashboardPercent,dashboardSuccess} from '../src/dashboard-model.ts';
import {startDashboardPolling} from '../src/dashboard-poll.ts';
const snapshot=(at,sent='0',received='0',ids=['a'])=>({collectedAt:new Date(at).toISOString(),projects:{active:ids.length},live:{runIds:ids,traffic:{sentFrames:sent,receivedFrames:received}}});

test('dashboard rates subtract exact u64 counters, break on run changes/resets and remain bounded',()=>{
 const base=Date.parse('2026-01-01T00:00:00Z'),max=18446744073709550000n;
 let series=appendDashboardSample({samples:[]},snapshot(base,String(max),String(max)));
 assert.equal(series.samples[0].sent,null);
 series=appendDashboardSample(series,snapshot(base+5000,String(max+15n),String(max+25n)));
 assert.deepEqual(series.samples.at(-1),{at:base+5000,sent:3,received:5});
 series=appendDashboardSample(series,snapshot(base+10000,'4','8',['b']));
 assert.equal(series.samples.at(-1).sent,null);
 series=appendDashboardSample(series,snapshot(base+15000,'9','18',['b']));
 assert.equal(series.samples.at(-1).sent,1);
 series=appendDashboardSample(series,snapshot(base+20000,'1','2',['b']));
 assert.equal(series.samples.at(-1).sent,null);
 series=appendDashboardSample(series,snapshot(base+50000,'100','100',['b']));
 assert.equal(series.samples.at(-1).sent,null,'long sampling gaps never become a misleading average');
 series=appendDashboardSample({samples:series.samples},snapshot(base+55000,'150','150',['b']));
 assert.equal(series.samples.at(-1).sent,null,'hidden/error gaps clear previous comparison');
 const partial=snapshot(base+60000,'200','200',['b']);partial.projects.active=2;
 series=appendDashboardSample(series,partial);assert.equal(series.samples.at(-1).sent,null);
 for(let i=0;i<100;i++)series=appendDashboardSample(series,snapshot(base+65000+i*5000,String(200+i),String(200+i),['b']));
 assert.equal(series.samples.length,60);
 assert.equal(series.samples.at(-1).sent,.2);
 const before=series.samples;series=appendDashboardSample(series,{...partial,collectedAt:'invalid'});assert.equal(series.samples,before);
});

test('dashboard exact counters, empty denominators and byte units have honest displays',()=>{
 assert.equal(counter('18446744073709551615'),18446744073709551615n);
 for(const value of [undefined,'-1','not a number','1.2'])assert.equal(counter(value),null);
 assert.equal(dashboardCount('18446744073709551615'),'18,446,744,073,709,551,615');
 assert.equal(dashboardCount(undefined),'—');assert.equal(dashboardCount('bad'),'—');
 assert.equal(dashboardBytes('1048576'),'1 MiB');assert.equal(dashboardBytes(undefined),'—');
 assert.equal(dashboardPercent(0,0),0);assert.equal(dashboardPercent(120,100),100);
 assert.equal(dashboardSuccess({successfulOperations:'0',failedOperations:'0'}),'—');
 assert.equal(dashboardSuccess({successfulOperations:'9',failedOperations:'1'}),'90%');
 assert.equal(dashboardSuccess({}),'—');
});

function harness(active=true){
 const visibility=new EventTarget();visibility.hidden=false;
 const pending=[],timers=new Map(),received=[],errors=[];let gaps=0,requests=0;
 const poll=startDashboardPolling({visibility,active,load:()=>{requests++;return new Promise((resolve,reject)=>pending.push({resolve,reject}));},onValue:value=>received.push(value),onError:error=>errors.push(error),onGap:()=>gaps++,schedule:(fn)=>{const id={};timers.set(id,fn);return id;},cancel:id=>timers.delete(id)});
 const tick=async()=>{await Promise.resolve();await Promise.resolve();};
 const hide=hidden=>{visibility.hidden=hidden;visibility.dispatchEvent(new Event('visibilitychange'));};
 return {poll,pending,timers,received,errors,tick,hide,get gaps(){return gaps;},get requests(){return requests;}};
}
test('dashboard polling is serial and stops on hidden/unmounted views, rejecting late reads',async()=>{
 const h=harness();assert.equal(h.requests,1);h.poll.refresh();assert.equal(h.requests,1);
 h.pending.shift().resolve('first');await h.tick();assert.deepEqual(h.received,['first']);assert.equal(h.timers.size,1);
 h.hide(true);assert.equal(h.timers.size,0);h.poll.refresh();assert.equal(h.requests,1);
 h.hide(false);assert.equal(h.requests,2);
 h.hide(true);h.hide(false);assert.equal(h.requests,2,'visibility toggle never overlaps a pending read');
 h.pending.shift().resolve('stale');await h.tick();assert.deepEqual(h.received,['first']);
 h.poll.refresh();assert.equal(h.requests,3);h.pending.shift().reject(new Error('offline'));await h.tick();assert.equal(h.errors.length,1);assert.ok(h.gaps>=4);
 h.poll.refresh();assert.equal(h.requests,4);h.poll.stop();h.pending.shift().resolve('after unmount');await h.tick();assert.deepEqual(h.received,['first']);assert.equal(h.timers.size,0);
 h.hide(true);h.hide(false);assert.equal(h.requests,4);
});

test('retained home tab pauses sampling and rejects old reads without overlapping requests on return',async()=>{
 const h=harness(false);assert.equal(h.requests,0);h.poll.refresh();h.hide(true);h.hide(false);assert.equal(h.requests,0,'document visibility cannot restart an inactive tab');
 h.poll.setActive(true);assert.equal(h.requests,1);h.poll.setActive(true);assert.equal(h.requests,1);
 h.pending.shift().resolve('initial');await h.tick();assert.deepEqual(h.received,['initial']);assert.equal(h.timers.size,1);
 h.poll.setActive(false);assert.equal(h.timers.size,0);h.poll.refresh();assert.equal(h.requests,1);
 h.poll.setActive(true);assert.equal(h.requests,2,'return refreshes the existing sampler');
 h.poll.setActive(false);h.poll.setActive(true);assert.equal(h.requests,2,'fast switching never overlaps an in-flight read');
 h.pending.shift().resolve('before tab switch');await h.tick();assert.deepEqual(h.received,['initial'],'old results cannot enter the retained cache');
 h.poll.refresh();assert.equal(h.requests,3);h.poll.setActive(false);
 h.pending.shift().reject(new Error('late failure'));await h.tick();assert.deepEqual(h.errors,[]);assert.equal(h.timers.size,0);
 h.poll.setActive(true);assert.equal(h.requests,4);h.pending.shift().resolve('returned');await h.tick();assert.deepEqual(h.received,['initial','returned']);
 h.poll.stop();h.poll.setActive(false);h.poll.setActive(true);h.poll.refresh();assert.equal(h.requests,4);assert.equal(h.timers.size,0);
});
