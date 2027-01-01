import {test} from 'node:test';
import assert from 'node:assert/strict';
import {interpretBytes,selectedBytes} from '../src/data-inspector-model.ts';
import {gridSelection} from '../src/hex-grid-model.ts';

test('inspection uses complete big and little endian values without losing signed or unsigned precision',()=>{
 const n=interpretBytes('000f4240');
 assert.equal(n.hex,'00 0F 42 40');
 assert.equal(n.binary,'00000000 00001111 01000010 01000000');
 assert.equal(n.be.unsigned,'1000000');
 assert.equal(n.le.unsigned,'1078071040');
 assert.equal(n.coordinate,'1.000000°');
 assert.equal(n.mileage,'100000.0 km');
 assert.equal(interpretBytes('FF').be.signed,'-1');
 assert.equal(interpretBytes('800001').be.signed,'-8388607');
 assert.equal(interpretBytes('FFFFFFFFFFFFFFFF').be.unsigned,'18446744073709551615');
 assert.equal(interpretBytes('0000000000000080').le.signed,'-9223372036854775808');
 assert.equal(interpretBytes('80000000').be.float,'-0');
 assert.equal(interpretBytes('3F800000').be.float,'1');
 assert.equal(interpretBytes('000000000000F03F').le.float,'1');
 assert.equal(interpretBytes('7F800000').be.float,'Infinity');
 assert.equal(interpretBytes('7FC00000').be.float,'NaN');
 assert.equal(interpretBytes('00'.repeat(9)).be,undefined);
 assert.equal(interpretBytes('FFFFFFFF').coordinate,undefined);
 assert.equal(interpretBytes('007B').speed,'12.3 km/h');
 assert.equal(interpretBytes('005A').direction,'90°');
 assert.equal(interpretBytes('0168').direction,undefined);
 assert.equal(interpretBytes('00FF').be.octal,'377');
});
test('strict text readings distinguish invalid byte sequences, padding and BCD dates',()=>{
 assert.equal(interpretBytes('D6D0CEC4').gbk,'中文');
 assert.equal(interpretBytes('D6D0CEC4').utf8,undefined);
 assert.equal(interpretBytes('E4B8ADE69687').utf8,'中文');
 assert.equal(interpretBytes('81').gbk,undefined);
 assert.equal(interpretBytes('81').ascii,undefined);
 assert.equal(interpretBytes('41000A').ascii,'A\\u0000\\n');
 assert.equal(interpretBytes('EFBBBF41').utf8,'\\ufeffA');
 assert.equal(interpretBytes('001234').bcd,'001234');
 assert.equal(interpretBytes('00123F').bcd,undefined);
 assert.equal(interpretBytes('240229123456').time,'2024-02-29 12:34:56');
 assert.equal(interpretBytes('000229000000').time,'2000-02-29 00:00:00');
 for(const invalid of ['230229120000','241301000000','240100000000','240101240000','240101006060','2401010A0000']){
  assert.equal(interpretBytes(invalid).time,undefined);
 }
});
test('reverse selection follows grid order, gaps and oversized inputs never produce partial interpretations',()=>{
 const ranges=gridSelection({anchor:4,head:1,exact:true},[]);
 assert.equal(selectedBytes('FF000F4240EE',ranges).data.be.unsigned,'1000000');
 const parts=[{start:0,end:2},{start:3,end:4}];
 assert.equal(selectedBytes('00112233',gridSelection(undefined,parts)).split,true);
 assert.equal(selectedBytes('00112233',parts).data,undefined);
 assert.equal(selectedBytes('FF',[]),undefined);
 assert.equal(selectedBytes('FF'.repeat(65),[{start:0,end:65}]).data,undefined);
 assert.equal(interpretBytes('0F'.repeat(64)).hex.length,191);
 for(const invalid of ['','0','0G','0F'.repeat(65)])assert.equal(interpretBytes(invalid),undefined);
});
