import type {Edition} from './contracts.ts';
import type {LabSource,PacketSummary} from './project-contracts.ts';

export type LabTarget={source:LabSource;lines?:number[];group?:number};
export type PacketIssue='noPacket'|'badVersion'|'capacity';
export const sectionTitle=/^\s*###(?:\s|$)/;
const directive=/^\s*#\s*@version\b/i;
export function packetText(line:string){
 const comment=line.search(/#|\/\//);
 return comment<0?line:line.slice(0,comment).trimEnd();
}

function sectionStart(input:string[],line:number){
 let start=Math.min(input.length-1,Math.max(0,line-1));
 while(start>0&&!sectionTitle.test(input[start]))start--;
 return start;
}

// Directives apply to the entire section, even when placed after a packet.
function sectionAt(input:string[],start:number,fallback:Edition){
 let version:Edition|undefined,invalid:number|undefined;
 let end=start;
 for(;end<input.length;end++){
  const raw=input[end];
  if(end>start&&sectionTitle.test(raw))break;
  if(!directive.test(raw))continue;
  const match=/^\s*#\s*@version\s+(2011|2013|2019)\s*$/i.exec(raw);
  if(!match||version&&version!==match[1])invalid??=end+1;
  else version=match[1] as Edition;
 }
 return {end,version:version??fallback,invalid};
}

export type PacketHint=PacketSummary&{version?:Edition};
export type PacketHints=ReadonlyMap<number,PacketHint>;
export type CheckPlan={rows:LabSource[];lines:number[];invalid:number[]};
export function planChecks(source:LabSource,line?:number):CheckPlan|'noPacket'|'checkLimit'{
 const input=source.text.split(/\r\n?|\n/);
 const plan:CheckPlan={rows:[],lines:[],invalid:[]};
 for(let start=line===undefined?0:sectionStart(input,line);start<input.length;){
  const {end,version,invalid}=sectionAt(input,start,source.version);
  if(invalid)plan.invalid.push(invalid);
  else for(let i=start;i<end;i++){
   const text=packetText(input[i]);
   if(!text.trim())continue;
   plan.lines.push(i+1);
   plan.rows.push({format:'hex',version,text});
   if(plan.rows.length>256)return 'checkLimit';
  }
  if(plan.invalid.length>256)return 'checkLimit';
  if(line!==undefined)break;
  start=end;
 }
 return plan.rows.length||plan.invalid.length?plan:'noPacket';
}

export function nextIssue(issues:readonly number[],line:number,backwards:boolean){
 if(backwards){
  for(let i=issues.length-1;i>=0;i--)if(issues[i]<line)return issues[i];
  return issues.at(-1);
 }
 return issues.find(n=>n>line)??issues[0];
}

// Only the explicit run command walks a section. Editing needs just the visible
// lines, even for drafts containing hundreds of thousands of line breaks.
export function packetTarget(source:LabSource,line:number,group:boolean):LabTarget|PacketIssue{
 const input=source.text.split(/\r\n?|\n/);
 const start=sectionStart(input,line);
 const {end,version,invalid}=sectionAt(input,start,source.version);
 if(invalid)return 'badVersion';
 const lines:number[]=[],packets:string[]=[];
 for(let i=start;i<end;i++){
  const raw=input[i];
  const text=packetText(raw);
  if(!text.trim())continue;
  if(group){
   if(lines.length===256)return 'capacity';
   lines.push(i+1);packets.push(text);
  }else if(!lines.length||lines[0]<line){
   lines[0]=i+1;packets[0]=text;
  }
 }
 if(!lines.length)return 'noPacket';
 // On a title, blank or comment, use the next packet in the same section.
 const next=lines.findIndex(n=>n>=line);
 const anchor=next<0?lines.length-1:next;
 return {source:{format:'hex',version,text:packets.join('\n')},lines,group:group?anchor:undefined};
}

export function selectedTarget(target:LabTarget,rows?:number[]):LabTarget{
 if(!rows||!target.lines)return target;
 const texts=target.source.text.split('\n'),lines=target.lines;
 return {source:{...target.source,text:rows.map(i=>texts[i]).join('\n')},lines:rows.map(i=>lines[i])};
}

export function gridLine(text:string,line:number){
 let from=0;
 for(let i=1;i<line;i++){
  const end=text.indexOf('\n',from);
  if(end<0)break;
  from=end+1;
 }
 const end=text.indexOf('\n',from);
 const raw=text.slice(from,end<0?undefined:end),value=packetText(raw);
 return {from,value,comment:!value.trim()&&!!raw.trim()};
}
