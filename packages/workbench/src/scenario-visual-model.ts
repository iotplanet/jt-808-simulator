import {LocalizedError,errorMessage,translate as t} from './localization.ts';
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
 const duration=(key:string)=>value(key).replace(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/,(raw,n,unit)=>`${n} ${t(`common:units.${unit}`)}`);
 const children=nodeAt(step.node,['steps'])?.children?.length??0;
 switch(step.type){
  case 'connect':return t('scenarios:summary.connect');
  case 'disconnect':return t('scenarios:summary.disconnect');
  case 'delay':return t('scenarios:summary.delay',{duration:duration('duration')||t('scenarios:summary.noDuration')});
  case 'send':{const kind=stringAt(step.node,['message','type']);return t('scenarios:summary.send',{message:{registration:t('scenarios:summary.registration'),authentication:t('scenarios:summary.authentication'),heartbeat:t('scenarios:summary.heartbeat'),position:t('scenarios:summary.position'),batchLocation:t('scenarios:summary.batch')}[kind]??(kind||t('scenarios:summary.noMessage'))});}
  case 'rawSend':return t('scenarios:summary.raw');
  case 'wait':return t('scenarios:summary.wait',{request:value('request')||t('scenarios:summary.noRequest'),timeout:duration('timeout')||t('scenarios:summary.unset')});
  case 'extract':return t('scenarios:summary.extract',{request:value('request')||t('scenarios:summary.noRequest'),variable:value('variable')||t('scenarios:summary.noVariable')});
  case 'assert':return t('scenarios:summary.assert',{request:value('request')||t('scenarios:summary.noRequest'),path:value('path')||t('scenarios:summary.noPath')});
  case 'loop':return t('scenarios:summary.loop',{repeats:value('count')||'0',children:children});
  case 'periodic':return t('scenarios:summary.periodic',{interval:duration('interval')||t('scenarios:summary.unset'),children:children});
  case 'generateLocation':return t('scenarios:summary.location',{variable:value('variable')||t('scenarios:summary.noVariable')});
  case 'waitState':return t('scenarios:summary.state',{state:value('state')||t('scenarios:summary.unset'),timeout:duration('timeout')||t('scenarios:summary.unset')});
  default:return t('scenarios:summary.custom',{type:step.type});
 }
}
const startsWith=(path:JsonPath,prefix:JsonPath)=>prefix.every((part,index)=>path[index]===part);
function parse(text:string):Node {
 const errors:ParseError[]=[];const root=parseTree(text,errors,{allowTrailingComma:false,disallowComments:true});
 if(!root||errors.length)throw new LocalizedError('scenarios:visual.invalidJson');
 return root;
}
export function readVisualScenario(text:string):VisualScenario {
 const steps:VisualStep[]=[];
 try{
  if(text.length>1024*1024)throw new LocalizedError('scenarios:visual.tooLarge');
  const root=parse(text);let nodes=0;
  const inspect=(node:Node,depth:number)=>{
   if(++nodes>50000||depth>64)throw new LocalizedError('scenarios:visual.complex');
   if(node.type==='object'){
    const keys=new Set<string>();for(const property of node.children??[]){const key=String(property.children?.[0].value);if(keys.has(key))throw new LocalizedError('scenarios:visual.duplicate',{key:key});keys.add(key);}
   }
   for(const child of node.children??[])inspect(child,depth+1);
  };inspect(root,0);
  if(root.type!=='object'||nodeAt(root,['formatVersion'])?.value!==1||nodeAt(root,['name'])?.type!=='string'||nodeAt(root,['steps'])?.type!=='array')throw new LocalizedError('scenarios:visual.structure');
  const visit=(parent:JsonPath,depth:number)=>{
   const list=nodeAt(root,parent);if(list?.type!=='array')throw new LocalizedError('scenarios:visual.stepsArray');
   for(const [index,node] of (list.children??[]).entries()){
    if(depth>16||steps.length>=1000)throw new LocalizedError('scenarios:visual.stepLimit');
    const path=[...parent,index];
    if(node.type!=='object'||nodeAt(root,[...path,'id'])?.type!=='string'||nodeAt(root,[...path,'type'])?.type!=='string')throw new LocalizedError('scenarios:visual.stepFields');
    steps.push({path,parent,index,id:stringAt(root,[...path,'id']),alias:stringAt(root,[...path,'alias']),type:stringAt(root,[...path,'type']),depth,node});
    if(nodeAt(root,[...path,'steps']))visit([...path,'steps'],depth+1);
   }
  };visit(['steps'],0);
  return {root,steps};
 }catch(error){return {steps:[],get issue(){return errorMessage(error);}};}
}

/** Replace only the selected token. Untouched numeric literals never become JS numbers. */
export function patchScenario(text:string,path:JsonPath,raw:string|undefined):string {
 const root=parse(text),existing=nodeAt(root,path);
 if(raw===undefined)return existing?applyEdits(text,modify(text,path,undefined,{formattingOptions:{tabSize:2,insertSpaces:true,eol:'\n'}})):text;
 parse(raw);
 if(existing)return text.slice(0,existing.offset)+raw+text.slice(existing.offset+existing.length);
 const placeholder=applyEdits(text,modify(text,path,null,{formattingOptions:{tabSize:2,insertSpaces:true,eol:'\n'}}));
 const inserted=nodeAt(parse(placeholder),path);if(!inserted)throw new LocalizedError('scenarios:visual.addFailed');
 return placeholder.slice(0,inserted.offset)+raw+placeholder.slice(inserted.offset+inserted.length);
}

/** Compared fragments stay textual; invalid input must not replace the form. */
function patchComparedFragment(text:string,path:JsonPath,raw:string,labelKey:string,validate:(node:Node)=>void):string {
 let fragment:Node;
 try{fragment=parse(raw);}catch{throw new LocalizedError('scenarios:visual.fragmentInvalid',{get label(){return t(labelKey);}});}
 validate(fragment);
 const next=patchScenario(text,path,raw),scene=readVisualScenario(next);
 if(scene.issue)throw new Error(scene.issue);
 return next;
}
export function patchScenarioMessage(text:string,path:JsonPath,raw:string):string {
 return patchComparedFragment(text,path,raw,'scenarios:visual.message',message=>{if(message.type!=='object'||!stringAt(message,['type']).trim())throw new LocalizedError('scenarios:visual.messageObject');});
}
export function patchScenarioBindings(text:string,path:JsonPath,raw:string):string {
 return patchComparedFragment(text,path,raw,'scenarios:visual.bindings',bindings=>{if(bindings.type!=='object')throw new LocalizedError('scenarios:visual.bindingsObject');});
}
/** General configuration accepts every JSON type, including typed assertions. */
export function patchScenarioValue(text:string,path:JsonPath,raw:string):string {
 return patchComparedFragment(text,path,raw,'scenarios:visual.config',()=>{});
}
export function renameScenarioStep(text:string,path:JsonPath,id:string):string {
 const scene=readVisualScenario(text);if(!scene.root)throw new Error(scene.issue);
 if(!/^[A-Za-z0-9_.-]{1,128}$/.test(id))throw new LocalizedError('scenarios:visual.id');
 const original=stringAt(scene.root,[...path,'id']);if(id===original)return text;
 if(scene.steps.some(step=>pathKey(step.path)!==pathKey(path)&&step.id===id))throw new LocalizedError('scenarios:visual.duplicateId');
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
 if(!scene.root||!definition)throw new Error(scene.issue??t('scenarios:visual.unknownType'));
 const list=nodeAt(scene.root,parent);if(list?.type!=='array')throw new LocalizedError('scenarios:visual.notSequence');
 const raw=freshIds(text,JSON.stringify(definition.example,null,2));const raws=(list.children??[]).map(node=>nodeText(text,node));
 const position=Math.max(0,Math.min(index,raws.length));raws.splice(position,0,raw);
 return {text:writeSequence(text,parent,raws),path:[...parent,position]};
}
export function duplicateScenarioStep(text:string,path:JsonPath):{text:string;path:JsonPath} {
 const root=parse(text),parent=path.slice(0,-1),index=Number(path.at(-1));const node=nodeAt(root,path),list=nodeAt(root,parent);
 if(!node||list?.type!=='array')throw new LocalizedError('scenarios:visual.gone');
 const raws=(list.children??[]).map(item=>nodeText(text,item));raws.splice(index+1,0,freshIds(text,nodeText(text,node)));
 return {text:writeSequence(text,parent,raws),path:[...parent,index+1]};
}
export function deleteScenarioStep(text:string,path:JsonPath):string {
 const root=parse(text),parent=path.slice(0,-1),list=nodeAt(root,parent);if(list?.type!=='array')throw new LocalizedError('scenarios:visual.gone');
 return writeSequence(text,parent,(list.children??[]).filter((_,i)=>i!==path.at(-1)).map(node=>nodeText(text,node)));
}
export function moveScenarioStep(text:string,source:JsonPath,target:JsonPath,index:number):{text:string;path:JsonPath} {
 const scene=readVisualScenario(text);if(!scene.root)throw new Error(scene.issue);
 if(startsWith(target,source))throw new LocalizedError('scenarios:visual.selfMove');
 // Keep array identity while removing/inserting: paths may shift when an earlier
 // sibling moves into a later sibling's children (or the reverse).
 interface Chunk {node:Node;children?:Sequence}
 interface Sequence {node:Node;items:Chunk[]}
 const lists=new Map<string,Sequence>();
 const build=(path:JsonPath):Sequence=>{const node=nodeAt(scene.root,path)!;const list:Sequence={node,items:[]};lists.set(pathKey(path),list);list.items=(node.children??[]).map((child,i)=>({node:child,children:nodeAt(scene.root,[...path,i,'steps'])?build([...path,i,'steps']):undefined}));return list;};
 const tree=build(['steps']),from=lists.get(pathKey(source.slice(0,-1))),to=lists.get(pathKey(target));
 if(!from||!to)throw new LocalizedError('scenarios:visual.unavailableSequence');
 if(target.length>1){const owner=scene.steps.find(step=>pathKey([...step.path,'steps'])===pathKey(target));if(!owner||!['loop','periodic'].includes(owner.type))throw new LocalizedError('scenarios:visual.childOwners');}
 const oldIndex=Number(source.at(-1)),chunk=from.items[oldIndex];if(!chunk)throw new LocalizedError('scenarios:visual.gone');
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
 if(movedDepth+subtreeDepth>16)throw new LocalizedError('scenarios:validation.depth');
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
