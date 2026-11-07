import {findNodeAtLocation,getNodeValue,parseTree,type ParseError} from 'jsonc-parser';
import registrationExample from '../../../examples/scenarios/register-location.json' with {type:'json'};
import batchExample from '../../../examples/scenarios/batch-location-normal.json' with {type:'json'};
import connectionExample from '../../../examples/scenarios/connection-smoke.json' with {type:'json'};
import type {Edition} from './contracts.ts';

interface AuthorStep {id:string;type:string;steps?:AuthorStep[];[key:string]:unknown}
interface AuthorDocument {formatVersion:number;name:string;steps:AuthorStep[]}
export const scenarioTemplates=[
 {id:'register-location',title:'注册、鉴权与位置上报',description:'完整握手 + 周期心跳 + 单点位置上报（0x0200）。',versions:['2011','2013','2019'],file:'location'},
 {id:'batch-location-normal',title:'批量位置上报',description:'完整握手 + 周期心跳 + 正常批量位置上报（0x0704）。',versions:['2013','2019'],file:'batch-location'},
 {id:'batch-location-blind',title:'盲区位置补报',description:'完整握手 + 周期心跳 + 盲区批量位置补报（0x0704）。',versions:['2013','2019'],file:'blind-location'},
 {id:'connection-smoke',title:'连接连通性检查',description:'连接 → 等待 100ms → 断开；只检查传输连接，不注册、不鉴权。',versions:['2011','2013','2019'],file:'connection'},
] as const;
export type ScenarioTemplateId=(typeof scenarioTemplates)[number]['id'];
export interface ScenarioTemplateDraft {template:ScenarioTemplateId;name:string;path:string;heartbeatInterval:string;locationInterval:string;count:string;latitude:string;longitude:string;useCommon:boolean}
/** New opens the editor immediately; templates are a separate, explicit entry. */
export function newBlankScenario(resources:Record<string,string>):{name:string;content:string} {
 let path='scenarios/main.json';
 for(let n=2;Object.hasOwn(resources,path);n++)path=`scenarios/main-${n}.json`;
 return {name:path,content:JSON.stringify({formatVersion:1,name:'新场景',steps:[]},null,2)};
}
export function newScenarioTemplate(resources:Record<string,string>,template:ScenarioTemplateId='register-location'):ScenarioTemplateDraft {
 const item=scenarioTemplates.find(item=>item.id===template)!;
 let path=`scenarios/${item.file}.json`;
 for(let n=2;Object.hasOwn(resources,path);n++)path=`scenarios/${item.file}-${n}.json`;
 return {template,name:item.title,path,heartbeatInterval:'30s',locationInterval:'1s',count:'10',latitude:'31.230400',longitude:'121.473700',useCommon:false};
}
export function templateCommonIssue(draft:ScenarioTemplateDraft,versions:readonly Edition[]):string|undefined {
 return draft.template.startsWith('batch-')&&versions.includes('2011')?'继承公共场景的分组包含 2011，不能使用 0x0704。可先给 2011 分组单独指定普通位置场景。':undefined;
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
 if(!draft.name.trim())errors.push('请填写场景名称。');
 if(!draft.path.endsWith('.json')||new TextEncoder().encode(draft.path).length>240||/[\\:]/.test(draft.path)||draft.path.split('/').some(part=>!part||part==='.'||part==='..'))errors.push('资源路径需为项目内的相对 JSON 路径，例如 scenarios/location.json，不能包含 ..。');
 if(Object.hasOwn(resources,draft.path))errors.push('此资源路径已存在，请换一个路径，已有资源不会被覆盖。');
 if(draft.template!=='connection-smoke'){
  if(!validDuration(draft.heartbeatInterval,true))errors.push('心跳间隔需为正整数加单位，例如 30s、1m。');
  if(!validDuration(draft.locationInterval,true))errors.push('位置上报间隔需为正整数加单位，例如 500ms、1s。');
  if(draft.template.startsWith('batch-')&&(!/^\d+$/.test(draft.count)||Number(draft.count)<1||Number(draft.count)>65535))errors.push('每批点数需为 1～65535 的整数。');
  for(const [key,label,limit] of [['latitude','纬度',90],['longitude','经度',180]] as const){
   if(!/^-?\d+(\.\d{1,6})?$/.test(draft[key])||Math.abs(Number(draft[key]))>limit)errors.push(`${label}需在 -${limit}～${limit} 度之间，最多 6 位小数。`);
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
const field=(key:string,kind:FieldKind,description:string,optional=false):StepField=>({key,kind,description,optional});
export const stepDefinitions:readonly StepDefinition[]=[
 {type:'connect',title:'建立连接',description:'连接当前终端组的目标服务。TCP / UDP、地址、协议版本和号码从终端配置读取。',fields:[],example:{id:'connect',type:'connect'}},
 {type:'send',title:'发送结构化报文',description:'message 填写消息体；消息 ID、终端号码、流水号、校验、转义和分包由 Rust 编码器生成。send 表示提交，等待应答请增加 wait。',fields:[field('message','object','必填。包含 type，以及该消息需要的完整 data。'),field('bindings','object','可选。将 message 中的 /data 路径绑定到变量名，字段必须在模板中存在。',true)],example:{id:'heartbeat',type:'send',message:{type:'heartbeat'}}},
 {type:'wait',title:'等待请求应答',description:'request 填写同一作用域中先前 send / rawSend 的步骤 id，不填消息 ID。应答由执行器按流水号关联。',fields:[field('request','id','先前发送步骤的 id。'),field('timeout','positiveDuration','等待上限，例如 5s；请求自身的超时另由连接限制控制。')],example:{id:'heartbeat-response',type:'wait',request:'heartbeat',timeout:'5s'}},
 {type:'extract',title:'从应答提取变量',description:'从已关联应答中提取字段，写入自定义变量。未收到应答时也会等待，受执行器步骤超时约束。',fields:[field('request','id','先前发送步骤的 id。'),field('path','pointer','应答中的 JSON Pointer，如 /body/data/authenticationCode。'),field('variable','id','写入的自定义变量名，不能以 terminal. 或 generation. 开头。')],example:{id:'extract-auth-code',type:'extract',request:'register',path:'/body/data/authenticationCode',variable:'authCode'}},
 {type:'assert',title:'断言应答字段',description:'检查应答中的字段是否等于期望的 JSON 值。数字 0 和字符串 "0" 不相同。',fields:[field('request','id','先前发送步骤的 id。'),field('path','pointer','应答中的 JSON Pointer。'),field('equals','json','期望值，保留数字、字符串、布尔等 JSON 类型。')],example:{id:'assert-heartbeat-success',type:'assert',request:'heartbeat',path:'/body/data/result',equals:0}},
 {type:'delay',title:'等待一段时间',description:'暂停当前步骤序列；不会暂停其他独立周期块。',fields:[field('duration','duration','非负时长，单位为 ms、s、m、h，例如 500ms。')],example:{id:'pause',type:'delay',duration:'500ms'}},
 {type:'loop',title:'执行固定次数',description:'按 count 重复执行子步骤。子作用域继承父级变量，子级提取值不回写父级。',fields:[field('count','integer','非负整数，重复执行次数。'),field('steps','steps','子步骤数组；其中的 id 在整份文档中也必须唯一。')],example:{id:'repeat-heartbeat',type:'loop',count:3,steps:[{id:'loop-heartbeat',type:'send',message:{type:'heartbeat'}},{id:'loop-heartbeat-response',type:'wait',request:'loop-heartbeat',timeout:'5s'},{id:'loop-pause',type:'delay',duration:'1s'}]}},
 {type:'periodic',title:'周期执行',description:'第一轮立即执行，之后按 interval 调度。上一轮过慢时跳过漏掉的周期，不追赶补发；可并行声明心跳和位置两个周期。',fields:[field('interval','positiveDuration','正数周期，例如 30s、1s。'),field('steps','steps','每轮执行的子步骤。'),field('onFailure','failure','可选。recordAndContinue（默认）记录失败后继续；stopTerminal 停止此终端。',true),field('resumeAfterReconnect','boolean','可选，默认 false。true 表示重连并鉴权后继续后续周期，不重放旧请求。',true)],example:{id:'heartbeats',type:'periodic',interval:'30s',onFailure:'recordAndContinue',resumeAfterReconnect:true,steps:[{id:'heartbeat',type:'send',message:{type:'heartbeat'}},{id:'heartbeat-response',type:'wait',request:'heartbeat',timeout:'5s'}]}},
 {type:'generateLocation',title:'生成位置数据',description:'生成位置或批量位置并写入变量，之后用 send.bindings 绑定到 /data。config.base 是完整 Position；经纬度使用度 × 10⁶ 的无符号整数，南纬/西经由 status 位表示，速度单位为 0.1 km/h。',fields:[field('variable','id','写入的自定义变量名。'),field('config','object','完整 base；可选 latitudeStep、longitudeStep、secondsStep、jitter；批量还需 batchKind（normal / blindArea）及 count。')],example:{id:'generate-position',type:'generateLocation',variable:'position',config:{base:{alarm:0,status:3,latitude:31230400,longitude:121473700,altitude:10,speed:485,direction:90,time:{year:2026,month:1,day:1,hour:0,minute:0,second:0},extras:[]},latitudeStep:0,longitudeStep:0,secondsStep:1}}},
 {type:'waitState',title:'等待终端状态',description:'等待终端生命周期达到指定状态，例如 online 表示已经鉴权上线。',fields:[field('state','state','prepared / connecting / endpointReady / registering / registered / authenticating / online / waitingReconnect / stopped / failed。'),field('timeout','positiveDuration','正数等待上限，例如 5s。')],example:{id:'wait-online',type:'waitState',state:'online',timeout:'5s'}},
 {type:'rawSend',title:'原样发送 Hex',description:'用于异常帧和协议边界测试。字节原样发送，不会替换号码、流水号或修复校验。示例是固定号码的 2013 心跳，不能直接用于任意终端或版本。',fields:[field('hex','hex','十六进制字节字符串；每个字节两位，可含空格或换行，例如 7E 00 … 7E。'),field('response','object','可选。无法从原始帧推断请求身份时，提供 messageId 和 serialNumber 以支持 wait / extract / assert。',true)],example:{id:'raw-heartbeat',type:'rawSend',hex:'7E0002000001380000000100013B7E'}},
 {type:'disconnect',title:'断开连接',description:'关闭此终端的当前连接。其他模拟终端继续独立运行。',fields:[],example:{id:'disconnect',type:'disconnect'}},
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
  result.push({path:display||'文档',message,line:lines.length,column:lines.at(-1)!.length+1,tone});
 };
 if(errors.length||!tree){report([],'JSON 尚未完整或格式错误：请使用双引号，不要添加注释或末尾逗号。','error',errors[0]?.offset);return result;}
 const doc:unknown=getNodeValue(tree);
 if(!isObject(doc)){report([],'场景必须是包含 formatVersion、name 和 steps 的 JSON 对象。');return result;}
 for(const key of Object.keys(doc))if(!['formatVersion','name','variables','steps'].includes(key))report([key],`未知的文档字段 ${key}。`);
 if(doc.formatVersion!==1)report(['formatVersion'],'格式版本需为数字 1。');
 if(typeof doc.name!=='string'||!doc.name.trim())report(['name'],'请填写非空的场景名称。');
 if(doc.variables!==undefined&&!isObject(doc.variables))report(['variables'],'变量初值需为对象，例如 {"authCode":""}。');
 if(isObject(doc.variables))for(const key of Object.keys(doc.variables))if(!validId(key)||key.startsWith('terminal.')||key.startsWith('generation.'))report(['variables',key],'变量名需为 1～128 个英文字母、数字、点、下划线或短横线，不能覆盖 terminal. / generation. 内置变量。');
 const ids=new Set<string>();let count=0;
 const check=(steps:unknown,path:(string|number)[],depth:number,prior:ReadonlySet<string>)=>{
  if(!Array.isArray(steps)){report(path,'steps 必须是步骤数组。');return;}
  if(depth>16){report(path,'步骤嵌套不能超过 16 层。');return;}
  const requests=new Set(prior);
  for(let index=0;index<steps.length&&result.length<20;index++){
   const step:unknown=steps[index],at=[...path,index];if(++count>10000){report(at,'声明的步骤不能超过 10000 个。');return;}
   if(!isObject(step)){report(at,'每个步骤必须是包含 id 和 type 的对象。');continue;}
   if(!validId(step.id))report([...at,'id'],'id 需为 1～128 个英文字母、数字、点、下划线或短横线。');
   else if(ids.has(step.id as string))report([...at,'id'],`步骤 id「${step.id}」重复，整份文档中必须唯一。`);else ids.add(step.id as string);
   if(Object.hasOwn(step,'alias')&&typeof step.alias!=='string')report([...at,'alias'],'显示别名 alias 需为字符串；不使用时可留空或省略。');
   const definition=stepDefinitions.find(item=>item.type===step.type);
   if(!definition){report([...at,'type'],`未知步骤类型「${String(step.type??'')}」，请在编写指南中选择支持的 type。`);continue;}
   for(const key of Object.keys(step))if(!['id','alias','type',...definition.fields.map(field=>field.key)].includes(key))report([...at,key],`${step.type} 不支持字段 ${key}。`);
   for(const {key,kind,optional} of definition.fields){
    if(!Object.hasOwn(step,key)){if(!optional)report([...at,key],`缺少必填字段 ${key}，可在编写指南查看示例。`);continue;}
    const value=step[key];if(key==='response'&&value===null)continue;let issue='';
    if(kind==='id'&&!validId(value))issue='需为 1～128 个英文字母、数字、点、下划线或短横线。';
    if(kind==='string'&&typeof value!=='string')issue='需为字符串。';
    if(kind==='object'&&!isObject(value))issue='需为 JSON 对象。';
    if((kind==='duration'||kind==='positiveDuration')&&!validDuration(value,kind==='positiveDuration'))issue=`需为${kind==='positiveDuration'?'正':'非负'}整数加 ms / s / m / h，例如 500ms、1s。`;
    if(kind==='integer'&&(!Number.isInteger(value)||Number(value)<0||Number(value)>4294967295))issue='需为 0～4294967295 的整数。';
    if(kind==='pointer'&&!validPointer(value))issue='需为 JSON Pointer，例如 /body/data/result；~ 转义只能是 ~0 或 ~1。';
    if(kind==='boolean'&&typeof value!=='boolean')issue='需为 true 或 false。';
    if(kind==='hex'&&(typeof value!=='string'||! /^(?:[0-9a-fA-F]{2})*$/.test(value.replace(/[\t\n\v\f\r ]/g,''))))issue='需为十六进制字节字符串，每个字节两位，可含空格或换行。';
    if(kind==='failure'&&!['recordAndContinue','stopTerminal'].includes(String(value)))issue='仅支持 recordAndContinue 或 stopTerminal。';
    if(kind==='state'&&!['prepared','connecting','endpointReady','registering','registered','authenticating','online','waitingReconnect','stopped','failed'].includes(String(value)))issue='未知终端状态，可在编写指南查看状态列表。';
    if(issue)report([...at,key],`${key}：${issue}`);
   }
   if(['wait','extract','assert'].includes(definition.type)&&validId(step.request)&&!requests.has(step.request as string))report([...at,'request'],`「${step.request}」不是当前作用域中先前发送的步骤 id。`);
   if(definition.type==='send'){
    if(isObject(step.message)&&typeof step.message.type!=='string')report([...at,'message','type'],'message.type 需为消息体类型，如 heartbeat、registration、position。');
    if(isObject(step.bindings))for(const [pointer,variable] of Object.entries(step.bindings))if(!validPointer(pointer)||(pointer!=='/data'&&!pointer.startsWith('/data/'))||!validId(variable))report([...at,'bindings',pointer],'绑定格式应为 {"/data/字段":"变量名"}，只允许绑定 /data 及其子路径。');
   }
   if(['extract','generateLocation'].includes(definition.type)&&typeof step.variable==='string'&&(step.variable.startsWith('terminal.')||step.variable.startsWith('generation.')))report([...at,'variable'],'不能覆盖 terminal. / generation. 内置变量。');
   if(definition.type==='loop'||definition.type==='periodic')check(step.steps,[...at,'steps'],depth+1,requests);
   if((definition.type==='send'||definition.type==='rawSend')&&typeof step.id==='string')requests.add(step.id);
  }
 };
 check(doc.steps,['steps'],0,new Set());
 if(Array.isArray(doc.steps)&&doc.steps.length===0)report(['steps'],'这是空场景，没有任何交互步骤。建议从模板创建。','warning');
 return result;
}
