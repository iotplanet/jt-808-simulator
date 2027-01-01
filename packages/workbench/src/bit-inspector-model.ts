import type {CodecInspection,Edition,TraceField} from './contracts.ts';
import {escapePair} from './hex-grid-model.ts';
import type {FieldNode,FieldTreeModel} from './field-tree-model.ts';

type Tone='header'|'body'|'flag'|'escape'|'check'|'muted';
export type BitKind='properties'|'alarm'|'status';
export type BitFilter='all'|'set'|'known';
export interface BitGroup {
 low:number; high:number; key:string; tone:Tone;
 value:number; binary:string; mask:string; max:number;
}
export interface BitWord {
 kind:BitKind; field:TraceField; groups:BitGroup[];
 actual?:number; version:Edition|null;
}

const alarms=[
 'emergency','speeding','fatigue','danger','gnss','antenna','short','undervoltage',
 'powerLoss','display','tts','camera','card','speedWarning','fatigueWarning','violation',
 'pressure','blindSpot','dailyLimit','parking','area','route','duration','deviation',
 'vss','fuelLevel','theft','ignition','displacement','collision','rollover','illegalDoor',
];
const states=[
 'acc','fix','latitude','longitude','service','coordinates','forward','lane',
 'load','load','fuel','power','lock','front','middle','rear',
 'driver','otherDoor','gps','beidou','glonass','galileo','motion',
];

// 北斗兼容规范表 24、25 和 JT/T 808-2019 表 24、25 的顺序及部分位义不同。
// 缺少版本时只解释共用位。未核实的旧版扩展既不套用新版含义，也不判为保留。
function flagKey(kind:'alarm'|'status',bit:number,version:Edition|null){
 const modern=version==='2019',legacy=version==='2013';
 if(kind==='status'){
  if(bit<=5||bit>=10&&bit<=12)return states[bit];
  if(!modern&&!legacy)return 'unknown';
  if(!modern&&(bit===6||bit===7||bit===22))return 'reserved';
  return states[bit]??'reserved';
 }
 if(bit===3)return modern?'driving':version?'danger':'unknown';
 if(bit===29)return modern?'impact':legacy?'collision':'unknown';
 if(bit===31)return modern?'reserved':legacy?'illegalDoor':'unknown';
 if(bit>=15&&bit<=17&&!modern)return legacy?'reserved':'unknown';
 if(!modern&&!legacy&&(bit>=12&&bit<=14||bit===30))return 'unknown';
 return alarms[bit];
}

export function bitGroups(kind:BitKind,raw:string,version:Edition|null){
 const width=kind==='properties'?16:32;
 const groups:BitGroup[]=[];
 if(raw.length!==width/4||!/^[0-9a-f]+$/i.test(raw))return groups;
 const word=parseInt(raw,16);
 function add(high:number,low:number,key:string,tone:Tone){
  // Arithmetic keeps bit 31 and its mask unsigned.
  const size=high-low+1,max=2**size-1;
  const value=Math.floor(word/2**low)%(max+1);
  const mask='0x'+(max*2**low).toString(16).toUpperCase().padStart(width/4,'0');
  groups.push({high,low,key,tone,value,mask,max,binary:value.toString(2).padStart(size,'0')});
 }
 if(kind==='properties'){
  add(15,15,'reserved','muted');
  add(14,14,'versionFlag','check');
  add(13,13,'packetFlag','flag');
  add(12,10,'encryption','header');
  add(9,0,'bodyLength','body');
 }else{
  for(let bit=31;bit>=0;bit--){
   const key=flagKey(kind,bit,version);
   const tone=key==='reserved'||key==='unknown'?'muted':kind==='alarm'?'escape':
    bit>=18?'check':bit>=10?'flag':bit>=4?'header':'body';
   const low=key==='load'?8:bit;
   add(bit,low,key,tone);
   bit=low;
  }
 }
 return groups;
}
export function visibleGroups(groups:BitGroup[],filter:BitFilter){
 return groups.filter(group=>filter==='set'?group.value!==0:filter==='all'||group.key!=='reserved'&&group.key!=='unknown');
}
export function bitWord(node:FieldNode|undefined,tree:FieldTreeModel,inspection:CodecInspection,frame:number):BitWord|undefined{
 if(!node)return;
 const root=node.parent?.key==='properties'?node.parent:node;
 const {field,key}=root;
 if(!field)return;
 const {messageId,version}=inspection.header;
 let actual:number|undefined;
 if(key==='properties'&&root.region==='header'){
  const body=tree.nodes.get('frames['+frame+'].body')??tree.nodes.get('body');
  if(body?.field)actual=body.field.rawHex.length/2;
 }else if((key==='alarm'||key==='status')&&root.region==='body'){
  const path=root.parent?.path;
  if(!(messageId===0x0200&&path==='body'||messageId===0x0201&&path==='body.position'||
    messageId===0x0704&&path&&/^body\.records\[\d+\]$/.test(path)))return;
 }else return;
 const groups=bitGroups(key,field.rawHex,version);
 if(groups.length)return {kind:key,field,groups,version,actual};
}

// The protocol word is big-endian. Follow the host's ordered fragments, counting
// a stuffed 7D 01 / 7D 02 as one logical byte even at a packet boundary.
export function bitLocation(field:TraceField,group:BitGroup,frames:string[],logical:boolean){
 const length=field.rawHex.length/2;
 const from=length-1-Math.floor(group.high/8),to=length-Math.floor(group.low/8);
 if(logical){
  if(field.span.view!=='reassembled')return;
  const base=field.span.range.start;
  return {start:base+from,end:base+to,frame:undefined};
 }
 let offset=0;
 for(const {frame,range} of field.wireRanges){
  let start:number|undefined;
  for(let i=range.start;i<range.end;offset++){
   if(offset===from)start=i;
   i+=escapePair(frames[frame],i)?2:1;
   if(offset+1===to&&start!==undefined)return {start,end:i,frame};
  }
 }
}
