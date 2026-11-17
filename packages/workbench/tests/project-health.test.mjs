import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runHealthLabel,runHealthNotices,terminalConnectionSummary} from '../src/project-health.ts';

const health={state:'degraded',reasons:['observation queue overflow','request timeout','scenario failure'],droppedObservations:128,lastSentAt:null,lastReceivedAt:null,lastPersistedAt:null};

test('recovered terminals keep cumulative warnings without appearing currently disconnected',()=>{
 const snapshot={terminals:Array.from({length:100},()=>({state:'online'})),metrics:{total:{traffic:{timedOutOperations:215,failedOperations:900}}},scenarios:{a:{failedSteps:2},b:{failedSteps:3}}};
 assert.deepEqual(terminalConnectionSummary(snapshot),{total:100,online:100,reconnecting:0,failed:0,other:0});
 assert.equal(runHealthLabel(health),'有异常记录');
 assert.deepEqual(runHealthNotices(health,snapshot).map(notice=>notice.title),['收发记录未保存 128 条','请求超时 215 次','场景失败步骤 5 个']);
});

test('missing retained snapshots never invent zero timeouts or zero failed steps',()=>{
 const notices=runHealthNotices(health);
 assert.deepEqual(notices.map(notice=>notice.title),['收发记录未保存 128 条','请求超时','终端 / 场景失败记录']);
 assert.equal(terminalConnectionSummary(undefined),null);
 assert.equal(terminalConnectionSummary({terminals:[]}),null);
 const partial=runHealthNotices(health,{scenarios:{a:{failedSteps:3},b:{finished:false}}});
 assert.equal(partial[2].title,'终端 / 场景失败记录');
});

test('recording loss alone never labels the protocol execution as failed',()=>{
 const recording={...health,reasons:['observation queue overflow'],droppedObservations:36};
 assert.equal(runHealthLabel(recording),'记录不完整');
 assert.equal(runHealthLabel({...recording,reasons:['packet persistence failure']}),'记录不完整');
 assert.equal(runHealthLabel({...recording,reasons:['observation queue overflow','request timeout']}),'有异常记录');
 assert.equal(runHealthLabel({...recording,reasons:['future failure']}),'有异常记录');
 assert.equal(runHealthLabel({...recording,reasons:[]}),'有异常记录');
 assert.match(runHealthNotices(recording)[0].description,/不代表网络丢包或协议交互失败/);
});

test('connection summary separates online, waiting, failed and remaining states',()=>{
 assert.deepEqual(terminalConnectionSummary({terminals:['online','waitingReconnect','reconnecting','failed','authenticating','stopped'].map(state=>({state}))}),{total:6,online:1,reconnecting:2,failed:1,other:2});
});

test('paged monitor uses full-run summaries instead of inferring totals from the current page',()=>{
 const snapshot={terminalSummary:{total:10000,online:9997,reconnecting:2,failed:1,other:0},scenarioSummary:{failedSteps:7},metrics:{total:{traffic:{timedOutOperations:4}}}};
 assert.deepEqual(terminalConnectionSummary(snapshot),snapshot.terminalSummary);
 assert.equal(runHealthNotices(health,snapshot)[2].title,'场景失败步骤 7 个');
 assert.deepEqual(terminalConnectionSummary({terminalSummary:{total:0,online:0,reconnecting:0,failed:0,other:0}}),{total:0,online:0,reconnecting:0,failed:0,other:0});
 assert.equal(terminalConnectionSummary({terminalSummary:{total:10000,online:9997}}),null);
});

test('unknown host failures remain available and ordinary evidence eviction is not queue loss',()=>{
 const custom={...health,reasons:['packet persistence failure','persistence: disk full','future reason','future reason']};
 const notices=runHealthNotices(custom,{observation:{evictedEvents:999}});
 assert.equal(notices.length,3);
 assert.equal(notices[2].description,'future reason');
 assert.equal(notices[1].description,'persistence: disk full');
 assert.ok(!notices.some(notice=>notice.key==='observation queue overflow'));
 assert.equal(runHealthLabel({...health,state:'healthy',reasons:[],droppedObservations:0}),'暂无异常记录');
});
