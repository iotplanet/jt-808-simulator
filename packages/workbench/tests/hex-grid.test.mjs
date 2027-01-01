import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ascii,editBytes,findBytes,offsetHex,selectionHex,sourceHex,traceGrid} from '../src/hex-grid-model.ts';

const range=(start,end)=>({start,end});
const field=(path,start,end)=>({path,span:{view:'unescaped',range:range(start-1,end-1)},wireRanges:[{frame:0,range:range(start,end)}]});
test('only wire flags are boundaries and both halves of an escape point to one restored byte',()=>{
 const serial=field('frames[0].header.serialNumber',1,5),checksum=field('frames[0].checksum',5,7);
 const inspection={frames:['7E7D017D027D027E'],unescapedFrames:['7D7E7E'],bodyHex:'',fields:[serial,checksum]};
 const wire=traceGrid(inspection,'wire',0);
 assert.equal(wire.region(0),'boundary');
 for(const i of [1,2,3,4])assert.equal(wire.fieldAt(i),serial);
 assert.equal(wire.escapeAt(4),'7D 02 → 7E');
 assert.equal(wire.fieldAt(6),checksum);
 assert.equal(selectionHex(wire.hex,wire.ranges(serial)),'7D 01 7D 02');
 const restored=traceGrid(inspection,'unescaped',0);
 assert.deepEqual(restored.ranges(serial),[range(0,2)]);
 assert.equal(restored.region(1),'header');
 assert.equal(restored.region(2),'checksum');
 assert.equal(traceGrid(inspection,'reassembled',0).size,0);
});
test('a cross-frame field wins over short fragment bodies and uses separate reassembled offsets',()=>{
 const latitude={path:'body.latitude',span:{view:'reassembled',range:range(0,4)},wireRanges:[
  {frame:0,range:range(1,2)},{frame:1,range:range(1,4)}]};
 const inspection={frames:['7E017E','7E0203047E'],bodyHex:'01020304',fields:[field('frames[0].body',1,2),latitude]};
 const first=traceGrid(inspection,'wire',0);
 assert.equal(first.fieldAt(1),latitude);
 assert.equal(first.region(1),'body');
 assert.deepEqual(traceGrid(inspection,'wire',1).ranges(latitude),[range(1,4)]);
 assert.deepEqual(traceGrid(inspection,'reassembled',1).ranges(latitude),[range(0,4)]);
});
test('search matches overlapping whole bytes only, including zeroes and whitespace',()=>{
 assert.deepEqual(findBytes('ABCDAB','BC'),[]);
 assert.deepEqual(findBytes('000000FF','00 00'),[0,1]);
 assert.deepEqual(findBytes('000000FF','ff'),[3]);
 assert.equal(findBytes('00','0'),null);
 assert.equal(findBytes('00','GG'),null);
 assert.equal(offsetHex(65537),'10001');
 assert.deepEqual(['00','1F','20','41','7E','7F','FF'].map(ascii),['·','·',' ','A','~','·','·']);
});
test('grid editing preserves surrounding text and rejects partial, invalid and non-ASCII input',()=>{
 for(const text of ['7','zz','0x7e','00\u00a011','00\vFF'])assert.equal(sourceHex(text),null);
 const original='7e \t0a\r\n4 1 7E';
 assert.equal(sourceHex(original),'7E0A417E');
 const apply=({from,to,insert})=>original.slice(0,from)+insert+original.slice(to);
 assert.equal(apply(editBytes(original,range(1,3),'overwrite','1234')),'7e \t12\r\n3 4 7E');
 assert.equal(apply(editBytes(original,range(1,3),'insert','00')),'7e \t000a\r\n4 1 7E');
 assert.equal(apply(editBytes(original,range(4,4),'insert','00')),original+'00');
 assert.equal(apply(editBytes(original,range(1,2),'delete','')),'7e \t\r\n4 1 7E');
 assert.equal(editBytes(original,range(1,3),'overwrite','11'),undefined);
});
