import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advancedSource,editAdvancedField,editAdvancedJson,inspectAdvanced,hasAdvancedFormError} from '../src/advanced-settings-model.ts';
import {initialProject} from '../src/project-state.ts';

const draft=()=>({baseRevision:1,name:'配置测试',description:'',config:structuredClone(initialProject),dirty:false});
test('advanced JSON keeps exact string seeds, offsets and unrelated token text across form edits',()=>{
 const source='{\n "seed": "00018446744073709551615", "fixedTime":"2026-11-12T10:20:30.123456+08:00", "timezone":"+08:00"\n}';
 let state=editAdvancedJson(draft(),'generation',source);
 assert.equal(state.config.profile.generation.seed,'00018446744073709551615');
 state=editAdvancedField(state,'generation','timezone','+09:30','"+09:30"');
 assert.equal(advancedSource(state,'generation'),source.replace('"timezone":"+08:00"','"timezone":"+09:30"'));
 assert.equal(state.config.profile.generation.fixedTime,'2026-11-12T10:20:30.123456+08:00');
 assert.equal(state.config.profile.limits,undefined);
});
test('advanced editor rejects lossy, duplicate, unknown and invalid values while keeping the exact source',()=>{
 for(const [section,source] of [
  ['generation','{"seed":18446744073709551615}'],['generation','{"seed":"18446744073709551616"}'],
  ['generation','{"seed":"-1"}'],['generation','{"seed":"1e3"}'],['generation','{"timezone":"+24:00"}'],
  ['generation','{"fixedTime":"2026-02-30T00:00:00+08:00"}'],['generation','{"fixedTime":"2026-11-12T00:00:00"}'],
  ['limits','{"maxWireFrameBytes":9007199254740993}'],['limits','{"maxBodyBytesPerFrame":1024}'],
  ['limits','{"connectTimeout":"0s"}'],['limits','{"connectTimeout":"18446744073709552s"}'],
  ['limits','{"initialBackoff":"31s"}'],['limits','{"businessRetries":1.5}'],
  ['limits','{"businessRetries":0,"businessRetries":1}'],['limits','{"unknown":18446744073709551615}'],
  ['limits','null'],['limits','[]'],['limits','{'],
 ]){
  const original=draft(),next=editAdvancedJson(original,section,source);
  assert.ok(inspectAdvanced(section,source).error,source);assert.equal(next.config,original.config);
  assert.equal(advancedSource(next,section),source);assert.ok(Object.keys(next.editorErrors).length);
 }
 assert.deepEqual(inspectAdvanced('limits','{}'),{value:{}});
 assert.equal(inspectAdvanced('limits','{"businessRetries":0,"maxWireFrameBytes":3,"connectTimeout":"18446744073709551615ms"}').error,undefined);
});
test('incomplete form edits cannot be overwritten or silently submitted through JSON editing',()=>{
 let state=editAdvancedField(draft(),'limits','connectTimeout','s','"s"');
 assert.ok(hasAdvancedFormError(state,'limits'));assert.equal(state.editorText['advanced.limits.connectTimeout'],'s');
 assert.equal(editAdvancedJson(state,'limits','{}'),state);
 // The other section remains independently editable.
 state=editAdvancedJson(state,'generation','{"seed":"18446744073709551615"}');
 assert.ok(hasAdvancedFormError(state,'limits'));assert.equal(state.config.profile.generation.seed,'18446744073709551615');
 state=editAdvancedField(state,'limits','connectTimeout','0009s','"0009s"');
 assert.equal(hasAdvancedFormError(state,'limits'),false);assert.equal(state.config.profile.limits.connectTimeout,'0009s');
 const next=editAdvancedJson(state,'limits','{"connectTimeout":"12s"}');
 assert.equal(next.editorText['advanced.limits.connectTimeout'],undefined);assert.equal(next.config.profile.limits.connectTimeout,'12s');
 const invalid=editAdvancedJson(next,'limits','{"connectTimeout":');
 const guarded=editAdvancedField(invalid,'limits','responseTimeout','6s','"6s"');
 assert.equal(guarded,invalid);assert.equal(advancedSource(guarded,'limits'),'{"connectTimeout":');
});
