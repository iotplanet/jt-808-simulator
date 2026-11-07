import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {builtinScenarios,commonScenarioVersions,projectScenarioChoices,resolveScenario,scenarioChoices,scenarioIssue,scenarioTitle} from '../src/scenario-catalog.ts';

test('discoverable built-ins match the Rust executor and advertise actual edition restrictions',()=>{
 const rust=readFileSync(new URL('../../../crates/jt808-scenario/src/generation.rs',import.meta.url),'utf8');
 const names=[...rust.slice(rust.indexOf('let kind = match name')).matchAll(/"([a-z-]+)" =>/g)].map(match=>`builtin:${match[1]}`);
 assert.deepEqual(builtinScenarios.map(choice=>choice.reference),names);
 for(const choice of builtinScenarios){
  assert.equal(scenarioIssue(choice,['2013','2019']),undefined);
  if(choice.reference==='builtin:register-location')assert.equal(scenarioIssue(choice,['2011']),undefined);
  else assert.match(scenarioIssue(choice,['2011']),/2011 不支持 0x0704/);
 }
});

test('common scenario compatibility ignores groups which explicitly override it',()=>{
 const groups=[{version:'2011'},{version:'2013'},{version:'2019'},{version:'2019'}];
 const batch=resolveScenario('builtin:batch-location-normal',builtinScenarios);
 assert.deepEqual(commonScenarioVersions(groups),['2011','2013','2019']);
 assert.match(scenarioIssue(batch,commonScenarioVersions(groups)),/2011/);
 const overrides=[{version:'2011',scenario:'builtin:register-location'},...groups.slice(1)];
 assert.deepEqual(commonScenarioVersions(overrides),['2013','2019']);
 assert.equal(scenarioIssue(batch,commonScenarioVersions(overrides)),undefined);
 assert.equal(scenarioIssue(batch,commonScenarioVersions([{version:'2011',scenario:'builtin:register-location'}])),undefined);
 // An invalid explicit empty value must not be presented as inheritance.
 assert.deepEqual(commonScenarioVersions([{version:'2011',scenario:''}]),[]);
});

test('project metadata preserves original source and distinguishes identical display names by path',()=>{
 const source='{ "formatVersion":1,"name":"位置场景","variables":{"seed":18446744073709551615},"steps":[] }';
 const resources={'scenarios/a.json':source,'scenarios/b.json':source};
 const choices=projectScenarioChoices(resources);
 assert.equal(choices.length,2);assert.equal(choices[0].title,choices[1].title);assert.notEqual(choices[0].reference,choices[1].reference);
 assert.match(choices[0].description,/0 个顶层步骤/);assert.equal(choices[0].issue,undefined);
 assert.equal(resources['scenarios/a.json'],source);
 assert.equal(scenarioTitle('scenarios/a.json',choices),'位置场景');
 // Custom scenes are not claimed compatible: the Rust preflight owns this check.
 assert.equal(choices[0].versions,undefined);assert.match(choices[0].description,/以预检为准/);
});

test('malformed or non-scenario resources and missing current references remain explicit',()=>{
 const resources={
  'bad.json':'{"formatVersion":1,',
  'profile.json':'{"formatVersion":1,"name":"profile","groups":[]}',
  'null.json':'null',
  'array.json':'[]',
  'future.json':'{"formatVersion":2,"name":"future","steps":[]}',
  'empty-name.json':'{"formatVersion":1,"name":"  ","steps":[]}',
  'builtin:register-location':'{"formatVersion":1,"name":"spoofed","steps":[]}',
 };
 const choices=scenarioChoices(resources);
 assert.equal(choices.filter(choice=>choice.source==='project').length,6);
 for(const choice of choices.filter(choice=>choice.source==='project'))assert.ok(scenarioIssue(choice,['2019']));
 assert.notEqual(resolveScenario('builtin:register-location',choices).title,'spoofed');
 assert.equal(resolveScenario('builtin:unknown',choices).source,'missing');
 assert.match(resolveScenario('builtin:unknown',choices).issue,/内置场景不存在/);
 assert.match(resolveScenario('scenarios/deleted.json',choices).issue,/项目中没有/);
 assert.equal(scenarioTitle('scenarios/deleted.json',choices),'scenarios/deleted.json');
 assert.match(resolveScenario(undefined,choices).issue,/请选择/);
});
