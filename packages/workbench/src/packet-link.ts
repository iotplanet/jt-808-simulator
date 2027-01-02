import type {ByteRange,CodecInspection,TraceField} from './contracts.ts';
import {escapePair,sourceHex} from './hex-grid-model.ts';

type WireSpan=TraceField['wireRanges'][number];
export type PacketMark={line:number;from:number;to:number;kind:'field'|'focus'|'error'};
type Row={line:number;frame:number;columns:Uint32Array};
type Part={rows:Row[];wire:Uint32Array;body:ByteRange;base:number};

// First entry >= value. Both wire and editor offsets are half-open.
function lowerBound(offsets:Uint32Array,value:number){
 let lo=0,hi=offsets.length;
 while(lo<hi){
  const mid=(lo+hi)>>>1;
  if(offsets[mid]<value)lo=mid+1;else hi=mid;
 }
 return lo;
}

// The index lives only as long as the displayed inspection. Source rows retain
// their own whitespace even if several retransmissions have identical bytes.
export class PacketLink {
 private parts:Part[];
 private rows=new Map<number,Row>();
 private failures:Set<number>;
 private marks:PacketMark[]=[];
 private draw?:(marks:PacketMark[])=>void;
 pick?:(frame:number,range:ByteRange,backwards:boolean,exact:boolean)=>void;

 constructor(inspection:CodecInspection,text:string,lines?:number[],issues?:{frame:number}[]){
  const fields=new Map(inspection.fields.map(f=>[f.path,f]));
  const frames=new Map(inspection.frames.map((hex,i)=>[hex,i]));
  this.failures=new Set(issues?.map(issue=>issue.frame));
  let base=0;
  this.parts=inspection.frames.map((hex,i)=>{
   // The final boundary is just before the closing 7E. Both halves of
   // an escape pair map back to the same restored byte.
   const wire=new Uint32Array(inspection.unescapedFrames[i].length/2+1);
   for(let j=0,at=1;j<wire.length;j++){
    wire[j]=at;
    at+=escapePair(hex,at)?2:1;
   }
   const body=fields.get('frames['+i+'].body')?.span.range??{start:0,end:0};
   const part:Part={wire,body,base,rows:[]};
   base+=body.end-body.start;
   return part;
  });
  text.split(/\r\n?|\n/).forEach((raw,i)=>{
   const hex=sourceHex(raw),frame=hex?frames.get(hex):undefined;
   if(frame===undefined||!hex)return;
   const columns=new Uint32Array(hex.length);
   for(let j=0,n=0;j<raw.length;j++)if(/[\da-f]/i.test(raw[j]))columns[n++]=j;
   const row={frame,line:lines?.[i]??i+1,columns};
   this.parts[frame].rows.push(row);
   this.rows.set(row.line,row);
  });
 }
 get frameLines(){return this.parts.map(part=>part.rows[0]?.line);}
 connect(draw:(marks:PacketMark[])=>void){
  this.draw=draw;
  draw(this.marks);
  return ()=>{this.draw=undefined;};
 }
 select(line:number,from:number,to:number,backwards:boolean){
  const row=this.rows.get(line);
  if(!row)return;
  const {columns}=row;
  const first=lowerBound(columns,from),last=lowerBound(columns,to);
  if(from===to){
   // A caret between two bytes follows the byte to its right. Ignore
   // whitespace and comments outside the packet.
   if(first>=columns.length||from<columns[0])return;
   const start=first>>1;
   this.pick?.(row.frame,{start,end:start+1},false,false);
  }else if(first<last){
   this.pick?.(row.frame,{start:first>>1,end:(last+1)>>1},backwards,true);
  }
 }
 project(view:string,frame:number,range:ByteRange){
  const {wire,body,base}=this.parts[frame];
  const physical={frame,view:'wire',...range};
  if(view==='wire'||range.start<1||range.end>wire[wire.length-1])return physical;
  const start=lowerBound(wire,range.start+1)-1,end=lowerBound(wire,range.end);
  if(view==='unescaped')return {...physical,view,start,end};
  // A header or checksum has no position in the reassembled body.
  if(start<body.start||end>body.end)return physical;
  return {...physical,view,start:base+start-body.start,end:base+end-body.start};
 }
 spans(view:string,frame:number,range:ByteRange):WireSpan[]{
  if(view==='wire')return [{frame,range}];
  if(view==='unescaped'){
   const {wire}=this.parts[frame];
   return [{frame,range:{start:wire[range.start],end:wire[range.end]}}];
  }
  const spans:WireSpan[]=[];
  this.parts.forEach(({body,base,wire},index)=>{
   const start=Math.max(body.start,body.start+range.start-base);
   const end=Math.min(body.end,body.start+range.end-base);
   if(start<end)spans.push({frame:index,range:{start:wire[start],end:wire[end]}});
  });
  return spans;
 }
 highlight(fields:WireSpan[],focus:WireSpan[]){
  const marks:PacketMark[]=[];
  const add=({frame,range:{start,end}}:WireSpan,kind:PacketMark['kind'])=>{
   const part=this.parts[frame];
   if(!part||!(start>=0&&end>start))return;
   if(this.failures.has(frame)&&start===part.wire.at(-2)&&end===part.wire.at(-1)){
    if(kind==='field'&&focus.length)return;
    kind='error';
   }
   for(const {line,columns} of part.rows){
    if(end*2<=columns.length)marks.push({line,from:columns[start*2],to:columns[end*2-1]+1,kind});
   }
  };
  for(const span of fields)add(span,'field');
  for(const span of focus)add(span,'focus');
  this.marks=marks;
  this.draw?.(marks);
 }
}
