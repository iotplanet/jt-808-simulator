import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialQuantity,parseQuantity,readQuantity,retentionFields} from '../src/retention-input.ts';

test('retention display picks exact units without rounding imported values',()=>{
 for(const [key,value,expected] of [
  ['recentSeconds',86400,{amount:'1',unit:'d'}],['metricRetentionSeconds',2592000,{amount:'30',unit:'d'}],
  ['recentBytes',268435456,{amount:'256',unit:'MiB'}],['anomalyBytes',67108864,{amount:'64',unit:'MiB'}],
  ['recentSeconds',61,{amount:'61',unit:'s'}],['recentBytes',1048577,{amount:'1048577',unit:'B'}],
  ['anomalyBeforeSeconds',0,{amount:'0',unit:'s'}],['recentBytes',Number.MAX_SAFE_INTEGER,{amount:String(Number.MAX_SAFE_INTEGER),unit:'B'}],
 ]){
  assert.deepEqual(initialQuantity(value,retentionFields[key]),expected);
  assert.deepEqual(parseQuantity(expected,retentionFields[key]),{value});
 }
});

test('retention unit conversion uses exact base integers and respects host field bounds',()=>{
 for(const [key,amount,unit,value] of [
  ['recentSeconds','0.5','h',1800],['recentBytes','1.5','MiB',1572864],['recentBytes','0.0009765625','KiB',1],
  ['anomalyAfterSeconds','0','s',0],['historyRuns','4294967295','次',4294967295],['recentSeconds','00030','m',1800],
 ])assert.deepEqual(parseQuantity({amount,unit},retentionFields[key]),{value});
 for(const [key,amount,unit] of [
  ['recentSeconds','0','s'],['recentSeconds','0.1','s'],['recentSeconds','49711','d'],['recentBytes','9007199254740992','B'],
  ['recentBytes','0.1','B'],['historyRuns','0','次'],['historyRuns','1.5','次'],['historyRuns','4294967296','次'],
  ['anomalyBeforeSeconds','-1','s'],['recentSeconds','','s'],['recentBytes','1.','MiB'],['recentSeconds','1e3','s'],
 ])assert.ok(parseQuantity({amount,unit},retentionFields[key]).error,`${key}: ${amount} ${unit}`);
});

test('unfinished retention drafts survive navigation while malformed cached drafts cannot rewrite configuration',()=>{
 const field=retentionFields.recentBytes;
 assert.deepEqual(readQuantity(268435456,JSON.stringify({amount:'1.',unit:'GiB'}),field),{amount:'1.',unit:'GiB'});
 for(const invalid of ['{', 'null','{"amount":5,"unit":"MiB"}','{"amount":"5","unit":"invalid"}'])assert.deepEqual(readQuantity(268435456,invalid,field),{amount:'256',unit:'MiB'});
});
