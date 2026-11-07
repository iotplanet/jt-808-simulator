import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject} from '../src/project-state.ts';
import {selectSharedScenario,sharedScenarioIssue,sharedScenarioPath} from '../src/project-scenario-selection.ts';
import {formatDateTime} from '../src/display-time.ts';

const exact='{\n "formatVersion":1,"name":"公共位置","variables":{"seed":18446744073709551615},"steps":[]\n}';
function scene(overrides={}){return {id:'public-scene',kind:'scenario',name:'公共位置',description:'',revision:1,latestRevision:2,createdAt:'2026-11-07T12:12:03.007Z',updatedAt:'2026-11-07T12:12:03.007Z',deleted:false,compatibleVersions:['2011','2013','2019'],data:{kind:'scenario',content:exact},...overrides};}
function host(resource){
 const calls=[];
 return {calls,adapter:{call:async(operation,input)=>{
  calls.push({operation,input:structuredClone(input)});
  if(operation==='sharedResourceGet'){assert.equal(input.revision,resource.revision);return resource;}
  assert.equal(operation,'sharedResourceApply');assert.equal(input.revision,resource.revision);
  const config=structuredClone(input.config);
  config.resources[input.target.path]=resource.data.content;
  config.resourceBindings=[...(config.resourceBindings??[]).filter(binding=>binding.target.type!=='scenario'||binding.target.path!==input.target.path),{target:input.target,resourceId:resource.id,revision:resource.revision,name:resource.name}];
  return config;
 }}};
}

test('common selection fixes the chosen revision and preserves exact JSON without changing the original draft',async()=>{
 const config=structuredClone(initialProject),before=structuredClone(config),resource=scene(),{adapter,calls}=host(resource);
 const next=await selectSharedScenario(adapter,config,resource,['2011','2013','2019']);
 assert.deepEqual(calls.map(call=>[call.operation,call.input.revision]),[['sharedResourceGet',1],['sharedResourceApply',1]]);
 assert.equal(next.resources[next.profile.scenario],exact);
 assert.deepEqual(next.resourceBindings,[{target:{type:'scenario',path:next.profile.scenario},resourceId:resource.id,revision:1,name:'公共位置'}]);
 assert.deepEqual(next.profile.groups,before.profile.groups);assert.deepEqual(config,before);
});

test('group selection reuses the identical pinned scene and leaves the common scene and other groups alone',async()=>{
 const config=structuredClone(initialProject),resource=scene(),{adapter}=host(resource);
 config.resources['scenarios/fixed.json']=exact;
 config.resourceBindings=[{target:{type:'scenario',path:'scenarios/fixed.json'},resourceId:resource.id,revision:1,name:resource.name}];
 const next=await selectSharedScenario(adapter,config,resource,['2013'],1);
 assert.equal(next.profile.groups[1].scenario,'scenarios/fixed.json');
 assert.equal(next.profile.scenario,config.profile.scenario);assert.deepEqual(next.profile.groups[0],config.profile.groups[0]);assert.deepEqual(next.profile.groups[2],config.profile.groups[2]);
 assert.deepEqual(Object.keys(next.resources),['scenarios/fixed.json']);assert.equal(next.resourceBindings.length,1);
});

test('a newer scene version gets a separate path without updating groups pinned to the old version',async()=>{
 const original=structuredClone(initialProject),v1=scene();
 const first=await selectSharedScenario(host(v1).adapter,original,v1,['2011']);
 first.profile.groups[0].scenario=first.profile.scenario;
 const v2=scene({revision:2,data:{kind:'scenario',content:exact.replace('公共位置','公共位置 v2')}});
 const next=await selectSharedScenario(host(v2).adapter,first,v2,['2013'],1);
 assert.notEqual(next.profile.groups[1].scenario,first.profile.scenario);
 assert.equal(next.profile.groups[0].scenario,first.profile.scenario);assert.equal(next.profile.scenario,first.profile.scenario);
 assert.equal(next.resources[first.profile.scenario],exact);assert.equal(next.resources[next.profile.groups[1].scenario],v2.data.content);
 assert.deepEqual(next.resourceBindings.map(binding=>binding.revision),[1,2]);
});

test('public scene selection never replaces a local resource with a colliding generated path',async()=>{
 const config=structuredClone(initialProject),resource=scene({id:'public/scene'}),{adapter}=host(resource);
 const occupied=sharedScenarioPath(config,resource),second=occupied.replace('.json','-2.json');config.resources[occupied]='local source';config.resources[second]='another source';
 const next=await selectSharedScenario(adapter,config,resource,['2019']);
 assert.equal(next.profile.scenario,occupied.replace('.json','-3.json'));assert.equal(next.resources[occupied],'local source');assert.equal(next.resources[second],'another source');
});

test('library paths expose creation time with a short stable suffix and keep legacy bindings intact',()=>{
 const config=structuredClone(initialProject),resource=scene({id:'92818-1794050857633591000-9255'});
 const path=sharedScenarioPath(config,resource);
 assert.match(path,/^scenarios\/library-\d{8}-\d{9}-[0-9a-f]{8}-v1\.json$/);
 const prefix=formatDateTime(resource.createdAt).replace(/[-:.]/g,'').replace(' ','-');assert.ok(path.startsWith(`scenarios/library-${prefix}-`));assert.ok(path.includes('007-'));
 assert.equal(sharedScenarioPath(config,resource),path);
 assert.equal(sharedScenarioPath(config,{...resource,revision:2}),path.replace('-v1.json','-v2.json'));
 assert.notEqual(sharedScenarioPath(config,{...resource,id:'another-resource'}),path);
 assert.notEqual(sharedScenarioPath(config,scene({id:'public/scene'})),sharedScenarioPath(config,scene({id:'public_scene'})));
 const legacy='scenarios/library-92818-1794050857633591000-9255-v1.json';config.resources[legacy]=exact;
 config.resourceBindings=[{target:{type:'scenario',path:legacy},resourceId:resource.id,revision:1,name:resource.name}];
 assert.equal(sharedScenarioPath(config,resource),legacy);assert.equal(config.resources[legacy],exact);
 assert.notEqual(sharedScenarioPath(config,{...resource,revision:2}),legacy);
});

test('deleted, wrong-kind and incompatible fixed versions are rejected without applying to the draft',async()=>{
 const config=structuredClone(initialProject),before=structuredClone(config);
 const cases=[
  [scene({deleted:true}),/已删除或不可用/],
  [scene({kind:'server',data:{kind:'server',host:'localhost',tcpPort:3927,udpPort:3721}}),/已删除或不可用/],
  [scene({compatibleVersions:['2013','2019']}),/当前终端包含不兼容版本/],
 ];
 for(const [details,message] of cases){
  const {adapter,calls}=host(details);
  await assert.rejects(selectSharedScenario(adapter,config,scene(),['2011']),message);
  assert.deepEqual(calls.map(call=>call.operation),['sharedResourceGet']);assert.deepEqual(config,before);
 }
 // A compatibility list is scoped to the actual target, not all project groups.
 assert.equal(sharedScenarioIssue(scene({compatibleVersions:['2013','2019']}),['2013']),undefined);
 assert.equal(sharedScenarioIssue(scene({compatibleVersions:['2013','2019']}),[]),undefined);
});

test('removed groups and host failures leave the original project draft intact',async()=>{
 const config=structuredClone(initialProject),before=structuredClone(config),resource=scene(),{adapter,calls}=host(resource);
 await assert.rejects(selectSharedScenario(adapter,config,resource,['2019'],99),/终端分组已变化/);assert.equal(calls.length,0);
 for(const failure of ['sharedResourceGet','sharedResourceApply']){
  const failing={call:async(operation,input)=>{if(operation===failure)throw new Error('host unavailable');return adapter.call(operation,input);}};
  await assert.rejects(selectSharedScenario(failing,config,resource,['2019']),/host unavailable/);assert.deepEqual(config,before);
 }
});
