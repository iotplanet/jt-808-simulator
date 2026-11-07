import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createScenarioTemplate,inspectScenarioText,newBlankScenario,newScenarioTemplate,scenarioTemplates,stepDefinitions,templateCommonIssue,templateErrors} from '../src/scenario-authoring.ts';

const walk=steps=>steps.flatMap(step=>[step,...(step.steps?walk(step.steps):[])]);
const scene=steps=>JSON.stringify({formatVersion:1,name:'test',steps},null,2);

test('all templates include complete interaction sequences, independent heartbeats and valid local structure',()=>{
 for(const template of scenarioTemplates){
  const options=newScenarioTemplate({},template.id);
  assert.deepEqual(templateErrors(options,{},['2011','2013','2019']),[]);
  const text=createScenarioTemplate(options),document=JSON.parse(text),steps=walk(document.steps);
  assert.deepEqual(inspectScenarioText(text),[],template.id);
  assert.equal(document.name,template.title);
  if(template.id==='connection-smoke'){
   assert.deepEqual(steps.map(step=>step.type),['connect','delay','disconnect']);continue;
  }
  assert.deepEqual(document.steps.slice(0,6).map(step=>step.type),['connect','send','wait','extract','send','wait']);
  const registration=steps.find(step=>step.id==='register');assert.equal(registration.bindings['/data'],'terminal.registration');
  const extraction=steps.find(step=>step.type==='extract');assert.equal(extraction.path,'/body/data/authenticationCode');
  const auth=steps.find(step=>step.id==='authenticate');assert.equal(auth.bindings['/data/authenticationCode'],extraction.variable);assert.equal(auth.bindings['/data/imei'],'terminal.imei');
  assert.equal(steps.find(step=>step.id==='heartbeats').interval,'30s');
  const generation=steps.find(step=>step.type==='generateLocation');
  assert.equal(generation.config.latitudeStep,0);assert.equal(generation.config.longitudeStep,0);
  if(template.id.startsWith('batch-')){
   const kind=template.id==='batch-location-blind'?'blindArea':'normal';
   assert.equal(generation.config.count,10);assert.equal(generation.config.batchKind,kind);
   assert.equal(steps.find(step=>step.id==='batch').message.data.kind,kind);
  }
 }
});

test('form parameters map to exact protocol units and do not mutate canonical examples',()=>{
 const original=readFileSync(new URL('../../../examples/scenarios/batch-location-normal.json',import.meta.url),'utf8');
 const options={...newScenarioTemplate({},'batch-location-blind'),name:'负坐标测试',latitude:'-33.123456',longitude:'-151.654321',heartbeatInterval:'2m',locationInterval:'500ms',count:'23'};
 const document=JSON.parse(createScenarioTemplate(options)),steps=walk(document.steps);
 const generation=steps.find(step=>step.type==='generateLocation');
 assert.deepEqual([generation.config.base.latitude,generation.config.base.longitude,generation.config.base.status],[33123456,151654321,15]);
 assert.equal(generation.config.count,23);assert.equal(steps.find(step=>step.id==='heartbeats').interval,'2m');assert.equal(steps.find(step=>step.id==='batches').interval,'500ms');
 const normal=JSON.parse(createScenarioTemplate(newScenarioTemplate({},'batch-location-normal')));
 assert.equal(walk(normal.steps).find(step=>step.type==='generateLocation').config.count,10);
 assert.equal(readFileSync(new URL('../../../examples/scenarios/batch-location-normal.json',import.meta.url),'utf8'),original);
});

test('creation rejects invalid inputs and collisions; edition restrictions apply only when assigning public scene',()=>{
 const existing={'scenarios/main.json':'original','scenarios/main-2.json':'keep'};
 const blank=newBlankScenario(existing);
 assert.equal(blank.name,'scenarios/main-3.json');assert.deepEqual(JSON.parse(blank.content),{formatVersion:1,name:'新场景',steps:[]});assert.deepEqual(existing,{'scenarios/main.json':'original','scenarios/main-2.json':'keep'});
 assert.equal(newBlankScenario({}).name,'scenarios/main.json');
 const resources={'scenarios/location.json':'old','scenarios/location-2.json':'old'};
 assert.equal(newScenarioTemplate(resources).path,'scenarios/location-3.json');
 const defaults=newScenarioTemplate({});
 for(const [key,value]of [['name','  '],['path','../a.json'],['path','/a.json'],['path','scenes//a.json'],['path','C:a.json'],['path','x.txt'],['path','中'.repeat(80)+'.json'],['heartbeatInterval','0s'],['locationInterval','1.5s'],['locationInterval','18446744073709551616ms'],['latitude','90.000001'],['latitude','NaN'],['longitude','180.0000001']]){
  assert.ok(templateErrors({...defaults,[key]:value},{},[]).length,`${key}=${value}`);
 }
 assert.ok(templateErrors(defaults,resources,[]).some(error=>error.includes('已存在')));
 for(const count of ['0','-1','1.5','65536','Infinity'])assert.ok(templateErrors({...defaults,template:'batch-location-normal',count},{},[]).some(error=>error.includes('点数')));
 const batch=newScenarioTemplate({},'batch-location-normal');
 assert.deepEqual(templateErrors(batch,{},['2011']),[]);
 assert.match(templateCommonIssue(batch,['2011']),/2011/);
 assert.ok(templateErrors({...batch,useCommon:true},{},['2011']).some(error=>error.includes('2011')));
 assert.deepEqual(templateErrors({...batch,useCommon:true},{},['2013','2019']),[]);
 assert.deepEqual(templateErrors({...defaults,latitude:'-90',longitude:'180',heartbeatInterval:'00001s'},{},[]),[]);
});

test('step reference covers every Rust action and required schema fields',()=>{
 const rust=readFileSync(new URL('../../../crates/jt808-scenario/src/document.rs',import.meta.url),'utf8');
 const actions=rust.slice(rust.indexOf('pub enum StepAction'),rust.indexOf('pub enum FailureStrategy'));
 const names=[...actions.matchAll(/^    ([A-Z]\w+)(?:,| \{)/gm)].map(([,name])=>name[0].toLowerCase()+name.slice(1));
 assert.deepEqual([...stepDefinitions.map(item=>item.type)].sort(),names.sort());
 for(const item of stepDefinitions){
  assert.equal(item.example.type,item.type);assert.ok(item.description);
  for(const field of item.fields){assert.ok(field.description);if(!field.optional)assert.ok(Object.hasOwn(item.example,field.key),`${item.type}.${field.key}`);}
 }
});

test('editing diagnostics explain syntax, missing fields, duplicate IDs and out-of-scope requests with positions',()=>{
 for(const text of ['{"formatVersion":1,','{"formatVersion":1, /* comment */ "name":"a", "steps":[]}','{"formatVersion":1,"name":"a","steps":[],}'])assert.equal(inspectScenarioText(text)[0].tone,'error');
 const text=scene([{id:'same',type:'connect'},{id:'same',type:'wait',request:'missing'},{id:'bad',type:'periodic',interval:'0s',steps:[],typo:true}]);
 const diagnostics=inspectScenarioText(text);
 assert.ok(diagnostics.some(item=>item.path==='steps[1].id'&&item.message.includes('重复')&&item.line>1));
 assert.ok(diagnostics.some(item=>item.path==='steps[1].timeout'&&item.message.includes('必填')));
 assert.ok(diagnostics.some(item=>item.path==='steps[1].request'&&item.message.includes('先前发送')));
 assert.ok(diagnostics.some(item=>item.path==='steps[2].interval'));
 assert.ok(diagnostics.some(item=>item.path==='steps[2].typo'));
 const scoped=inspectScenarioText(scene([{id:'outer',type:'send',message:{type:'heartbeat'}},{id:'loop',type:'loop',count:2,steps:[{id:'inner',type:'send',message:{type:'heartbeat'}},{id:'wait-outer',type:'wait',request:'outer',timeout:'1s'}]},{id:'outside',type:'wait',request:'inner',timeout:'1s'}]));
 assert.deepEqual(scoped.map(item=>item.path),['steps[2].request']);
 assert.equal(inspectScenarioText(scene([]))[0].tone,'warning');
});

test('local checks accept supported Hex whitespace and preserve original precise JSON text',()=>{
 assert.deepEqual(inspectScenarioText(scene([{id:'raw',type:'rawSend',hex:'7E 00\n00 7E',response:null}])),[]);
 assert.ok(inspectScenarioText(scene([{id:'raw',type:'rawSend',hex:'7E 0'}])).some(item=>item.path==='steps[0].hex'));
 assert.ok(inspectScenarioText(scene([{id:'read',type:'extract',request:'missing',path:'body/~2',variable:'terminal.bad'}])).some(item=>item.path==='steps[0].path'));
 const source='{ "formatVersion":1,"name":"精确数值","variables":{"seed":18446744073709551615},"steps":[{"id":"pause","type":"delay","duration":"0ms"}] }';
 const before=source;assert.deepEqual(inspectScenarioText(source),[]);assert.equal(source,before);
});

test('step aliases accept repeated Unicode display names and reject non-text values',()=>{
 for(const alias of ['', '  ', '注册前等待 5 秒 🚦'])assert.deepEqual(inspectScenarioText(scene([{id:'one',alias,type:'delay',duration:'5s'},{id:'two',alias,type:'disconnect'}])),[]);
 for(const alias of [42,false,null,{},[]]){
  const diagnostics=inspectScenarioText(scene([{id:'one',alias,type:'delay',duration:'5s'}]));
  assert.deepEqual(diagnostics.map(item=>item.path),['steps[0].alias']);assert.match(diagnostics[0].message,/字符串/);
 }
 for(const definition of stepDefinitions){
  const diagnostics=inspectScenarioText(scene([{...definition.example,alias:'自定义别名'}]));
  assert.ok(!diagnostics.some(item=>item.path.endsWith('.alias')),definition.type);
 }
});
