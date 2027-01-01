import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildFieldTree,displayValue,mergeRanges,visibleFields} from '../src/field-tree-model.ts';
import {traceGrid} from '../src/hex-grid-model.ts';

const range=(start,end)=>({start,end});
const field=(path,value,start,end,wireRanges=[])=>({
 path,value,rawHex:'00'.repeat(end-start),wireRanges,
 span:{range:range(start,end),view:path.startsWith('frames[')?'unescaped':'reassembled'},
});
const wire=(frame,start,end)=>({frame,range:range(start,end)});
const inspection={frames:['7E7D017D0201007E','7E020304007E'],unescapedFrames:['7D7E0100','02030400'],bodyHex:'01020304',fields:[
 field('frames[0].header.properties',32126,0,2,[wire(0,1,5)]),
 field('frames[0].header.encryption',0,0,2,[wire(0,1,5)]),
 field('frames[0].body','01',2,3,[wire(0,5,6)]),
 field('frames[0].checksum',0,3,4,[wire(0,6,7)]),
 field('frames[1].body','020304',0,3,[wire(1,1,4)]),
 field('frames[1].checksum',0,3,4,[wire(1,4,5)]),
 field('body.records[0].latitude',1,0,4,[wire(0,5,6),wire(1,1,4)]),
]};
function tree(data=inspection,view='wire',frame=0){
 return buildFieldTree(data,traceGrid(data,view,frame),view,frame);
}
test('groups deduplicate shared attribute bytes and never fill gaps',()=>{
 const {roots,nodes}=tree();
 assert.deepEqual(roots.map(n=>n.key),['header','body','checksum']);
 assert.equal(nodes.get('frames[0].header.encryption').parent.key,'properties');
 assert.deepEqual(roots[0].ranges,[range(1,5)]);
 assert.deepEqual(tree(inspection,'unescaped').roots[0].ranges,[range(0,2)]);
 assert.deepEqual(mergeRanges([range(8,10),range(2,4),range(4,5),range(2,3)]),[range(2,5),range(8,10)]);
});
test('packet selection scopes wrapper fields and record groups use the active coordinate system',()=>{
 const record='body.records[0]';
 assert.deepEqual(tree().nodes.get(record).ranges,[range(5,6)]);
 const next=tree(inspection,'wire',1);
 assert.equal(next.nodes.has('frames[0].checksum'),false);
 assert.deepEqual(next.nodes.get(record).ranges,[range(1,4)]);
 const logical=tree(inspection,'reassembled');
 assert.deepEqual(logical.roots.map(n=>n.key),['body']);
 assert.deepEqual(logical.nodes.get(record).ranges,[range(0,4)]);
});
test('record-local signs, units and repeated paths survive filtering and collapse',()=>{
 const data={...inspection,fields:[
  field('body.records[0].status',12,0,4),
  field('body.records[0].latitude',1000000,4,8),
  field('body.records[0].longitude',2000000,8,12),
  field('body.records[1].status',0,12,16),
  field('body.records[1].latitude',1000000,16,20),
  field('body.records[1].speed',123,20,22),
  field('body.records[1].extras[0].value','AA',22,23),
  field('body.records[1].extras[0].value','BB',23,24),
 ]};
 const model=tree(data,'reassembled');
 const values=data.fields.map(f=>displayValue(model.byField.get(f)));
 assert.deepEqual(values.slice(1,3),['-1.000000°','-2.000000°']);
 assert.deepEqual(values.slice(4,6),['1.000000°','12.3 km/h']);
 const collapsed={all:false,branches:{}};
 const rows=query=>visibleFields(model,collapsed,query,n=>n.key==='latitude'?'纬度':n.key);
 assert.equal(rows('').length,1);
 assert.deepEqual(rows('纬度').filter(r=>r.node.field).map(r=>displayValue(r.node)),['-1.000000°','1.000000°']);
 assert.equal(rows('12.3 km/h').at(-1).node.key,'speed');
 assert.equal(new Set(rows('extras[0].value').filter(r=>r.node.field).map(r=>r.node.id)).size,2);
 assert.equal(rows('').length,1);
});
