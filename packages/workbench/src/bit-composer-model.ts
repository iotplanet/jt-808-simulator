import type {BitGroup} from './bit-inspector-model.ts';
import type {ByteRange} from './contracts.ts';
import {escapePair,rawGrid,type GridModel} from './hex-grid-model.ts';

export function toggleBit(raw:string,bit:number){
 // Avoid signed conversions for DWORD bit 31.
 const value=parseInt(raw,16),weight=2**bit;
 return (value+(Math.floor(value/weight)%2?-weight:weight)).toString(16).toUpperCase().padStart(raw.length,'0');
}

export function restoreGroup(raw:string,original:BitGroup){
 const current=parseInt(raw,16);
 const weight=2**original.low;
 const value=Math.floor(current/weight)%(original.max+1);
 return (current+(original.value-value)*weight).toString(16).toUpperCase().padStart(raw.length,'0');
}

export function hexLines(raw:string,bytes:8|16=16){
 const lines=[];
 for(let offset=0;offset<raw.length;offset+=bytes*2){
  lines.push(raw.slice(offset,offset+bytes*2).match(/../g)!.join(' '));
 }
 return lines.join('\n');
}

// A fixed-width edit may change the wire length. Compare corresponding logical
// bytes, keeping both bytes of each new escape pair in the highlighted range.
export function previewGrid(before:string,after:string){
 const ranges:ByteRange[]=[];
 const size=after.length/2;
 const escapes=new Map<number,string>();
 let checksum=0;
 for(let a=1,b=1;b<size-1;){
  const old=a,start=b;
  const pair=escapePair(after,b);
  a+=escapePair(before,a)?2:1;
  b+=pair?2:1;
  if(pair){
   const label=pair==='7D01'?'7D 01 → 7D':'7D 02 → 7E';
   escapes.set(start,label);
   escapes.set(start+1,label);
  }
  if(before.slice(old*2,a*2)!==after.slice(start*2,b*2))ranges.push({start,end:b});
  checksum=start;
 }
 const model:GridModel={
  ...rawGrid(after),
  escapeAt:index=>escapes.get(index),
  region:index=>index===0||index===size-1?'boundary':index>=checksum?'checksum':escapes.has(index)?'escape':'raw',
 };
 return {model,ranges};
}
