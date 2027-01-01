import type {ByteRange} from './contracts.ts';

// A range always refers to the visible grid, never to restored/decoded bytes.
export const maxInterpretBytes=64;
export function selectedBytes(hex:string,ranges:ByteRange[]){
 const length=ranges.reduce((sum,r)=>sum+r.end-r.start,0);
 if(!length)return;
 const start=ranges[0].start;
 const split=ranges.some((range,i)=>i>0&&range.start!==ranges[i-1].end);
 if(split||length>maxInterpretBytes)return {start,length,split};
 return {start,length,split,data:interpretBytes(hex.slice(start*2,(start+length)*2))};
}

function numbers(hex:string){
 const bits=hex.length*4;
 // Keep the full unsigned representation through 64 bits.
 const unsigned=BigInt('0x'+hex);
 const signed=BigInt.asIntN(bits,unsigned);
 let float:string|undefined;
 if(bits===32||bits===64){
  const data=new DataView(new ArrayBuffer(8));
  if(bits===32)data.setUint32(0,Number(unsigned));
  else data.setBigUint64(0,unsigned);
  const value=bits===32?data.getFloat32(0):data.getFloat64(0);
  float=Object.is(value,-0)?'-0':String(value);
 }
 return {unsigned:String(unsigned),signed:String(signed),float,octal:unsigned.toString(8)};
}

function calendar(digits:string){
 const [yy,mm,dd,h,m,s]=digits.match(/../g)!;
 const year=2000+Number(yy),month=Number(mm),day=Number(dd);
 const last=new Date(Date.UTC(year,month,0)).getUTCDate();
 if(month<1||month>12||day<1||day>last||Number(h)>23||Number(m)>59||Number(s)>59)return;
 return year+'-'+mm+'-'+dd+' '+h+':'+m+':'+s;
}

// Make control characters visible, including NUL padding and bidi overrides.
function visible(text:string){
 return JSON.stringify(text).slice(1,-1).replace(/[\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g,
  char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
}
function decode(bytes:Uint8Array,encoding:string){
 try{return visible(new TextDecoder(encoding,{fatal:true,ignoreBOM:true}).decode(bytes));}
 catch{return undefined;}
}

export function interpretBytes(hex:string){
 if(!hex.length||hex.length>maxInterpretBytes*2||hex.length%2||/[^A-F0-9]/i.test(hex))return;
 const pairs=hex.toUpperCase().match(/../g)!;
 const bytes=Uint8Array.from(pairs,pair=>parseInt(pair,16));
 const size=bytes.length;
 const bcd=/^\d+$/.test(hex)?hex:undefined;
 const view=new DataView(bytes.buffer);
 const word=size===2?view.getUint16(0):undefined;
 const dword=size===4?view.getUint32(0):undefined;
 return {
  hex:pairs.join(' '),binary:size<=8?Array.from(bytes,n=>n.toString(2).padStart(8,'0')).join(' '):undefined,
  be:size<=8?numbers(hex):undefined,le:size<=8?numbers(pairs.slice().reverse().join('')):undefined,
  ascii:bytes.every(n=>n<128)?visible(String.fromCharCode(...bytes)):undefined,
  utf8:decode(bytes,'utf-8'),gbk:decode(bytes,'gbk'),bcd,
  time:size===6&&bcd?calendar(bcd):undefined,
  coordinate:dword!==undefined&&dword<=180_000_000?(dword/1e6).toFixed(6)+'°':undefined,
  mileage:dword!==undefined?(dword/10).toFixed(1)+' km':undefined,
  speed:word!==undefined?(word/10).toFixed(1)+' km/h':undefined,
  altitude:word!==undefined?word+' m':undefined,
  direction:word!==undefined&&word<360?word+'°':undefined,
 };
}
