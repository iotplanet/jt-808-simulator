import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatDateTime} from '../src/display-time.ts';

test('all date fields and milliseconds are padded with fixed punctuation',()=>{
 assert.equal(formatDateTime('2026-01-02T03:04:05.006Z','UTC'),'2026-01-02 03:04:05.006');
 assert.equal(formatDateTime('2026-01-02T03:04:05Z','UTC'),'2026-01-02 03:04:05.000');
 assert.equal(formatDateTime(new Date(2026,0,2,3,4,5,6)),'2026-01-02 03:04:05.006');
});

test('the viewer zone can cross a day boundary without changing the source instant',()=>{
 const source='2026-11-06T16:00:00.007032+00:00';
 assert.equal(formatDateTime(source,'Asia/Shanghai'),'2026-11-07 00:00:00.007');
 assert.equal(formatDateTime(source,'UTC'),'2026-11-06 16:00:00.007');
 assert.equal(source,'2026-11-06T16:00:00.007032+00:00');
});

test('midnight uses hour 00 and locale cannot insert slashes or AM/PM',()=>{
 for(const zone of ['UTC','Asia/Shanghai']){
  const source=zone==='UTC'?'2026-11-06T00:00:00Z':'2026-11-05T16:00:00Z';
  assert.equal(formatDateTime(source,zone),'2026-11-06 00:00:00.000');
 }
});

test('missing and invalid dates remain explicit instead of displaying the epoch',()=>{
 for(const value of [null,undefined,''])assert.equal(formatDateTime(value),'暂无记录');
 for(const value of ['invalid',new Date(NaN),0,{}])assert.equal(formatDateTime(value),'时间不可用');
});
