import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bitGroups} from '../src/bit-inspector-model.ts';
import {toggleBit,restoreGroup,previewGrid,hexLines} from '../src/bit-composer-model.ts';

test('bit edits preserve full unsigned words and undo entire groups independently',()=>{
 assert.equal(toggleBit('0000000C',31),'8000000C');
 assert.equal(toggleBit('FFFFFFFF',31),'7FFFFFFF');
 assert.equal(toggleBit(toggleBit('0000000C',0),1),'0000000F');
 const groups=bitGroups('properties','403A','2019');
 assert.equal(restoreGroup('FFFF',groups.at(-1)),'FC3A');
 assert.equal(restoreGroup('3C00',groups[1]),'7C00');
 const load=bitGroups('status','00000100','2019').find(g=>g.key==='load');
 assert.equal(restoreGroup('8000030C',load),'8000010C');
});

test('wire preview aligns changes across inserted and removed escape bytes',()=>{
 const before='7E007D02007D01007E',after='7E7D0100007D017D027E';
 const {model,ranges}=previewGrid(before,after);
 assert.deepEqual(ranges,[{start:1,end:3},{start:3,end:4},{start:7,end:9}]);
 assert.equal(model.region(2),'escape');
 assert.equal(model.region(8),'checksum');
 assert.equal(model.escapeAt(7),'7D 02 → 7E');
 assert.deepEqual(previewGrid(before,before).ranges,[]);
 assert.equal(hexLines('0102'.repeat(8)+'03'),'01 02 01 02 01 02 01 02 01 02 01 02 01 02 01 02\n03');
});
