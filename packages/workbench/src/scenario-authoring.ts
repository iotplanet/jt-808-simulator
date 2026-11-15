import {translate as t} from './localization.ts';
import {findNodeAtLocation,getNodeValue,parseTree,type ParseError} from 'jsonc-parser';
import registrationExample from '../../../examples/scenarios/register-location.json' with {type:'json'};
import batchExample from '../../../examples/scenarios/batch-location-normal.json' with {type:'json'};
import connectionExample from '../../../examples/scenarios/connection-smoke.json' with {type:'json'};
import type {Edition} from './contracts.ts';

interface AuthorStep {id:string;type:string;steps?:AuthorStep[];[key:string]:unknown}
interface AuthorDocument {formatVersion:number;name:string;steps:AuthorStep[]}
export const scenarioTemplates=[
 {id:'register-location',get title(){return t('scenarios:catalog.register');},get description(){return t('scenarios:template.registrationDescription');},versions:['2011','2013','2019'],file:'location'},
 {id:'batch-location-normal',get title(){return t('scenarios:catalog.batch');},get description(){return t('scenarios:template.batchDescription');},versions:['2013','2019'],file:'batch-location'},
 {id:'batch-location-blind',get title(){return t('scenarios:catalog.blind');},get description(){return t('scenarios:template.blindDescription');},versions:['2013','2019'],file:'blind-location'},
 {id:'connection-smoke',get title(){return t('scenarios:template.connection');},get description(){return t('scenarios:template.connectionDescription');},versions:['2011','2013','2019'],file:'connection'},
] as const;
export type ScenarioTemplateId=(typeof scenarioTemplates)[number]['id'];
export interface ScenarioTemplateDraft {template:ScenarioTemplateId;name:string;path:string;heartbeatInterval:string;locationInterval:string;count:string;latitude:string;longitude:string;useCommon:boolean}
/** New opens the editor immediately; templates are a separate, explicit entry. */
export function newBlankScenario(resources:Record<string,string>):{name:string;content:string} {
 let path='scenarios/main.json';
 for(let n=2;Object.hasOwn(resources,path);n++)path=`scenarios/main-${n}.json`;
 return {name:path,content:JSON.stringify({formatVersion:1,name:t('scenarios:template.newName'),steps:[]},null,2)};
}
export function newScenarioTemplate(resources:Record<string,string>,template:ScenarioTemplateId='register-location'):ScenarioTemplateDraft {
 const item=scenarioTemplates.find(item=>item.id===template)!;
 let path=`scenarios/${item.file}.json`;
 for(let n=2;Object.hasOwn(resources,path);n++)path=`scenarios/${item.file}-${n}.json`;
 return {template,name:item.title,path,heartbeatInterval:'30s',locationInterval:'1s',count:'10',latitude:'31.230400',longitude:'121.473700',useCommon:false};
}
export function templateCommonIssue(draft:ScenarioTemplateDraft,versions:readonly Edition[]):string|undefined {
 return draft.template.startsWith('batch-')&&versions.includes('2011')?t('scenarios:template.commonIssue'):undefined;
}
function validDuration(value:unknown,positive:boolean):boolean {
 if(typeof value!=='string'||!/^\d+(ms|s|m|h)$/.test(value))return false;
 const [,digits,unit]=value.match(/^(\d+)(ms|s|m|h)$/)!;
 const significant=digits.replace(/^0+/,'')||'0';if(significant.length>20)return false;
 const milliseconds=BigInt(significant)*({ms:1n,s:1000n,m:60000n,h:3600000n}[unit as 'ms'|'s'|'m'|'h']);
 return milliseconds<=18446744073709551615n&&(!positive||milliseconds>0n);
}
export function templateErrors(draft:ScenarioTemplateDraft,resources:Record<string,string>,versions:readonly Edition[]):string[]{
 const errors:string[]=[];
 if(!draft.name.trim())errors.push(t('scenarios:template.nameRequired'));
 if(!draft.path.endsWith('.json')||new TextEncoder().encode(draft.path).length>240||/[\\:]/.test(draft.path)||draft.path.split('/').some(part=>!part||part==='.'||part==='..'))errors.push(t('scenarios:template.relativePath'));
 if(Object.hasOwn(resources,draft.path))errors.push(t('scenarios:template.pathUsed'));
 if(draft.template!=='connection-smoke'){
  if(!validDuration(draft.heartbeatInterval,true))errors.push(t('scenarios:template.heartbeatInterval'));
  if(!validDuration(draft.locationInterval,true))errors.push(t('scenarios:template.locationInterval'));
  if(draft.template.startsWith('batch-')&&(!/^\d+$/.test(draft.count)||Number(draft.count)<1||Number(draft.count)>65535))errors.push(t('scenarios:template.batchCount'));
  for(const [key,label,limit] of [['latitude','scenarios:template.latitude',90],['longitude','scenarios:template.longitude',180]] as const){
   if(!/^-?\d+(\.\d{1,6})?$/.test(draft[key])||Math.abs(Number(draft[key]))>limit)errors.push(t('scenarios:template.coordinateRange',{label:t(label),limit:limit,maximum:limit}));
  }
 }
 const issue=templateCommonIssue(draft,versions);if(draft.useCommon&&issue)errors.push(issue);
 return errors;
}
/** Only new, known-safe templates are serialized. Existing resource text is never rewritten. */
export function createScenarioTemplate(draft:ScenarioTemplateDraft):string {
 const errors=templateErrors({...draft,useCommon:false},{},[]);if(errors.length)throw new Error(errors.join('\n'));
 const scene=structuredClone(draft.template==='connection-smoke'?connectionExample:draft.template==='register-location'?registrationExample:batchExample) as AuthorDocument;
 scene.name=draft.name.trim();
 if(draft.template.startsWith('batch-'))scene.steps.push(structuredClone(registrationExample.steps.find(step=>step.id==='heartbeats')!) as AuthorStep);
 const visit=(steps:AuthorStep[])=>{for(const step of steps){
  if(step.type==='periodic')step.interval=step.id==='heartbeats'?draft.heartbeatInterval:draft.locationInterval;
  if(step.type==='generateLocation'){
   const config=step.config as Record<string,unknown>,base=config.base as Record<string,unknown>;
   const latitude=Number(draft.latitude),longitude=Number(draft.longitude);
   base.latitude=Math.round(Math.abs(latitude)*1_000_000);base.longitude=Math.round(Math.abs(longitude)*1_000_000);
   base.status=3|(latitude<0?4:0)|(longitude<0?8:0);
   // Stationary by default, so a long run never drifts outside valid coordinates.
   config.latitudeStep=0;config.longitudeStep=0;
   if(draft.template.startsWith('batch-')){config.count=Number(draft.count);config.batchKind=draft.template==='batch-location-blind'?'blindArea':'normal';}
  }
  if(step.type==='send'&&(step.message as {type:string})?.type==='batchLocation')((step.message as {data:{kind:string}}).data).kind=draft.template==='batch-location-blind'?'blindArea':'normal';
  if(step.steps)visit(step.steps);
 }};visit(scene.steps);
 return JSON.stringify(scene,null,2);
}

type FieldKind='id'|'string'|'object'|'duration'|'positiveDuration'|'integer'|'steps'|'pointer'|'boolean'|'json'|'hex'|'failure'|'state';
interface StepField {key:string;kind:FieldKind;description:string;optional?:boolean}
interface StepDefinition {type:string;title:string;description:string;fields:readonly StepField[];example:Record<string,unknown>}
const field=(key:string,kind:FieldKind,description:string|(()=>string),optional=false):StepField=>({key,kind,get description(){return typeof description==='function'?description():description;},optional});
export const stepDefinitions:readonly StepDefinition[]=[
 {type:'connect',get title(){return t('scenarios:steps.connect.title');},get description(){return t('scenarios:steps.connect.description');},fields:[],example:{id:'connect',type:'connect'}},
 {type:'send',get title(){return t('scenarios:steps.send.title');},get description(){return t('scenarios:steps.send.description');},fields:[field('message','object',()=>t('scenarios:steps.send.message')),field('bindings','object',()=>t('scenarios:steps.send.bindings'),true)],example:{id:'heartbeat',type:'send',message:{type:'heartbeat'}}},
 {type:'wait',get title(){return t('scenarios:steps.wait.title');},get description(){return t('scenarios:steps.wait.description');},fields:[field('request','id',()=>t('scenarios:steps.request')),field('timeout','positiveDuration',()=>t('scenarios:steps.wait.timeout'))],example:{id:'heartbeat-response',type:'wait',request:'heartbeat',timeout:'5s'}},
 {type:'extract',get title(){return t('scenarios:steps.extract.title');},get description(){return t('scenarios:steps.extract.description');},fields:[field('request','id',()=>t('scenarios:steps.request')),field('path','pointer',()=>t('scenarios:steps.extract.path')),field('variable','id',()=>t('scenarios:steps.extract.variable'))],example:{id:'extract-auth-code',type:'extract',request:'register',path:'/body/data/authenticationCode',variable:'authCode'}},
 {type:'assert',get title(){return t('scenarios:steps.assert.title');},get description(){return t('scenarios:steps.assert.description');},fields:[field('request','id',()=>t('scenarios:steps.request')),field('path','pointer',()=>t('scenarios:steps.assert.path')),field('equals','json',()=>t('scenarios:steps.assert.equals'))],example:{id:'assert-heartbeat-success',type:'assert',request:'heartbeat',path:'/body/data/result',equals:0}},
 {type:'delay',get title(){return t('scenarios:steps.delay.title');},get description(){return t('scenarios:steps.delay.description');},fields:[field('duration','duration',()=>t('scenarios:steps.delay.duration'))],example:{id:'pause',type:'delay',duration:'500ms'}},
 {type:'loop',get title(){return t('scenarios:steps.loop.title');},get description(){return t('scenarios:steps.loop.description');},fields:[field('count','integer',()=>t('scenarios:steps.loop.count')),field('steps','steps',()=>t('scenarios:steps.loop.steps'))],example:{id:'repeat-heartbeat',type:'loop',count:3,steps:[{id:'loop-heartbeat',type:'send',message:{type:'heartbeat'}},{id:'loop-heartbeat-response',type:'wait',request:'loop-heartbeat',timeout:'5s'},{id:'loop-pause',type:'delay',duration:'1s'}]}},
 {type:'periodic',get title(){return t('scenarios:steps.periodic.title');},get description(){return t('scenarios:steps.periodic.description');},fields:[field('interval','positiveDuration',()=>t('scenarios:steps.periodic.interval')),field('steps','steps',()=>t('scenarios:steps.periodic.steps')),field('onFailure','failure',()=>t('scenarios:steps.periodic.failure'),true),field('resumeAfterReconnect','boolean',()=>t('scenarios:steps.periodic.resume'),true)],example:{id:'heartbeats',type:'periodic',interval:'30s',onFailure:'recordAndContinue',resumeAfterReconnect:true,steps:[{id:'heartbeat',type:'send',message:{type:'heartbeat'}},{id:'heartbeat-response',type:'wait',request:'heartbeat',timeout:'5s'}]}},
 {type:'generateLocation',get title(){return t('scenarios:steps.generate.title');},get description(){return t('scenarios:steps.generate.description');},fields:[field('variable','id',()=>t('scenarios:steps.generate.variable')),field('config','object',()=>t('scenarios:steps.generate.config'))],example:{id:'generate-position',type:'generateLocation',variable:'position',config:{base:{alarm:0,status:3,latitude:31230400,longitude:121473700,altitude:10,speed:485,direction:90,time:{year:2026,month:1,day:1,hour:0,minute:0,second:0},extras:[]},latitudeStep:0,longitudeStep:0,secondsStep:1}}},
 {type:'waitState',get title(){return t('scenarios:steps.waitState.title');},get description(){return t('scenarios:steps.waitState.description');},fields:[field('state','state',()=>t('scenarios:steps.waitState.states')),field('timeout','positiveDuration',()=>t('scenarios:steps.waitState.timeout'))],example:{id:'wait-online',type:'waitState',state:'online',timeout:'5s'}},
 {type:'rawSend',get title(){return t('scenarios:steps.raw.title');},get description(){return t('scenarios:steps.raw.description');},fields:[field('hex','hex',()=>t('scenarios:steps.raw.hex')),field('response','object',()=>t('scenarios:steps.raw.response'),true)],example:{id:'raw-heartbeat',type:'rawSend',hex:'7E0002000001380000000100013B7E'}},
 {type:'disconnect',get title(){return t('scenarios:steps.disconnect.title');},get description(){return t('scenarios:steps.disconnect.description');},fields:[],example:{id:'disconnect',type:'disconnect'}},
];

export interface ScenarioDiagnostic {path:string;message:string;line:number;column:number;tone:'error'|'warning'}
const isObject=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const validId=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(value);
const validPointer=(value:unknown)=>typeof value==='string'&&(value===''||value.startsWith('/'))&&!/~(?![01])/.test(value);
/** Local structural help, deliberately not a second implementation of Rust message encoding/preflight. */
export function inspectScenarioText(text:string):ScenarioDiagnostic[]{
 const errors:ParseError[]=[];const tree=parseTree(text,errors,{allowTrailingComma:false,disallowComments:true});const result:ScenarioDiagnostic[]=[];
 const report=(path:(string|number)[],message:string,tone:ScenarioDiagnostic['tone']='error',offset?:number)=>{
  if(result.length>=20)return;
  const position=offset??(tree?findNodeAtLocation(tree,path)?.offset:0)??0,lines=text.slice(0,position).split('\n');
  const display=path.reduce<string>((name,part)=>typeof part==='number'?`${name}[${part}]`:name?`${name}.${part}`:part,'');
  result.push({path:display||t('scenarios:validation.document'),message,line:lines.length,column:lines.at(-1)!.length+1,tone});
 };
 if(errors.length||!tree){report([],t('scenarios:validation.json'),'error',errors[0]?.offset);return result;}
 const doc:unknown=getNodeValue(tree);
 if(!isObject(doc)){report([],t('scenarios:validation.object'));return result;}
 for(const key of Object.keys(doc))if(!['formatVersion','name','variables','steps'].includes(key))report([key],t('scenarios:validation.unknownField',{field:key}));
 if(doc.formatVersion!==1)report(['formatVersion'],t('scenarios:validation.version'));
 if(typeof doc.name!=='string'||!doc.name.trim())report(['name'],t('scenarios:validation.name'));
 if(doc.variables!==undefined&&!isObject(doc.variables))report(['variables'],t('scenarios:validation.variables'));
 if(isObject(doc.variables))for(const key of Object.keys(doc.variables))if(!validId(key)||key.startsWith('terminal.')||key.startsWith('generation.'))report(['variables',key],t('scenarios:validation.variableName'));
 const ids=new Set<string>();let count=0;
 const check=(steps:unknown,path:(string|number)[],depth:number,prior:ReadonlySet<string>)=>{
  if(!Array.isArray(steps)){report(path,t('scenarios:validation.steps'));return;}
  if(depth>16){report(path,t('scenarios:validation.depth'));return;}
  const requests=new Set(prior);
  for(let index=0;index<steps.length&&result.length<20;index++){
   const step:unknown=steps[index],at=[...path,index];if(++count>10000){report(at,t('scenarios:validation.count'));return;}
   if(!isObject(step)){report(at,t('scenarios:validation.step'));continue;}
   if(!validId(step.id))report([...at,'id'],t('scenarios:validation.id'));
   else if(ids.has(step.id as string))report([...at,'id'],t('scenarios:validation.duplicateId',{id:step.id}));else ids.add(step.id as string);
   if(Object.hasOwn(step,'alias')&&typeof step.alias!=='string')report([...at,'alias'],t('scenarios:validation.alias'));
   const definition=stepDefinitions.find(item=>item.type===step.type);
   if(!definition){report([...at,'type'],t('scenarios:validation.stepType',{type:String(step.type??'')}));continue;}
   for(const key of Object.keys(step))if(!['id','alias','type',...definition.fields.map(field=>field.key)].includes(key))report([...at,key],t('scenarios:validation.stepField',{type:step.type,field:key}));
   for(const {key,kind,optional} of definition.fields){
    if(!Object.hasOwn(step,key)){if(!optional)report([...at,key],t('scenarios:validation.required',{field:key}));continue;}
    const value=step[key];if(key==='response'&&value===null)continue;let issue='';
    if(kind==='id'&&!validId(value))issue=t('scenarios:validation.identifier');
    if(kind==='string'&&typeof value!=='string')issue=t('scenarios:validation.string');
    if(kind==='object'&&!isObject(value))issue=t('scenarios:validation.jsonObject');
    if((kind==='duration'||kind==='positiveDuration')&&!validDuration(value,kind==='positiveDuration'))issue=t(kind==='positiveDuration'?'scenarios:validation.positiveDuration':'scenarios:validation.nonnegativeDuration');
    if(kind==='integer'&&(!Number.isInteger(value)||Number(value)<0||Number(value)>4294967295))issue=t('scenarios:validation.integer');
    if(kind==='pointer'&&!validPointer(value))issue=t('scenarios:validation.pointer');
    if(kind==='boolean'&&typeof value!=='boolean')issue=t('scenarios:validation.boolean');
    if(kind==='hex'&&(typeof value!=='string'||! /^(?:[0-9a-fA-F]{2})*$/.test(value.replace(/[\t\n\v\f\r ]/g,''))))issue=t('scenarios:validation.hex');
    if(kind==='failure'&&!['recordAndContinue','stopTerminal'].includes(String(value)))issue=t('scenarios:validation.failure');
    if(kind==='state'&&!['prepared','connecting','endpointReady','registering','registered','authenticating','online','waitingReconnect','stopped','failed'].includes(String(value)))issue=t('scenarios:validation.state');
    if(issue)report([...at,key],`${key}：${issue}`);
   }
   if(['wait','extract','assert'].includes(definition.type)&&validId(step.request)&&!requests.has(step.request as string))report([...at,'request'],t('scenarios:validation.priorRequest',{id:step.request}));
   if(definition.type==='send'){
    if(isObject(step.message)&&typeof step.message.type!=='string')report([...at,'message','type'],t('scenarios:validation.messageType'));
    if(isObject(step.bindings))for(const [pointer,variable] of Object.entries(step.bindings))if(!validPointer(pointer)||(pointer!=='/data'&&!pointer.startsWith('/data/'))||!validId(variable))report([...at,'bindings',pointer],t('scenarios:validation.bindings'));
   }
   if(['extract','generateLocation'].includes(definition.type)&&typeof step.variable==='string'&&(step.variable.startsWith('terminal.')||step.variable.startsWith('generation.')))report([...at,'variable'],t('scenarios:validation.reserved'));
   if(definition.type==='loop'||definition.type==='periodic')check(step.steps,[...at,'steps'],depth+1,requests);
   if((definition.type==='send'||definition.type==='rawSend')&&typeof step.id==='string')requests.add(step.id);
  }
 };
 check(doc.steps,['steps'],0,new Set());
 if(Array.isArray(doc.steps)&&doc.steps.length===0)report(['steps'],t('scenarios:validation.empty'),'warning');
 return result;
}
