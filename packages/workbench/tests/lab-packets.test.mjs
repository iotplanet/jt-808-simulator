import {test} from 'node:test';
import assert from 'node:assert/strict';
import {packetTarget,gridLine,selectedTarget,planChecks,nextIssue} from '../src/lab-packets.ts';
import {LabDocument} from '../src/lab-documents.ts';
import {ViewStateStore} from '../src/view-state-store.ts';
import {editBytes} from '../src/hex-grid-model.ts';

const source={format:'hex',version:'2019',text:[
 '### sample A','# @version 2013','  7e 00 // ack','','# comment','7E 01 # test',
 '### sample B','// hello','7E 02','7e 03','7e 04','### empty',
].join('\n')};

test('packet targets preserve whitespace, isolate headings and use an explicit edition',()=>{
 const target=(line,group=false)=>packetTarget(source,line,group);
 assert.deepEqual(target(1).lines,[3]);assert.equal(target(3).source.text,'  7e 00');
 assert.equal(target(3).source.version,'2013');
 assert.equal(target(5).source.text,'7E 01');
 assert.equal(target(8).source.version,'2019');
 assert.equal(target(12),'noPacket');
 assert.equal(target(5,true).group,1);
 assert.deepEqual(target(2,true).lines,[3,6]);
 const group=selectedTarget(target(10,true),[0,2]);
 assert.deepEqual(group.lines,[9,11]);assert.equal(group.source.text,'7E 02\n7e 04');
 for(const version of ['2011','2013','2019']){
  assert.equal(packetTarget({...source,text:'# @version '+version+'\r\n7e'},2,false).source.version,version);
 }
 assert.equal(packetTarget({...source,text:'# @version 2020\n00'},2,false),'badVersion');
 assert.equal(packetTarget({...source,text:'7e\n'.repeat(257)},2,true),'capacity');
 assert.equal(packetTarget({...source,text:'7e\n'.repeat(257)},257,false).lines[0],257);
});

test('grid edits only touch the selected bytes and leave comments and other lines intact',()=>{
 const {from,value}=gridLine(source.text,3);
 const change=editBytes(value,{start:1,end:2},'overwrite','AB');
 assert.equal(source.text.slice(0,from+change.from)+change.insert+source.text.slice(from+change.to),source.text.replace('7e 00','7e AB'));
 assert.ok(gridLine(source.text,5).comment);
});

test('rapid runs use the newest anchor and only pin rows selected by the host',async()=>{
 const doc=new LabDocument(new ViewStateStore(),'doc','packets',source);
 const runs=[];
 let release;
 const request=async(s,run)=>{
  runs.push([s.version,run.group]);
  if(runs.length===1)await new Promise(done=>release=done);
  return {derived:null,rows:[0,2]};
 };
 const run=(line,group)=>doc.inspect(request,String,undefined,packetTarget(source,line,group));
 const first=run(3,false),ignored=run(6,false),last=run(11,true);
 release();await Promise.all([first,ignored,last]);
 assert.deepEqual(runs,[['2013',undefined],['2019',2]]);
 doc.pin();
 assert.equal(doc.selectedPin.source.text,'7E 02\n7e 04');
 assert.deepEqual(doc.selectedPin.lines,[9,11]);
 assert.equal(doc.source.text,source.text);
});

test('batch selection applies section-wide editions, strips comments and skips invalid sections only',()=>{
 const all=planChecks(source);
 assert.deepEqual(all.lines,[3,6,9,10,11]);
 assert.deepEqual(all.rows.map(row=>row.version),['2013','2013','2019','2019','2019']);
 assert.deepEqual(planChecks(source,4).rows.map(row=>row.text),['  7e 00','7E 01']);
 assert.equal(planChecks(source,12),'noPacket');
 const broken={...source,text:'7E\n# @version 2011\n# @version 2019\n### B\n00\n# @version 2013'};
 const plan=planChecks(broken);
 assert.deepEqual(plan.invalid,[3]);
 assert.deepEqual(plan.lines,[5]);
 assert.equal(plan.rows[0].version,'2013');
 assert.equal(planChecks({...source,text:'7e\n'.repeat(257)}),'checkLimit');
 assert.equal(planChecks({...source,text:'7e\n'.repeat(256)}).rows.length,256);
});

test('issue navigation wraps in either direction, including one issue and empty reports',()=>{
 assert.equal(nextIssue([2,4],4,false),2);
 assert.equal(nextIssue([2,4],2,true),4);
 assert.equal(nextIssue([2,4],3,true),2);
 assert.equal(nextIssue([2,4],3,false),4);
 assert.equal(nextIssue([2],2,false),2);
 assert.equal(nextIssue([],2,true),undefined);
});

test('a late report cannot overwrite a changed or closed draft, or replace a pin',async()=>{
 const doc=new LabDocument(new ViewStateStore(),'doc','checks',source);
 await doc.inspect(async()=>({derived:'pinned'}),String);
 doc.pin();
 const plan=planChecks(source,2);
 let finish;
 const pending=doc.check(plan,true,()=>new Promise(done=>finish=done),String);
 doc.edit({version:'2011'});
 finish([{error:'invalidChecksum'},{}]);await pending;
 assert.equal(doc.report,undefined);assert.equal(doc.checking,false);
 await doc.check(plan,true,async()=>[{error:'invalidChecksum'},{}],String);
 assert.deepEqual(doc.report.issues,[3]);
 assert.equal(doc.report.hints.get(6).version,'2013');
 assert.equal(doc.selectedPin.result.derived,'pinned');
 const last=doc.check(plan,true,()=>new Promise((_,fail)=>finish=fail),String);
 doc.close();finish(Error('late'));await last;
 assert.equal(doc.checkError,undefined);assert.equal(doc.report,undefined);
});
