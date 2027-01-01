import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bitGroups,bitLocation,bitWord,visibleGroups} from '../src/bit-inspector-model.ts';
import {buildFieldTree} from '../src/field-tree-model.ts';
import {traceGrid} from '../src/hex-grid-model.ts';
import {languageResources} from '../src/localization.ts';

test('body attribute groups account for all sixteen bits, including a cross-byte length',()=>{
 const groups=bitGroups('properties','403A','2019');
 assert.deepEqual(groups.map(g=>[g.key,g.mask,g.value]),[
  ['reserved','0x8000',0],['versionFlag','0x4000',1],['packetFlag','0x2000',0],
  ['encryption','0x1C00',0],['bodyLength','0x03FF',58],
 ]);
 assert.equal(groups.at(-1).binary,'0000111010');
 assert.deepEqual(bitGroups('properties','ffff','2019').map(g=>g.value),[1,1,1,7,1023]);
 assert.deepEqual(bitGroups('status','403A','2019'),[]);
 assert.deepEqual(bitGroups('alarm','1234567!','2019'),[]);
});

test('position flags use only the version context and preserve all unsigned bits',()=>{
 for(const version of ['2011','2013','2019',null]){
  for(const kind of ['alarm','status']){
   const groups=bitGroups(kind,'FFFFFFFF',version);
   assert.equal(groups.map(g=>g.binary).join(''),'1'.repeat(32));
   assert.equal(groups.reduce((n,g)=>n+Number(g.mask),0),0xffffffff);
   for(const g of groups)for(const {codec} of Object.values(languageResources)){
    assert.ok(codec.bits[g.key]||codec.tree[g.key],g.key);
   }
  }
 }
 const alarm=version=>bitGroups('alarm','80000001',version);
 const status=version=>bitGroups('status','0040030C',version);
 assert.equal(alarm('2013')[0].key,'illegalDoor');
 assert.equal(alarm('2019')[0].key,'reserved');
 assert.equal(alarm(null)[0].key,'unknown');
 assert.equal(alarm('2011')[0].key,'unknown');
 assert.deepEqual(visibleGroups(alarm('2019'),'set').map(g=>g.mask),['0x80000000','0x00000001']);
 assert.equal(visibleGroups(alarm('2019'),'known').some(g=>g.low===31),false);
 assert.deepEqual(visibleGroups(status('2019'),'set').map(g=>[g.key,g.value]),[
  ['motion',1],['load',3],['longitude',1],['latitude',1],
 ]);
 assert.equal(status('2013').find(g=>g.low===22).key,'reserved');
 assert.equal(status('2019').find(g=>g.low===8).mask,'0x00000300');
 assert.equal(visibleGroups(bitGroups('status','00000000','2019'),'set').length,0);
});

test('position words are scoped to the record and to messages with the expected layout',()=>{
 for(const [messageId,path] of [[0x0200,'body'],[0x0201,'body.position'],[0x0704,'body.records[3]']]){
  const fields=['alarm','status'].map((key,i)=>({path:path+'.'+key,rawHex:i?'0000000C':'00000001',
   span:{view:'reassembled',range:{start:i*4,end:i*4+4}},wireRanges:[]}));
  const inspection={frames:[],fields,header:{messageId,version:'2013'},bodyHex:'000000010000000C'};
  const tree=buildFieldTree(inspection,traceGrid(inspection,'reassembled',0),'reassembled',0);
  const read=field=>bitWord(tree.byField.get(field),tree,inspection,0);
  assert.equal(read(fields[0]).kind,'alarm');
  assert.equal(read(fields[1]).kind,'status');
  inspection.header.messageId=0x0001;
  assert.equal(read(fields[1]),undefined);
 }
});

test('a bit selects the entire escape pair in its own fragment or one logical byte',()=>{
 const frames=['7E7D01007E','7E007D027E'];
 const field={rawHex:'7D00007E',span:{view:'reassembled',range:{start:44,end:48}},
  wireRanges:[{frame:0,range:{start:1,end:4}},{frame:1,range:{start:1,end:4}}]};
 const groups=bitGroups('alarm',field.rawHex,'2019');
 assert.deepEqual(bitLocation(field,groups[0],frames,false),{frame:0,start:1,end:3});
 assert.deepEqual(bitLocation(field,groups.at(-1),frames,false),{frame:1,start:2,end:4});
 assert.deepEqual(bitLocation(field,groups.at(-1),frames,true),{frame:undefined,start:47,end:48});
});
