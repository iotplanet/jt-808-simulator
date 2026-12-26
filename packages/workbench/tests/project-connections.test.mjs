import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialProject} from '../src/project-state.ts';
import {groupServer,editServerDefaults,inheritGroupServer,inheritsServer} from '../src/project-connections.ts';
import {detachResource} from '../src/shared-resource-state.ts';

test('manual project defaults choose matching ports and retain independent fields',()=>{
 const original=structuredClone(initialProject),c=structuredClone(editServerDefaults(original,{host:'test.example',tcpPort:5000,udpPort:6000}));
 assert.deepEqual(groupServer(c,0),{transport:'tcp',host:'test.example',port:5000});
 assert.deepEqual(groupServer(c,1),{transport:'udp',host:'test.example',port:6000});
 c.profile.groups[0].server={transport:'tcp',host:'other.example',port:9000};
 const changed=editServerDefaults(c,{host:'new.example',tcpPort:7000,udpPort:null});
 assert.equal(groupServer(changed,0).port,9000);assert.equal(groupServer(changed,0).host,'other.example');
 assert.equal(groupServer(changed,1).port,null,'a missing UDP port must not reuse TCP');
 assert.equal(groupServer(original,0).port,3927);assert.equal(c.profile.groups[2].range.start,'00000000015800000001');
 const legacy=structuredClone(initialProject);delete legacy.serverDefaults;legacy.profile.groups[1].server={transport:'udp'};
 assert.equal(groupServer(legacy,1).port,3927,'legacy single-port semantics stay unchanged');
});

test('switching inherited transport and adding groups pins the corresponding default endpoint',()=>{
 const c=structuredClone(initialProject);c.resourceBindings=[{target:{type:'commonServer'},resourceId:'dev',name:'测试环境',revision:2}];
 const udp=inheritGroupServer(c,0,'udp');assert.equal(groupServer(udp,0).port,3721);
 assert.equal(udp.resourceBindings.find(b=>b.target.type==='groupServer').inherited,true);
 const tcp=inheritGroupServer(udp,0,'tcp');assert.equal(groupServer(tcp,0).port,3927);assert.equal(tcp.resourceBindings.length,2);
 c.serverDefaults.udpPort=null;const missing=inheritGroupServer(c,0,'udp');assert.equal(groupServer(missing,0).port,null);
 assert.equal(missing.resourceBindings.length,1);assert.equal(inheritsServer(missing,0),true);
});

test('detaching dual-port common resources preserves inheritance and independent pinned targets',()=>{
 let c=structuredClone(initialProject);c.resourceBindings=[{target:{type:'commonServer'},resourceId:'common',name:'默认',revision:1},{target:{type:'groupServer',index:1},resourceId:'other',name:'独立',revision:3}];
 c.profile.groups[1].server={transport:'udp',host:'other.example',port:8000};c=inheritGroupServer(c,0,'tcp');
 const detached=detachResource(c,{type:'commonServer'});
 assert.equal(detached.resourceBindings.length,1);assert.equal(detached.resourceBindings[0].resourceId,'other');
 assert.deepEqual(groupServer(detached,0),groupServer(c,0));assert.deepEqual(detached.profile.groups[0].server,{transport:'tcp'});
 const next=editServerDefaults(detached,{host:'new.example',tcpPort:5000,udpPort:6000});
 assert.equal(groupServer(next,0).port,5000);assert.equal(groupServer(next,1).port,8000);assert.equal(groupServer(next,1).host,'other.example');
});

test('legacy drafts preserve other targets when enabling defaults and infer pinned mixed ports',()=>{
 const legacy=structuredClone(initialProject);delete legacy.serverDefaults;
 legacy.profile.groups[1].server={transport:'udp'};
 const changed=inheritGroupServer(legacy,0,'udp');
 assert.equal(groupServer(changed,0).port,null,'switching into the unconfigured protocol requires a matching port');
 assert.equal(groupServer(changed,1).port,3927,'other legacy targets retain their previous single port');
 const pinned=structuredClone(legacy);
 pinned.resourceBindings=[{target:{type:'commonServer'},resourceId:'dev',revision:1,name:'环境'},{target:{type:'groupServer',index:1},resourceId:'dev',revision:1,name:'环境',inherited:true}];
 pinned.profile.groups[1].server={transport:'udp',host:'127.0.0.1',port:3721};
 const newGroup=inheritGroupServer(pinned,0,'udp');
 assert.equal(groupServer(newGroup,0).port,3721,'an older pinned mixed snapshot retains its concrete UDP port');
});

test('a new project uses a small finite loopback run covering all editions and both transports',()=>{
 const {profile,execution}=initialProject;
 assert.deepEqual(execution.duration,{mode:'finite',duration:'60s'});
 assert.equal(profile.rampUp,'1s');
 assert.deepEqual(profile.groups.map((g,i)=>[g.version,g.count,groupServer(initialProject,i).transport,groupServer(initialProject,i).host]),[
  ['2011',1,'tcp','127.0.0.1'],['2013',1,'udp','127.0.0.1'],['2019',1,'tcp','127.0.0.1'],
 ]);
});
