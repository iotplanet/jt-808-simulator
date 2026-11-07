import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {addScenarioStep,deleteScenarioStep,duplicateScenarioStep,moveScenarioStep,patchScenario,readVisualScenario,renameScenarioStep,scenarioStepLabel,scenarioStepTitle,visibleScenarioRequests} from '../src/scenario-visual-model.ts';
import {inspectScenarioText,stepDefinitions} from '../src/scenario-authoring.ts';

const source=readFileSync(new URL('../../../examples/scenarios/register-location.json',import.meta.url),'utf8');
const document=steps=>JSON.stringify({formatVersion:1,name:'visual-test',steps});
const step=(id,type='delay')=>({id,type,...(type==='delay'?{duration:'1s'}:{})});
const precise='{ "formatVersion":1,"name":"exact","variables":{"u64":18446744073709551615,"exp":1.234567890123456789e+20,"negative":-0},"custom":{"a":"\\u0031"},"steps":[{"id":"one","type":"delay","duration":"1s","extra":18446744073709551614},{"id":"two","type":"disconnect"}]}';
function checkPrecise(text){for(const token of ['18446744073709551615','1.234567890123456789e+20','18446744073709551614'])assert.ok(text.includes(token),token);assert.match(text,/"negative"\s*:\s*-0/);assert.match(text,/"a"\s*:\s*"\\u0031"/);}

test('visual patches and moves preserve untouched exact JSON tokens and unknown fields',()=>{
 assert.equal(readVisualScenario(precise).issue,undefined);
 let text=patchScenario(precise,['name'],'"renamed"');checkPrecise(text);
 text=patchScenario(text,['variables','newValue'],'18446744073709551613');checkPrecise(text);assert.ok(text.includes('18446744073709551613'));
 text=moveScenarioStep(text,['steps',0],['steps'],2).text;
 checkPrecise(text);assert.equal(JSON.parse(text).steps[1].id,'one');
 const noOp=moveScenarioStep(precise,['steps',0],['steps'],1).text;assert.equal(noOp,precise);
 assert.equal(patchScenario(precise,['notPresent'],undefined),precise);
});

test('all supported actions can be inserted with unique nested identifiers',()=>{
 let text=document([]);
 for(const definition of stepDefinitions){text=addScenarioStep(text,['steps'],JSON.parse(text).steps.length,definition.type).text;text=addScenarioStep(text,['steps'],JSON.parse(text).steps.length,definition.type).text;}
 const scene=readVisualScenario(text);assert.equal(scene.issue,undefined);
 assert.equal(new Set(scene.steps.map(step=>step.id)).size,scene.steps.length);
 for(const definition of stepDefinitions)assert.equal(scene.steps.filter(step=>step.type===definition.type).length>=2,true);
});

test('all actions support optional display aliases independently from stable IDs and references',()=>{
 let text=document([]);
 for(const definition of stepDefinitions)text=addScenarioStep(text,['steps'],JSON.parse(text).steps.length,definition.type).text;
 for(const item of readVisualScenario(text).steps){
  const fallback=stepDefinitions.find(definition=>definition.type===item.type).title;
  assert.equal(scenarioStepTitle(item),fallback);assert.equal(scenarioStepLabel(item),item.id);
  text=patchScenario(text,[...item.path,'alias'],JSON.stringify('  中文别名 🚦  '));
 }
 for(const item of readVisualScenario(text).steps){assert.equal(scenarioStepTitle(item),'中文别名 🚦');assert.equal(scenarioStepLabel(item),`中文别名 🚦 · ${item.id}`);}
 let edited=patchScenario(precise,['steps',0,'alias'],'"注册前等待"');checkPrecise(edited);
 const renamed=renameScenarioStep(edited,['steps',0],'renamed');assert.equal(JSON.parse(renamed).steps[0].alias,'注册前等待');checkPrecise(renamed);
 const moved=moveScenarioStep(renamed,['steps',0],['steps'],2);assert.equal(JSON.parse(moved.text).steps[1].alias,'注册前等待');checkPrecise(moved.text);
 const copy=duplicateScenarioStep(moved.text,moved.path);assert.equal(JSON.parse(copy.text).steps[2].alias,'注册前等待');assert.notEqual(JSON.parse(copy.text).steps[1].id,JSON.parse(copy.text).steps[2].id);
 edited=patchScenario(edited,['steps',0,'alias'],undefined);assert.equal(Object.hasOwn(JSON.parse(edited).steps[0],'alias'),false);checkPrecise(edited);
 for(const alias of ['', '  '])assert.equal(scenarioStepTitle({type:'delay',alias}),'等待一段时间');
 assert.equal(scenarioStepTitle({type:'futureAction',alias:''}),'futureAction');
});

test('duplicating a nested sequence remaps internal requests and preserves external references and exact values',()=>{
 let text=patchScenario(source,['steps',6,'steps',0,'custom'],'18446744073709551615');
 text=patchScenario(text,['steps',6,'steps',2],'{"id":"wait-outer","type":"wait","request":"authenticate","timeout":"1s"}');
 const next=duplicateScenarioStep(text,['steps',6]),body=JSON.parse(next.text),copy=body.steps[7];
 assert.deepEqual(next.path,['steps',7]);assert.equal(copy.steps[1].request,copy.steps[0].id);assert.notEqual(copy.steps[0].id,'heartbeat');assert.equal(copy.steps[2].request,'authenticate');
 assert.ok(next.text.includes('18446744073709551615'));
 assert.equal(readVisualScenario(next.text).steps.length,new Set(readVisualScenario(next.text).steps.map(step=>step.id)).size);
});

test('reparenting handles shifted ancestors in both directions and rejects self-descendants',()=>{
 const loop={id:'loop',type:'loop',count:2,steps:[step('inner')]};
 const text=document([step('first'),loop,step('last')]);
 const into=moveScenarioStep(text,['steps',0],['steps',1,'steps'],1);
 assert.deepEqual(into.path,['steps',0,'steps',1]);assert.deepEqual(JSON.parse(into.text).steps[0].steps.map(s=>s.id),['inner','first']);
 const out=moveScenarioStep(into.text,into.path,['steps'],0);assert.deepEqual(out.path,['steps',0]);assert.deepEqual(JSON.parse(out.text).steps.map(s=>s.id),['first','loop','last']);
 assert.throws(()=>moveScenarioStep(text,['steps',1],['steps',1,'steps'],0),/自身/);
 const backwards=moveScenarioStep(text,['steps',2],['steps',1,'steps'],0);assert.deepEqual(backwards.path,['steps',1,'steps',0]);assert.equal(JSON.parse(backwards.text).steps[1].steps[0].id,'last');
});

test('renaming rewrites request references, order and scope errors remain visible after moves and deletion',()=>{
 let text=renameScenarioStep(source,['steps',1],'register-renamed');let scene=readVisualScenario(text);
 assert.equal(JSON.parse(text).steps[2].request,'register-renamed');assert.equal(JSON.parse(text).steps[3].request,'register-renamed');
 assert.deepEqual(visibleScenarioRequests(scene,['steps',6,'steps',1]),['register-renamed','authenticate','heartbeat']);
 assert.throws(()=>renameScenarioStep(text,['steps',1],'authenticate'),/已存在/);
 text=moveScenarioStep(text,['steps',2],['steps'],1).text;assert.ok(inspectScenarioText(text).some(item=>item.path==='steps[1].request'));
 text=deleteScenarioStep(source,['steps',1]);assert.ok(inspectScenarioText(text).some(item=>item.path==='steps[1].request'));
});

test('invalid, duplicate-key and oversized documents fall back without modifying source',()=>{
 for(const text of ['{"steps":',document([null]),'{"formatVersion":1,"name":"x","name":"y","steps":[]}',document([{id:'a',type:'loop',count:1,steps:{}}]),' '.repeat(1024*1024+1)]){
  const before=text;const scene=readVisualScenario(text);assert.ok(scene.issue);assert.equal(text,before);
 }
 assert.equal(readVisualScenario(document([{id:'future',type:'futureAction',value:42}])).steps[0].type,'futureAction');
 assert.throws(()=>patchScenario(source,['name'],'{"bad":'),/JSON/);
});
