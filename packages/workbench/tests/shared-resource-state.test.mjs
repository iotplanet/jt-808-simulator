import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject} from '../src/project-state.ts';
import {bindingFor,detachResource,remapGroupBindings,resourceDraftChanged,sameTarget,targetLabel} from '../src/shared-resource-state.ts';

function config(){const config=structuredClone(initialProject);config.resources['scenarios/exact.json']='{"formatVersion":1,"name":"exact","variables":{"seed":18446744073709551615},"steps":[]}';config.resourceBindings=[{target:{type:'commonServer'},resourceId:'dev',revision:1,name:'dev'},{target:{type:'groupServer',index:0},resourceId:'dev',revision:1,name:'dev',inherited:true},{target:{type:'groupServer',index:1},resourceId:'independent',revision:2,name:'other'},{target:{type:'groupServer',index:2},resourceId:'dev',revision:1,name:'dev',inherited:true},{target:{type:'scenario',path:'scenarios/exact.json'},resourceId:'scene',revision:4,name:'exact'}];return config;}

test('detaching a source preserves concrete project data and makes inherited groups independent',()=>{
 const before=config();delete before.serverDefaults;const after=detachResource(before,{type:'commonServer'});
 assert.equal(bindingFor(after,{type:'commonServer'}),undefined);assert.equal(bindingFor(before,{type:'commonServer'}).resourceId,'dev');
 assert.equal(bindingFor(after,{type:'groupServer',index:0}).inherited,false);assert.equal(bindingFor(after,{type:'groupServer',index:1}).resourceId,'independent');
 assert.deepEqual(after.profile,before.profile);assert.equal(after.resources['scenarios/exact.json'],before.resources['scenarios/exact.json']);
 const scene=detachResource(before,{type:'scenario',path:'scenarios/exact.json'});assert.equal(scene.resourceBindings.length,4);assert.equal(scene.resources['scenarios/exact.json'],before.resources['scenarios/exact.json']);
});

test('group removal and edits preserve the correct indexed server bindings',()=>{
 const before=config();const removed=remapGroupBindings(before,[before.profile.groups[0],before.profile.groups[2]]);
 assert.equal(bindingFor(removed,{type:'groupServer',index:1}).resourceId,'dev');assert.equal(bindingFor(removed,{type:'groupServer',index:2}),undefined);
 assert.equal(removed.resourceBindings.filter(binding=>binding.resourceId==='independent').length,0);
 const edited=remapGroupBindings(before,before.profile.groups.map((group,index)=>index===1?{...group,name:'renamed'}:group));assert.equal(bindingFor(edited,{type:'groupServer',index:1}).resourceId,'independent');
 const appended=remapGroupBindings(before,[...before.profile.groups,{...before.profile.groups[2],name:'new'}]);assert.equal(appended.resourceBindings.length,before.resourceBindings.length);
});

test('binding destinations remain distinct and user labels are readable',()=>{
 assert.equal(sameTarget({type:'groupServer',index:0},{type:'groupServer',index:1}),false);assert.equal(sameTarget({type:'commonServer'},{type:'commonServer'}),true);
 assert.equal(sameTarget({type:'scenario',path:'a'},{type:'scenario',path:'b'}),false);assert.equal(targetLabel({type:'groupServer',index:2}),'分组 3 服务器');
 const legacy=structuredClone(initialProject);assert.equal(bindingFor(legacy,{type:'commonServer'}),undefined);assert.deepEqual(remapGroupBindings(legacy,legacy.profile.groups).profile,legacy.profile);
});


test('resource dirty state compares source exactly and clears when changes are reverted',()=>{
 const saved={name:'位置场景',description:'说明',content:'{"seed":18446744073709551615}'};
 assert.equal(resourceDraftChanged({...saved},saved),false);
 assert.equal(resourceDraftChanged({...saved,name:'新名称'},saved),true);
 assert.equal(resourceDraftChanged({...saved,description:'新说明'},saved),true);
 assert.equal(resourceDraftChanged({...saved,content:'{"seed":18446744073709551614}'},saved),true);
 assert.equal(resourceDraftChanged({...saved,content:'{ "seed":18446744073709551615 }'},saved),true);
 assert.equal(resourceDraftChanged(saved,undefined),true);
});
