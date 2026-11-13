import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectGroupRange,firstGroupRangeIssue} from '../src/project-terminal-range.ts';

const group=(patch={})=>({name:'位置终端',version:'2019',range:{start:'00000000015800000001',end:'00000000015800000040'},count:40,...patch});

test('inclusive range capacity explains excessive counts without rewriting phone strings',()=>{
 const original=group({count:100}),before=structuredClone(original),result=inspectGroupRange(original);
 assert.equal(result.capacity,40n);assert.match(result.errors.count,/最多容纳 40 个终端，已设置 100 个/);
 assert.equal(result.suggestedEnd,'00000000015800000100');assert.deepEqual(original,before);
 assert.equal(firstGroupRangeIssue([group(),original]).index,1);
 assert.match(firstGroupRangeIssue([group(),original]).message,/分组 2（位置终端）/);
 assert.equal(firstGroupRangeIssue([group()]),undefined);
});

test('allocation and suggested ends preserve exact twenty-digit numbers and leading zeroes',()=>{
 const result=inspectGroupRange(group({range:{start:'90071992547409931234',end:'90071992547409931299'},count:3}));
 assert.equal(result.capacity,66n);assert.equal(result.allocatedEnd,'90071992547409931236');
 assert.equal(result.suggestedEnd,'90071992547409931236');assert.deepEqual(result.errors,{});
 const padded=inspectGroupRange(group({range:{start:'0999',end:'000000001234'},count:3}));
 assert.equal(padded.allocatedEnd,'1001');assert.equal(padded.suggestedEnd,'000000001001');
});

test('version widths, reversed endpoints and incomplete inputs produce field errors',()=>{
 for(const version of ['2011','2013']){
  const bad=inspectGroupRange(group({version}));assert.match(bad.errors.start,/最多 12 位/);assert.match(bad.errors.end,/最多 12 位/);
  assert.equal(bad.capacity,undefined);assert.equal(bad.suggestedEnd,undefined);
 }
 for(const start of ['','1e10','1.5','-1',' 001','001\n','001\r','１２３'])assert.ok(inspectGroupRange(group({range:{start,end:'0040'}})).errors.start);
 const reversed=inspectGroupRange(group({range:{start:'0020',end:'0001'},count:3}));
 assert.match(reversed.errors.end,/不能小于/);assert.equal(reversed.capacity,undefined);assert.equal(reversed.suggestedEnd,'0022');
 const one=inspectGroupRange(group({range:{start:'0000',end:'0000'},count:1}));assert.equal(one.capacity,1n);assert.deepEqual(one.errors,{});
});

test('invalid counts and allocation beyond the protocol width do not offer unsafe repairs',()=>{
 for(const count of [0,-1,1.5,NaN,Infinity,4294967296]){
  const result=inspectGroupRange(group({count}));assert.ok(result.errors.count);assert.equal(result.suggestedEnd,undefined);
 }
 const overflow=inspectGroupRange(group({range:{start:'99999999999999999999',end:'99999999999999999999'},count:2}));
 assert.ok(overflow.errors.count);assert.equal(overflow.suggestedEnd,undefined);
});
