import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatJsonText} from '../src/code-editor-utils.ts';

test('JSON formatting preserves protocol-sized integers, exact numeric literals and string escapes',()=>{
  const source=String.raw`{"seed":18446744073709551615,"phone":"00000000019919000001","fraction":1.2300,"exponent":1e+30,"name":"\u4e2d\u6587","escaped":"a\\b\"c","items":[{"value":-9223372036854775808}]}`;
  const formatted=formatJsonText(source);
  assert.match(formatted,/\n  "seed": 18446744073709551615,/);
  for(const literal of ['18446744073709551615','00000000019919000001','1.2300','1e+30','-9223372036854775808',String.raw`\u4e2d\u6587`,String.raw`a\\b\"c`])assert.ok(formatted.includes(literal),literal);
  assert.equal(formatJsonText(formatted),formatted);
});

test('formatting rejects unfinished JSON and JSONC without rewriting the draft',()=>{
  for(const text of ['{ unfinished','{"seed":18446744073709551615,}','{"a":1 // comment\n}','', '{"a":"unterminated}']){
    assert.throws(()=>formatJsonText(text),/第 \d+ 行，第 \d+ 列/);
  }
});

test('formatting changes only layout, including repeated keys and nested arrays',()=>{
  const formatted=formatJsonText('{"a":1,"a":2,"arr":[null,true,false,{"x":0.00000000000000000001}]}');
  assert.equal((formatted.match(/"a":/g)??[]).length,2);
  assert.match(formatted,/0\.00000000000000000001/);
  assert.deepEqual(JSON.parse(formatted),{a:2,arr:[null,true,false,{x:0.00000000000000000001}]});
});
