import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseLicenses} from '../src/license-document.ts';

const project='===== Project | JT808 Simulator | 1.0.0 | Apache-2.0 =====\nlicense\n===== Project | NOTICE | - | NOTICE =====\nnotice\n';
test('license browser keeps multi-license expressions, notices and source code together',()=>{
 const parts=parseLicenses((project+
  '===== Rust | encoding_rs | 0.8.44 | (Apache-2.0 OR MIT) AND BSD-3-Clause =====\nterms\n--- LICENSE-WHATWG ---\n© WHATWG\n'+
  '===== Native | SQLite | 3.50.2 | Public domain =====\nnotice').replaceAll('\n','\r\n'));
 assert.equal(parts.length,4);
 assert.equal(parts[2].license,'(Apache-2.0 OR MIT) AND BSD-3-Clause');
 assert.match(parts[2].body,/© WHATWG$/);
 assert.equal(parts[3].name,'SQLite');
});
test('missing static asset or empty notice cannot masquerade as a valid license document',()=>{
 for(const value of ['', '<html>Not Found</html>',project+'===== npm | test | 1 | MIT =====\n\n'])assert.throws(()=>parseLicenses(value));
});
