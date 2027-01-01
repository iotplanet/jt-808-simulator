import type {ByteRange,CodecInspection,TraceField} from './contracts.ts';

export const regions=['boundary','header','body','escape','checksum'] as const;
export type Region=typeof regions[number];
export const offsetHex=(index:number)=>index.toString(16).padStart(4,'0').toUpperCase();
export function ascii(byte:string){
 const n=parseInt(byte,16);
 return n>=32&&n<127?String.fromCharCode(n):'·';
}
export const inside=(ranges:ByteRange[],index:number)=>ranges.some(({start,end})=>start<=index&&index<end);
export function gridSelection(cursor:{head:number;anchor:number;exact:boolean}|undefined,fields:ByteRange[]){
 if(!cursor?.exact)return fields;
 return [{start:Math.min(cursor.anchor,cursor.head),end:Math.max(cursor.anchor,cursor.head)+1}];
}
export function selectionHex(hex:string,ranges:ByteRange[]){
 return ranges.map(({start,end})=>hex.slice(start*2,end*2)).join('').replace(/(..)(?=.)/g,'$1 ');
}
export function findBytes(hex:string,query:string){
 const needle=query.replace(/\s/g,'').toUpperCase();
 if(!needle)return [];
 if(!/^(?:[0-9A-F]{2})+$/.test(needle))return null;
 const matches:number[]=[];
 // Only aligned hits count. Moving by one byte also finds overlapping sequences.
 for(let at=hex.indexOf(needle);at>=0;at=hex.indexOf(needle,at+(at%2?1:2))){
  if(at%2===0)matches.push(at/2);
 }
 return matches;
}

export function escapePair(wire:string,index:number){
 const pair=wire.slice(index*2,index*2+4);
 return pair==='7D01'||pair==='7D02'?pair:undefined;
}

export function traceGrid(inspection:CodecInspection,view:string,frame:number){
 const wire=inspection.frames[frame]??'';
 const hex=view==='reassembled'?inspection.bodyHex:view==='unescaped'?inspection.unescapedFrames[frame]??'':wire;
 const size=hex.length/2;
 const escapes=new Map<number,string>();
 // Wire offsets include both flags. Each escape pair represents a single
 // unescaped byte. Map both halves, including the end-exclusive boundary.
 const restored=new Uint32Array(view==='reassembled'?0:wire.length/2);
 if(restored.length){
  let offset=0;
  for(let i=1;i<restored.length-1;i++){
   restored[i]=offset;
   const pair=escapePair(wire,i);
   if(pair){
    const label=pair==='7D01'?'7D 01 → 7D':'7D 02 → 7E';
    escapes.set(i,label);escapes.set(++i,label);
    restored[i]=offset;
   }
   offset++;
  }
  restored[restored.length-1]=offset;
 }
 const mapped=new Map<TraceField,ByteRange[]>();
 let body:ByteRange[]=[],checksum:ByteRange[]=[];
 for(const field of inspection.fields){
  const ranges=view==='reassembled'?(field.span.view==='reassembled'?[field.span.range]:[]):
   field.wireRanges.filter(m=>m.frame===frame).map(({range})=>view==='unescaped'?
    {start:restored[range.start],end:restored[range.end]}:range);
  if(!ranges.length)continue;
  mapped.set(field,ranges);
  if(field.path==='frames['+frame+'].body')body=ranges;
  if(field.path==='frames['+frame+'].checksum')checksum=ranges;
 }
 function fieldAt(index:number){
  let best:TraceField|undefined,score=Infinity;
  for(const [field,ranges] of mapped){
   if(!inside(ranges,index))continue;
   // A multipart fragment's body wrapper can be shorter than the actual field.
   const length=ranges===body?Number.MAX_SAFE_INTEGER:field.span.range.end-field.span.range.start;
   if(length<score){best=field;score=length;}
  }
  return best;
 }
 function region(index:number):Region{
  if(view==='reassembled')return 'body';
  if(view==='wire'){
   if(index===0||index===size-1)return 'boundary';
   if(escapes.has(index))return 'escape';
  }
  if(inside(checksum,index))return 'checksum';
  return inside(body,index)?'body':'header';
 }
 return {hex,size,region,fieldAt,wireIndex:(index:number)=>view==='unescaped'?restored[index]:index,
  ranges:(field:TraceField)=>mapped.get(field)??[],
  escapeAt:(index:number)=>view==='wire'?escapes.get(index):undefined};
}

export type GridModel=Omit<ReturnType<typeof traceGrid>,'region'|'wireIndex'> & {region:(index:number)=>Region|'raw'};
export type EditMode='insert'|'overwrite'|'delete';

// Match the Rust decoder's ASCII whitespace rules. Do not trim arbitrary
// Unicode characters or coerce a partial nibble into a different input.
export function sourceHex(text:string){
 const digits=text.replace(/[ \t\n\r\f]/g,'');
 return digits.length%2===0&&!/[^0-9a-fA-F]/.test(digits)?digits.toUpperCase():null;
}
export function rawGrid(hex:string):GridModel{
 return {hex,size:hex.length/2,region:()=>'raw',escapeAt:()=>undefined,fieldAt:()=>undefined,ranges:()=>[]};
}

export function editBytes(text:string,range:ByteRange,mode:EditMode,digits:string){
 const skip=range.start*2,count=(range.end-range.start)*2;
 if(skip<0||count<0||mode==='overwrite'&&digits.length!==count)return;
 // Only replace the affected text. Spaces, line breaks and casing outside
 // the edit survive. Overwrites even retain whitespace between nibbles.
 let pos=0,n=0;
 while(n<skip&&pos<text.length)if(/[0-9a-f]/i.test(text[pos++]))n++;
 if(n!==skip)return;
 while(pos<text.length&&!/[0-9a-f]/i.test(text[pos]))pos++;
 if(mode==='insert')return {from:pos,to:pos,insert:digits};
 const from=pos;
 let insert='';
 for(n=0;n<count&&pos<text.length;pos++){
  const ch=text[pos];
  if(/[0-9a-f]/i.test(ch)){if(mode==='overwrite')insert+=digits[n];n++;}
  else insert+=ch;
 }
 if(n===count)return {from,to:pos,insert};
}
