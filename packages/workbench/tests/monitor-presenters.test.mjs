import {test} from 'node:test';
import assert from 'node:assert/strict';
import {anomalyTitle,count,evidenceGap,frozenGroups,initialPosition,manualDraft,manualTemplate,metricGapPresentation,metricValue,scenarioPresentation,sessionPresentation,statusPresentation,stepDuration,stepIdentity} from '../src/monitor-presenters.ts';

test('a finished checkpoint without step details retains its cumulative progress',()=>{
 const result=scenarioPresentation({progress:{scenarioName:'长跑',completedSteps:187,failedSteps:0,droppedSteps:110,retainedSteps:77,finished:true,outcome:'passed'},steps:[],total:0,offset:0,dropped:110,historyGap:true});
 assert.equal(result.completed,187);assert.equal(result.failed,0);assert.equal(result.available,0);
 assert.equal(result.dropped,110);assert.equal(result.retained,77);assert.equal(result.detailMissing,true);assert.equal(result.state,'passed');
});

test('missing scenario counters do not become zero, and waiting is distinct from finished',()=>{
 const result=scenarioPresentation({progress:{waitingStep:'loop[3].wait',activeSteps:[],finished:false},steps:[],total:0,offset:0});
 assert.equal(result.completed,undefined);assert.equal(result.failed,undefined);assert.equal(result.dropped,undefined);
 assert.equal(result.waiting,'loop[3].wait');assert.equal(result.state,'waiting');assert.equal(result.detailMissing,false);
 assert.equal(stepDuration({startedAt:'2026-11-06T12:44:47.703Z',endedAt:'2026-11-06T12:44:47.706Z'}),'3 ms');
 assert.equal(stepDuration({startedAt:'invalid',endedAt:'invalid'}),'时间不可用');
 assert.equal(stepDuration({startedAt:'2026-11-06T12:44:47.703Z'}),'未提供');
 assert.notEqual(stepIdentity({stepPath:'loop.send',startedAt:'first'}),stepIdentity({stepPath:'loop.send',startedAt:'second'}));
});

test('sampling gaps differ from normal metric retention and capacity cleanup',()=>{
 const gap={firstAt:'2026-11-06T00:00:00Z',lastAt:'2026-11-06T01:00:00Z',affectedEvents:0};
 for(const reason of ['metricRetention','metricCapacity','metricHostCapacity'])assert.equal(metricGapPresentation({...gap,reason}).normal,true);
 const sample=metricGapPresentation({...gap,reason:'metricSamplingGap'});assert.equal(sample.normal,false);assert.match(sample.description,/不能还原/);
 assert.equal(metricGapPresentation({...gap,reason:'futureMetricGap'}).normal,false);
 assert.equal(metricValue({sentMessages:0},'sentMessages'),0);assert.equal(metricValue({},'sentMessages'),undefined);
 for(const input of [null,'4',NaN,Infinity,-1])assert.equal(count(input),undefined);
});

test('frozen groups inherit each target field and scenario without changing phone strings',()=>{
 const config={profile:{server:{transport:'tcp',host:'127.0.0.1',port:3927},scenario:'builtin:register-location',groups:[
  {name:'旧版 TCP',version:'2013',count:1,range:{start:'013800000001',end:'013800000001'}},
  {version:'2019',count:2,range:{start:'00000000015800000001',end:'00000000015800000002'},server:{transport:'udp',port:3721},scenario:'scenarios/udp.json'},
 ]}};
 const groups=frozenGroups(config);
 assert.deepEqual(groups[0].server,{transport:'tcp',host:'127.0.0.1',port:3927});assert.equal(groups[0].scenario,'builtin:register-location');
 assert.deepEqual(groups[1].server,{transport:'udp',host:'127.0.0.1',port:3721});assert.equal(groups[1].scenario,'scenarios/udp.json');
 assert.equal(groups[1].start,'00000000015800000001');assert.equal(groups[1].count,2);assert.equal(config.profile.server.transport,'tcp');
});

test('reference sessions distinguish an unknown envelope from a recognized empty result',()=>{
 assert.equal(sessionPresentation({original:{message:'unexpected'}}).recognized,false);
 const empty=sessionPresentation({original:{records:[],total:0}});assert.equal(empty.recognized,true);assert.equal(empty.total,0);assert.deepEqual(empty.rows,[]);
 const row={terminalId:'00000000015800000001',protocolVersion:'VERSION_2019'};
 const direct=sessionPresentation({original:{records:[row],total:1}});assert.equal(direct.rows[0].terminalId,row.terminalId);
 assert.deepEqual(sessionPresentation({original:{data:{records:[row],total:1}}}).rows,[row]);
});

test('manual position templates encode protocol units and use the supplied local clock',()=>{
 const now=new Date(2026,10,6,20,44,47);
 const message=manualTemplate('position',initialPosition,now);
 assert.equal(message.data.latitude,31230400);assert.equal(message.data.longitude,121473700);assert.equal(message.data.speed,123);
 assert.deepEqual(message.data.time,{year:2026,month:11,day:6,hour:20,minute:44,second:47});
 assert.equal(message.data.status,3);assert.equal(message.data.alarm,0);
 const batch=manualTemplate('batchLocation',initialPosition,now);assert.equal(batch.data.kind,'normal');assert.deepEqual(batch.data.records,[message.data]);
 assert.deepEqual(manualTemplate('heartbeat',initialPosition,now),{type:'heartbeat'});
});

test('manual templates reject missing, negative, out-of-range or overprecise values',()=>{
 for(const [key,value] of [['latitude',''],['latitude','90.000001'],['latitude','0.000000000001'],['longitude','-1'],['speed','12.34'],['speed','Infinity'],['altitude','1.1'],['direction','360']]){
  assert.throws(()=>manualTemplate('position',{...initialPosition,[key]:value}),/范围或精度/);
 }
 assert.equal(manualTemplate('position',{...initialPosition,latitude:'0',longitude:'0',speed:'0'}).data.latitude,0);
 assert.equal(manualTemplate('position',{...initialPosition,latitude:'89.123456'}).data.latitude,89123456);
});

test('incomplete manual drafts and unknown statuses remain explicit',()=>{
 const draft='{"type":"heartbeat","unfinished":';assert.match(manualDraft(draft).error,/尚不是完整/);
 assert.equal(manualDraft('{"type":"heartbeat"}').error,null);assert.match(manualDraft('null').error,/type/);
 assert.deepEqual(statusPresentation('futureStatus'),['futureStatus','default']);
 assert.deepEqual(anomalyTitle('stepFailure:loop[3].assert'),['步骤失败 · loop[3].assert','danger']);
 assert.deepEqual(anomalyTitle('requestTimeout'),['请求超时','danger']);
 assert.deepEqual(statusPresentation('WaitingReconnect'),['等待重连','warning']);assert.deepEqual(statusPresentation('success'),['操作成功','success']);
 assert.match(evidenceGap('anomalyRetention'),/保留策略清理/);assert.match(evidenceGap('unknownGap'),/unknownGap/);
});
