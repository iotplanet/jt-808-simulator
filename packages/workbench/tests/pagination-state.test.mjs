import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageItems,moveCursor} from '../src/pagination-state.ts';

test('known totals expose all small pages and retain the current page at both boundaries',()=>{
 assert.deepEqual(pageItems(0,0),[0]);
 assert.deepEqual(pageItems(3,5),[0,1,2,3,4]);
 assert.deepEqual(pageItems(0,100),[0,1,2,3,'gap',99]);
 assert.deepEqual(pageItems(99,100),[0,'gap',96,97,98,99]);
 assert.deepEqual(pageItems(40,100),[0,'gap',39,40,41,'gap',99]);
});

test('very large lists stay bounded and never generate duplicate or out-of-range page links',()=>{
 for(const compact of [false,true])for(const count of [1,5,6,8,50,1000000])for(const page of [0,1,Math.floor(count/2),count-1]){
  const items=pageItems(page,count,compact),numbers=items.filter(item=>typeof item==='number');
  assert.ok(items.length<=(compact?5:7));assert.ok(numbers.includes(Math.min(page,count-1)));
  assert.equal(numbers[0],0);assert.equal(numbers.at(-1),count-1);
  assert.equal(numbers.length,new Set(numbers).size);
  assert.ok(numbers.every(n=>n>=0&&n<count));
 }
});

test('compact pagination keeps first and last pages with ellipses within narrow sidebars',()=>{
 assert.deepEqual(pageItems(2,5,true),[0,1,2,3,4]);
 assert.deepEqual(pageItems(4,10,true),[0,'gap',4,'gap',9]);
 assert.deepEqual(pageItems(50,100,true),[0,'gap',50,'gap',99]);
 assert.deepEqual(pageItems(0,100,true),[0,1,2,'gap',99]);
 assert.deepEqual(pageItems(99,100,true),[0,'gap',97,98,99]);
 assert.deepEqual(pageItems(2,6,true),[0,1,2,'gap',5]);
 assert.deepEqual(pageItems(3,6,true),[0,'gap',3,4,5]);
});

test('cursor paging returns through exact opaque cursors and can restart at the latest page',()=>{
 const first={timestamp:'same-time',sequence:'9007199254740993'},second={timestamp:'same-time',sequence:'9007199254740992'};
 let trail=moveCursor([],1,first);assert.deepEqual(trail,[first]);
 trail=moveCursor(trail,2,second);assert.deepEqual(trail,[first,second]);
 trail=moveCursor(trail,1,null);assert.deepEqual(trail,[first]);
 assert.equal(trail[0],first);
 assert.deepEqual(moveCursor(trail,0,null),[]);
 assert.equal(first.sequence,'9007199254740993');
});

test('cursor pagination cannot skip unfetched pages or advance beyond the last retained cursor',()=>{
 const trail=[{timestamp:'now',sequence:'opaque'}];
 assert.equal(moveCursor(trail,2,null),trail);
 assert.equal(moveCursor(trail,4,{timestamp:'older'}),trail);
 assert.equal(moveCursor(trail,-1,null),trail);
});
