import {applyEdits,findNodeAtLocation,modify,parseTree,type Node,type ParseError} from 'jsonc-parser';
import {stepDefinitions} from './scenario-authoring.ts';
import {formatJsonText} from './code-editor-utils.ts';

export type JsonPath=(string|number)[];
export interface VisualStep {path:JsonPath;parent:JsonPath;index:number;id:string;alias:string;type:string;depth:number;node:Node}
export interface VisualScenario {root?:Node;steps:VisualStep[];issue?:string}
export const pathKey=(path:JsonPath)=>JSON.stringify(path);
export const nodeText=(text:string,node:Node|undefined)=>node?text.slice(node.offset,node.offset+node.length):'';
export const nodeAt=(root:Node|undefined,path:JsonPath)=>root?findNodeAtLocation(root,path):undefined;
export const stringAt=(root:Node|undefined,path:JsonPath)=>{const node=nodeAt(root,path);return node?.type==='string'?String(node.value):'';};
export const scenarioStepTitle=(step:Pick<VisualStep,'alias'|'type'>)=>step.alias.trim()||stepDefinitions.find(definition=>definition.type===step.type)?.title||step.type;
/** Human labels keep the ID visible when aliases are duplicated. */
export const scenarioStepLabel=(step:Pick<VisualStep,'alias'|'id'>)=>step.alias.trim()?`${step.alias.trim()} · ${step.id}`:step.id;
/** Summaries read tokens directly so large counts and unknown data remain exact. */
export function scenarioStepSummary(text:string,step:VisualStep):string {
 const value=(key:string)=>{const node=nodeAt(step.node,[key]);return node?.type==='string'?String(node.value):nodeText(text,node);};
 const duration=(key:string)=>value(key).replace(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/,(raw,n,unit)=>`${n} ${{ms:'毫秒',s:'秒',m:'分钟',h:'小时'}[unit as 'ms'|'s'|'m'|'h']}`);
 const children=nodeAt(step.node,['steps'])?.children?.length??0;
 switch(step.type){
  case 'connect':return '连接 · 使用终端配置';
  case 'disconnect':return '断开 · 当前终端连接';
  case 'delay':return `等待 · ${duration('duration')||'未设置时长'}`;
  case 'send':{const kind=stringAt(step.node,['message','type']);return `发送 · ${{registration:'0x0100 终端注册',authentication:'0x0102 终端鉴权',heartbeat:'0x0002 终端心跳',position:'0x0200 位置上报',batchLocation:'0x0704 批量位置'}[kind]??(kind||'未设置报文')}`;}
  case 'rawSend':return '发送 · 原始 Hex 字节';
  case 'wait':return `应答 · ${value('request')||'未关联请求'} · 超时 ${duration('timeout')||'未设置'}`;
  case 'extract':return `提取 · ${value('request')||'未关联请求'} → ${value('variable')||'未设置变量'}`;
  case 'assert':return `断言 · ${value('request')||'未关联请求'} · ${value('path')||'未设置路径'}`;
  case 'loop':return `循环 · ${value('count')||'0'} 次 · ${children} 个子步骤`;
  case 'periodic':return `周期 · 每 ${duration('interval')||'未设置'} · ${children} 个子步骤`;
  case 'generateLocation':return `位置数据 → ${value('variable')||'未设置变量'}`;
  case 'waitState':return `状态 · ${value('state')||'未设置'} · 超时 ${duration('timeout')||'未设置'}`;
  default:return `自定义步骤 · ${step.type}`;
 }
}
const startsWith=(path:JsonPath,prefix:JsonPath)=>prefix.every((part,index)=>path[index]===part);
function parse(text:string):Node {
 const errors:ParseError[]=[];const root=parseTree(text,errors,{allowTrailingComma:false,disallowComments:true});
 if(!root||errors.length)throw new Error('JSON 尚未完整，请先在 JSON 源码中修正。');
 return root;
}
export function readVisualScenario(text:string):VisualScenario {
 const steps:VisualStep[]=[];
 try{
  if(text.length>1024*1024)throw new Error('场景超过 1 MiB，请使用 JSON 源码编辑。');
  const root=parse(text);let nodes=0;
  const inspect=(node:Node,depth:number)=>{
   if(++nodes>50000||depth>64)throw new Error('文档结构较大或嵌套过深，请使用 JSON 源码编辑。');
   if(node.type==='object'){
    const keys=new Set<string>();for(const property of node.children??[]){const key=String(property.children?.[0].value);if(keys.has(key))throw new Error(`属性「${key}」重复，请先在 JSON 源码中修正。`);keys.add(key);}
   }
   for(const child of node.children??[])inspect(child,depth+1);
  };inspect(root,0);
  if(root.type!=='object'||nodeAt(root,['formatVersion'])?.value!==1||nodeAt(root,['name'])?.type!=='string'||nodeAt(root,['steps'])?.type!=='array')throw new Error('可视化需要 formatVersion: 1、字符串 name 和 steps 数组，请先修正场景结构。');
  const visit=(parent:JsonPath,depth:number)=>{
   const list=nodeAt(root,parent);if(list?.type!=='array')throw new Error('子步骤 steps 需要是数组，请先在 JSON 源码中修正。');
   for(const [index,node] of (list.children??[]).entries()){
    if(depth>16||steps.length>=1000)throw new Error('可视化支持最多 1000 个步骤、16 层嵌套；此场景请使用 JSON 源码编辑。');
    const path=[...parent,index];
    if(node.type!=='object'||nodeAt(root,[...path,'id'])?.type!=='string'||nodeAt(root,[...path,'type'])?.type!=='string')throw new Error('每个步骤需要字符串 id 和 type，请先在 JSON 源码中修正。');
    steps.push({path,parent,index,id:stringAt(root,[...path,'id']),alias:stringAt(root,[...path,'alias']),type:stringAt(root,[...path,'type']),depth,node});
    if(nodeAt(root,[...path,'steps']))visit([...path,'steps'],depth+1);
   }
  };visit(['steps'],0);
  return {root,steps};
 }catch(error){return {steps:[],issue:error instanceof Error?error.message:String(error)};}
}

/** Replace only the selected token. Untouched numeric literals never become JS numbers. */
export function patchScenario(text:string,path:JsonPath,raw:string|undefined):string {
 const root=parse(text),existing=nodeAt(root,path);
 if(raw===undefined)return existing?applyEdits(text,modify(text,path,undefined,{formattingOptions:{tabSize:2,insertSpaces:true,eol:'\n'}})):text;
 parse(raw);
 if(existing)return text.slice(0,existing.offset)+raw+text.slice(existing.offset+existing.length);
 const placeholder=applyEdits(text,modify(text,path,null,{formattingOptions:{tabSize:2,insertSpaces:true,eol:'\n'}}));
 const inserted=nodeAt(parse(placeholder),path);if(!inserted)throw new Error('无法添加此字段。');
 return placeholder.slice(0,inserted.offset)+raw+placeholder.slice(inserted.offset+inserted.length);
}

/** Compared fragments stay textual; invalid input must not replace the form. */
function patchComparedFragment(text:string,path:JsonPath,raw:string,label:string,validate:(node:Node)=>void):string {
 let fragment:Node;
 try{fragment=parse(raw);}catch{throw new Error(`${label} JSON 尚未完整或存在语法错误，请继续编辑。`);}
 validate(fragment);
 const next=patchScenario(text,path,raw),scene=readVisualScenario(next);
 if(scene.issue)throw new Error(scene.issue.replaceAll('JSON 源码',`${label} JSON`));
 return next;
}
export function patchScenarioMessage(text:string,path:JsonPath,raw:string):string {
 return patchComparedFragment(text,path,raw,'报文',message=>{if(message.type!=='object'||!stringAt(message,['type']).trim())throw new Error('报文 JSON 需要是对象，并包含非空字符串 type。');});
}
export function patchScenarioBindings(text:string,path:JsonPath,raw:string):string {
 return patchComparedFragment(text,path,raw,'变量绑定',bindings=>{if(bindings.type!=='object')throw new Error('变量绑定 JSON 需要是对象，键为目标路径，值为变量名。');});
}
/** General configuration accepts every JSON type, including typed assertions. */
export function patchScenarioValue(text:string,path:JsonPath,raw:string):string {
 return patchComparedFragment(text,path,raw,'配置',()=>{});
}
export function renameScenarioStep(text:string,path:JsonPath,id:string):string {
 const scene=readVisualScenario(text);if(!scene.root)throw new Error(scene.issue);
 if(!/^[A-Za-z0-9_.-]{1,128}$/.test(id))throw new Error('步骤 ID 需为 1～128 个字母、数字、点、下划线或短横线。');
 const original=stringAt(scene.root,[...path,'id']);if(id===original)return text;
 if(scene.steps.some(step=>pathKey(step.path)!==pathKey(path)&&step.id===id))throw new Error('此步骤 ID 已存在。');
 const unique=scene.steps.filter(step=>step.id===original).length===1;
 let next=patchScenario(text,[...path,'id'],JSON.stringify(id));
 if(unique)for(const step of scene.steps)if(stringAt(scene.root,[...step.path,'request'])===original)next=patchScenario(next,[...step.path,'request'],JSON.stringify(id));
 return next;
}
function freshIds(text:string,raw:string):string {
 const used=new Set(readVisualScenario(text).steps.map(step=>step.id)),root=parse(raw);
 const mappings=new Map<string,string>(),edits:{offset:number;length:number;content:string}[]=[];
 const nodes:Node[]=[];const visit=(node:Node)=>{nodes.push(node);for(const child of nodeAt(node,['steps'])?.children??[])visit(child);};visit(root);
 for(const node of nodes){const id=nodeAt(node,['id']);if(id?.type!=='string')continue;const base=String(id.value).slice(0,112)||'step';let next=base;for(let n=2;used.has(next);n++)next=`${base}-${n}`;used.add(next);mappings.set(String(id.value),next);edits.push({offset:id.offset,length:id.length,content:JSON.stringify(next)});}
 for(const node of nodes){const request=nodeAt(node,['request']);const next=request?.type==='string'?mappings.get(String(request.value)):undefined;if(next)edits.push({offset:request!.offset,length:request!.length,content:JSON.stringify(next)});}
 return applyEdits(raw,edits);
}
function writeSequence(text:string,parent:JsonPath,raws:string[]):string {
 return patchScenario(text,parent,formatJsonText(`[${raws.join(',\n')}]`));
}
export function addScenarioStep(text:string,parent:JsonPath,index:number,type:string):{text:string;path:JsonPath} {
 const scene=readVisualScenario(text),definition=stepDefinitions.find(item=>item.type===type);
 if(!scene.root||!definition)throw new Error(scene.issue??'未知步骤类型。');
 const list=nodeAt(scene.root,parent);if(list?.type!=='array')throw new Error('目标不是步骤序列。');
 const raw=freshIds(text,JSON.stringify(definition.example,null,2));const raws=(list.children??[]).map(node=>nodeText(text,node));
 const position=Math.max(0,Math.min(index,raws.length));raws.splice(position,0,raw);
 return {text:writeSequence(text,parent,raws),path:[...parent,position]};
}
export function duplicateScenarioStep(text:string,path:JsonPath):{text:string;path:JsonPath} {
 const root=parse(text),parent=path.slice(0,-1),index=Number(path.at(-1));const node=nodeAt(root,path),list=nodeAt(root,parent);
 if(!node||list?.type!=='array')throw new Error('所选步骤已不存在。');
 const raws=(list.children??[]).map(item=>nodeText(text,item));raws.splice(index+1,0,freshIds(text,nodeText(text,node)));
 return {text:writeSequence(text,parent,raws),path:[...parent,index+1]};
}
export function deleteScenarioStep(text:string,path:JsonPath):string {
 const root=parse(text),parent=path.slice(0,-1),list=nodeAt(root,parent);if(list?.type!=='array')throw new Error('所选步骤已不存在。');
 return writeSequence(text,parent,(list.children??[]).filter((_,i)=>i!==path.at(-1)).map(node=>nodeText(text,node)));
}
export function moveScenarioStep(text:string,source:JsonPath,target:JsonPath,index:number):{text:string;path:JsonPath} {
 const scene=readVisualScenario(text);if(!scene.root)throw new Error(scene.issue);
 if(startsWith(target,source))throw new Error('不能把步骤移入自身或其子步骤。');
 // Keep array identity while removing/inserting: paths may shift when an earlier
 // sibling moves into a later sibling's children (or the reverse).
 interface Chunk {node:Node;children?:Sequence}
 interface Sequence {node:Node;items:Chunk[]}
 const lists=new Map<string,Sequence>();
 const build=(path:JsonPath):Sequence=>{const node=nodeAt(scene.root,path)!;const list:Sequence={node,items:[]};lists.set(pathKey(path),list);list.items=(node.children??[]).map((child,i)=>({node:child,children:nodeAt(scene.root,[...path,i,'steps'])?build([...path,i,'steps']):undefined}));return list;};
 const tree=build(['steps']),from=lists.get(pathKey(source.slice(0,-1))),to=lists.get(pathKey(target));
 if(!from||!to)throw new Error('目标不是可用的步骤序列。');
 if(target.length>1){const owner=scene.steps.find(step=>pathKey([...step.path,'steps'])===pathKey(target));if(!owner||!['loop','periodic'].includes(owner.type))throw new Error('仅循环和周期步骤可以接收子步骤。');}
 const oldIndex=Number(source.at(-1)),chunk=from.items[oldIndex];if(!chunk)throw new Error('所选步骤已不存在。');
 const at=Math.max(0,Math.min(index,to.items.length))-(from===to&&oldIndex<index?1:0);
 from.items.splice(oldIndex,1);to.items.splice(at,0,chunk);
 let movedPath:JsonPath=[];
 const render=(list:Sequence,path:JsonPath):string=>{
  const raws=list.items.map((item,i)=>{
   if(item===chunk)movedPath=[...path,i];
   const raw=nodeText(text,item.node);if(!item.children)return raw;
   const children=render(item.children,[...path,i,'steps']),before=nodeText(text,item.children.node);
   return children===before?raw:raw.slice(0,item.children.node.offset-item.node.offset)+children+raw.slice(item.children.node.offset-item.node.offset+item.children.node.length);
  });
  if(list.items.length===list.node.children?.length&&list.items.every((item,i)=>item.node===list.node.children?.[i]&&raws[i]===nodeText(text,item.node)))return nodeText(text,list.node);
  return formatJsonText(`[${raws.join(',\n')}]`);
 };
 const raw=render(tree,['steps']);
 const next=patchScenario(text,['steps'],raw);const movedDepth=(movedPath.length-2)/2;
 const subtreeDepth=Math.max(0,...scene.steps.filter(step=>startsWith(step.path,source)).map(step=>(step.path.length-source.length)/2));
 if(movedDepth+subtreeDepth>16)throw new Error('步骤嵌套不能超过 16 层。');
 return {text:next,path:movedPath};
}
export function visibleScenarioRequests(scene:VisualScenario,path:JsonPath):string[] {
 const requests:string[]=[];
 for(let level=1;level<path.length;level+=2){
  const parent=path.slice(0,level),index=Number(path[level]);
  for(let i=0;i<index;i++){const stepPath=[...parent,i],type=stringAt(scene.root,[...stepPath,'type']);if(type==='send'||type==='rawSend')requests.push(stringAt(scene.root,[...stepPath,'id']));}
 }
 return requests;
}
