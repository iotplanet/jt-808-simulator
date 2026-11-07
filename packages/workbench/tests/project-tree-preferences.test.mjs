import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readProjectTreePreferences,writeProjectTreePreferences} from '../src/project-tree-preferences.ts';
const memory=()=>{const values=new Map();return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};};

test('tree preferences preserve explicit collapse and off-page branches across reloads',()=>{
 const storage=memory(),scope='["https://example.test","alice-id"]';
 assert.equal(readProjectTreePreferences(scope,storage).restored,false);
 writeProjectTreePreferences(scope,{sort:'nameAsc',expanded:['page-1-project','page-4-project']},storage);
 assert.deepEqual(readProjectTreePreferences(scope,storage),{restored:true,value:{sort:'nameAsc',expanded:['page-1-project','page-4-project']}});
 writeProjectTreePreferences(scope,{sort:'manual',expanded:[]},storage);
 assert.deepEqual(readProjectTreePreferences(scope,storage),{restored:true,value:{sort:'manual',expanded:[]}});
});
test('preferences are isolated by endpoint and user; no project content is stored',()=>{
 const storage=memory();
 writeProjectTreePreferences('["web-a","alice"]',{sort:'nameDesc',expanded:['a']},storage);
 writeProjectTreePreferences('["web-a","bob"]',{sort:'createdDesc',expanded:['b']},storage);
 writeProjectTreePreferences('["desktop-local","alice"]',{sort:'updatedDesc',expanded:['local']},storage);
 assert.deepEqual(readProjectTreePreferences('["web-a","alice"]',storage).value,{sort:'nameDesc',expanded:['a']});
 assert.deepEqual(readProjectTreePreferences('["web-a","bob"]',storage).value,{sort:'createdDesc',expanded:['b']});
 assert.deepEqual(readProjectTreePreferences('["desktop-local","alice"]',storage).value,{sort:'updatedDesc',expanded:['local']});
 assert.equal(readProjectTreePreferences('["web-b","alice"]',storage).restored,false);
 for(const raw of storage.values.values())assert.deepEqual(Object.keys(JSON.parse(raw)).sort(),['expanded','sort','version']);
});
test('corrupt, incompatible, oversized or unavailable storage leaves the explorer usable',()=>{
 const storage=memory();writeProjectTreePreferences('scope',{sort:'nameAsc',expanded:[]},storage);const key=[...storage.values.keys()][0];
 for(const raw of ['{', 'null',JSON.stringify({version:2,sort:'nameAsc',expanded:[]}),JSON.stringify({version:1,sort:'unknown',expanded:[]}),JSON.stringify({version:1,sort:'nameAsc',expanded:[null]}),JSON.stringify({version:1,sort:'nameAsc',expanded:Array(10001).fill('a')})]){
  storage.values.set(key,raw);assert.deepEqual(readProjectTreePreferences('scope',storage),{restored:false,value:{sort:'createdAsc',expanded:[]}});
 }
 const blocked={getItem:()=>{throw new Error('denied');},setItem:()=>{throw new Error('full');}};
 assert.equal(readProjectTreePreferences('scope',blocked).restored,false);
 assert.doesNotThrow(()=>writeProjectTreePreferences('scope',{sort:'createdAsc',expanded:['a']},blocked));
});
