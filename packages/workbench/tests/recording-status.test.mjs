import {test} from 'node:test';
import assert from 'node:assert/strict';
import {packetPersistenceHealth,recordingBytes,recordingCount,recordingGapNotice,recordingRange,recordingTime} from '../src/recording-status.ts';

const gap={reason:'writerQueueOrIoLoss',affectedEvents:36,firstAt:'2026-11-06T12:44:47.703032+00:00',lastAt:'2026-11-06T12:44:47.706240+00:00'};

test('queue loss with no IO error does not claim a disk failure or identify a particular queue state',()=>{
 const notice=recordingGapNotice(gap,{lastError:null});
 assert.equal(notice.normal,false);
 assert.equal(notice.count,'36 条记录');
 assert.match(notice.description,/可能.*已满或已关闭/);
 assert.match(recordingGapNotice(gap,{lastError:'disk full'}).description,/保存曾发生错误/);
 assert.match(recordingGapNotice(gap).description,/或保存过程中发生错误/);
});

test('normal retention remains distinct from unavailable or corrupt evidence',()=>{
 for(const reason of ['retention','projectPacketRetention','hostBudget'])assert.equal(recordingGapNotice({...gap,reason}).normal,true);
 for(const reason of ['corruptSegment','missingOrInvalidSegment','incompleteTail','recordTooLarge'])assert.equal(recordingGapNotice({...gap,reason}).normal,false);
 const unknown=recordingGapNotice({...gap,reason:'futureReason',affectedEvents:0});
 assert.equal(unknown.count,'影响数量无法确定');
 assert.match(unknown.description,/futureReason/);
 assert.equal(recordingGapNotice({...gap,reason:'projectPacketRetention'}).count,'36 个记录片段');
 assert.equal(recordingGapNotice({...gap,reason:'hostBudget'}).count,'36 个历史文件');
});

test('UTC loss boundaries display local milliseconds and preserve date changes',()=>{
 const range=recordingRange(gap.firstAt,gap.lastAt,'Asia/Shanghai');
 assert.match(range,/20:44:47\.703/);
 assert.match(range,/20:44:47\.706/);
 assert.doesNotMatch(range,/\+00:00/);
 const midnight=recordingRange('2026-11-06T15:59:59.999Z','2026-11-06T16:00:00.000Z','Asia/Shanghai');
 assert.match(midnight,/2026-11-06 23:59:59\.999/);
 assert.match(midnight,/2026-11-07 00:00:00\.000/);
});

test('missing timestamps, counters or persistence snapshots never become invented zero values',()=>{
 assert.equal(recordingTime(null),'暂无记录');
 assert.equal(recordingTime('invalid'),'时间不可用');
 assert.equal(recordingRange(null,null),'发生时间未提供');
 assert.equal(recordingCount(undefined),'未提供');
 assert.equal(recordingCount(0),'0');
 assert.equal(recordingBytes(undefined),'未提供');
 assert.equal(recordingBytes(16777216),'16 MiB');
 for(const value of [undefined,null,[],7,''])assert.equal(packetPersistenceHealth(value),undefined);
});
