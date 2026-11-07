import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pickerDateTime,filterInstant,pickerSegmentText} from '../src/date-time.ts';

test('local picker conversion preserves instants and millisecond anomaly boundaries',()=>{
 const iso='2026-11-05T12:52:09.123Z';
 for(const zone of ['Asia/Shanghai','UTC','America/New_York']){
  const date=pickerDateTime(iso,zone);
  assert.equal(filterInstant(date),iso);
  assert.equal(date.millisecond,123);
 }
 const shanghai=pickerDateTime(iso,'Asia/Shanghai');
 assert.equal(shanghai.hour,20);
 assert.equal(filterInstant(shanghai.set({hour:21})),'2026-11-05T13:52:09.123Z');
});

test('empty filters remain unbounded and repeated daylight saving hours stay distinct',()=>{
 assert.equal(pickerDateTime('','Asia/Shanghai'),null);
 assert.equal(filterInstant(null),'');
 const first=pickerDateTime('2026-11-01T05:30:00.000Z','America/New_York');
 const second=pickerDateTime('2026-11-01T06:30:00.000Z','America/New_York');
 assert.equal(first.hour,second.hour);
 assert.notEqual(first.offset,second.offset);
 assert.equal(filterInstant(first),'2026-11-01T05:30:00.000Z');
 assert.equal(filterInstant(second),'2026-11-01T06:30:00.000Z');
});

test('HeroUI segment text follows the same zero padded date format without changing values',()=>{
 assert.equal(pickerSegmentText({type:'literal',text:'/',isPlaceholder:false}),'-');
 assert.equal(pickerSegmentText({type:'literal',text:':',isPlaceholder:false}),':');
 assert.equal(pickerSegmentText({type:'month',text:'1',isPlaceholder:false}),'01');
 assert.equal(pickerSegmentText({type:'hour',text:'0',isPlaceholder:false}),'00');
 assert.equal(pickerSegmentText({type:'year',text:'年',isPlaceholder:true}),'yyyy');
 assert.equal(pickerSegmentText({type:'second',text:'秒',isPlaceholder:true}),'ss');
});
