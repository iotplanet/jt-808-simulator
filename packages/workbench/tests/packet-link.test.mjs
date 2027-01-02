import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PacketLink} from '../src/packet-link.ts';

const range=(start,end)=>({start,end});
const span=(frame,start,end)=>({frame,range:range(start,end)});
// Synthetic trace with one-byte headers and two body bytes per frame.
const inspection={
 frames:['7E117D015A337E','7E227D025A7D017E'],
 unescapedFrames:['117D5A33','227E5A7D'],
 fields:[0,1].map(i=>({path:'frames['+i+'].body',span:{view:'unescaped',range:range(1,3)}})),
};
const rows=['7e 22 7d 02 5a 7d01 7e','   7E 11 7D 01 5 A 33 7E','7E117D015A337E'];

test('source columns preserve casing, split nibbles, retransmissions and original line order',()=>{
 const link=new PacketLink(inspection,rows.join('\r\n'),[3,7,9]);
 assert.deepEqual(link.frameLines,[7,3]);
 let marks=[];
 const stop=link.connect(next=>marks=next);
 link.highlight([span(0,4,5),span(1,2,4)],[]);
 assert.deepEqual(marks.map(m=>[m.line,rows[[3,7,9].indexOf(m.line)].slice(m.from,m.to)]),[[7,'5 A'],[9,'5A'],[3,'7d 02']]);
 const picks=[];
 link.pick=(...args)=>picks.push(args);
 link.select(7,15,15,false);
 link.select(3,6,14,true);
 link.select(9,8,9,false);
 link.select(7,0,0,false);
 link.select(3,30,30,false);
 link.select(3,5,6,false);
 link.select(4,0,3,false);
 assert.deepEqual(picks,[[0,range(4,5),false,false],[1,range(2,5),true,true],[0,range(4,5),false,true]]);
 stop();link.highlight([],[]);
 assert.equal(marks.length,3);
});

test('both escape halves round-trip through restored bytes and reassembled spans cross frame boundaries',()=>{
 const link=new PacketLink(inspection,rows.join('\n'));
 for(const frame of [0,1]){
  for(const start of [2,3]){
   assert.deepEqual(link.project('unescaped',frame,range(start,start+1)),{view:'unescaped',frame,start:1,end:2});
   assert.deepEqual(link.project('reassembled',frame,range(start,start+1)),{view:'reassembled',frame,start:frame*2,end:frame*2+1});
  }
  assert.deepEqual(link.spans('unescaped',frame,range(1,2)),[span(frame,2,4)]);
  assert.equal(link.project('reassembled',frame,range(1,3)).view,'wire');
  assert.equal(link.project('unescaped',frame,range(0,1)).view,'wire');
 }
 assert.deepEqual(link.spans('reassembled',0,range(1,3)),[span(0,4,5),span(1,2,4)]);
 assert.deepEqual(link.spans('reassembled',1,range(0,4)),[span(0,2,5),span(1,2,5)]);
});

test('an escaped bad checksum keeps the original width and error colour',()=>{
 const link=new PacketLink(inspection,rows.join('\n'),undefined,[{frame:1}]);
 let marks;
 link.connect(next=>marks=next);
 link.highlight(link.spans('unescaped',1,range(3,4)),[]);
 assert.deepEqual(marks,[{line:1,from:15,to:19,kind:'error'}]);
});
