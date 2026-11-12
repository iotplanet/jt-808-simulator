import {test} from 'node:test';
import assert from 'node:assert/strict';
import {durationUnits,editDurationAmount,splitDurationText} from '../src/duration-input.ts';

test('duration suffixes round-trip exact digits without numeric conversion',()=>{
 for(const {value:unit} of durationUnits){
  for(const amount of ['0','00010','18446744073709551615']){
   const source=`${amount}${unit}`,parts=splitDurationText(source);
   assert.deepEqual(parts,{amount,unit});assert.equal(editDurationAmount(parts.amount,parts.unit),source);
  }
 }
 assert.deepEqual(splitDurationText('1500ms'),{amount:'1500',unit:'ms'});
});

test('editing and pasting duration text preserves incomplete and invalid drafts for host validation',()=>{
 assert.equal(editDurationAmount('9m','s'),'9m');
 assert.equal(editDurationAmount('001500ms','h'),'001500ms');
 for(const amount of ['','1.5','-1','unfinished']){
  const source=editDurationAmount(amount,'m');assert.equal(source,`${amount}m`);
  assert.deepEqual(splitDurationText(source),{amount,unit:'m'});
 }
 assert.deepEqual(splitDurationText('invalid duration'),{amount:'invalid duration',unit:'s'});
});
