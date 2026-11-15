import {translate as t} from './localization.ts';
import {parseTree,type ParseError} from 'jsonc-parser';
import {parseAbsolute} from '@internationalized/date';
import {patchScenario} from './scenario-visual-model.ts';
import type {Json} from './contracts.ts';
import type {ProjectDraft} from './project-state.ts';

export type AdvancedSection='limits'|'generation';
export const advancedJsonKeys={limits:'连接限制 JSON',generation:'随机生成 JSON'} as const;
export const advancedFieldKey=(section:AdvancedSection,key:string)=>`advanced.${section}.${key}`;
export const limitDefaults={connectTimeout:'5s',responseTimeout:'5s',maxInflightRequests:32,businessRetries:0,reconnectAttempts:3,initialBackoff:'1s',maxBackoff:'30s',shutdownGrace:'5s',maxBodyBytesPerFrame:1023,maxWireFrameBytes:4096,maxReassembledBytes:4194304,maxReassemblyGroups:16,reassemblyTimeout:'30s',eventRetention:10000,failureRetention:1000};
export const generationDefaults={fixedTime:null,seed:null,timezone:'+08:00'};
export const durationLimitKeys=['connectTimeout','responseTimeout','initialBackoff','maxBackoff','shutdownGrace','reassemblyTimeout'] as const;
const u64=18446744073709551615n;

function durationMillis(value:unknown):bigint{
 const match=typeof value==='string'&&/^(\d+)(ms|s|m|h)$/.exec(value);
 if(!match||match[1].length>128)throw new Error(t('projects:advanced.invalidDuration'));
 const milliseconds=BigInt(match[1])*({ms:1n,s:1000n,m:60000n,h:3600000n}[match[2]]!);
 if(milliseconds===0n||milliseconds>u64)throw new Error(t('projects:advanced.durationRange'));
 return milliseconds;
}

/** Read only known scalar tokens; reject unsafe numbers before converting them for the RPC contract. */
export function inspectAdvanced(section:AdvancedSection,text:string):{value:Record<string,Json>;error?:undefined}|{value?:undefined;error:string}{
 try{
  if(text.length>65536)throw new Error(t('projects:advanced.tooLarge'));
  const errors:ParseError[]=[],root=parseTree(text,errors,{allowTrailingComma:false,disallowComments:true});
  if(!root||errors.length)throw new Error(t('projects:advanced.invalidJson'));
  if(root.type!=='object')throw new Error(t('projects:advanced.objectRequired'));
  const value:Record<string,Json>={},seen=new Set<string>();
  for(const property of root.children??[]){
   const [keyNode,node]=property.children!,key=String(keyNode.value);
   if(seen.has(key))throw new Error(t('projects:advanced.duplicateField',{field:key}));seen.add(key);
   if(!Object.hasOwn(section==='limits'?limitDefaults:generationDefaults,key))throw new Error(t('projects:advanced.unknownField',{field:key}));
   const fail=(message:string):never=>{throw new Error(`${key}：${message}`);};
   if(section==='limits'){
    if((durationLimitKeys as readonly string[]).includes(key)){
     try{durationMillis(node.value);}catch(error){fail((error as Error).message);}value[key]=node.value;
    }else{
     const raw=text.slice(node.offset,node.offset+node.length);
     if(node.type!=='number'||!/^\d+$/.test(raw))fail(t('projects:advanced.integerRequired'));
     const number=BigInt(raw),minimum=['businessRetries','reconnectAttempts'].includes(key)?0n:key==='maxWireFrameBytes'?3n:1n,maximum=key==='maxBodyBytesPerFrame'?1023n:4294967295n;
     if(number<minimum||number>maximum)fail(t('projects:advanced.numberRange',{minimum:minimum,maximum:maximum}));
     value[key]=Number(number);
    }
   }else if(key==='seed'){
    if(node.type==='null'){value[key]=null;continue;}
    if(node.type!=='string'||!/^\d{1,128}$/.test(node.value)||BigInt(node.value)>u64)fail(t('projects:advanced.invalidSeed'));
    value[key]=node.value;
   }else if(key==='fixedTime'){
    if(node.type==='null'){value[key]=null;continue;}
    if(node.type!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(node.value)||!Number.isFinite(Date.parse(node.value)))fail(t('projects:advanced.invalidTimestamp'));
    try{parseAbsolute(node.value,'UTC');}catch{fail(t('projects:advanced.invalidDate'));}
    value[key]=node.value;
   }else{
    if(node.type!=='string'||!/^([+-])(\d{2}):(\d{2})$/.test(node.value)||Number(node.value.slice(1,3))>23||Number(node.value.slice(4))>59)fail(t('projects:advanced.invalidOffset'));
    value[key]=node.value;
   }
  }
  if(section==='limits'&&durationMillis(value.maxBackoff??limitDefaults.maxBackoff)<durationMillis(value.initialBackoff??limitDefaults.initialBackoff))throw new Error(t('projects:advanced.backoffOrder'));
  return {value};
 }catch(error){return {error:(error as Error).message};}
}

export function advancedSource(draft:ProjectDraft,section:AdvancedSection):string{
 return draft.editorText?.[advancedJsonKeys[section]]??JSON.stringify(draft.config.profile[section]??{},null,2);
}
export function hasAdvancedFormError(draft:ProjectDraft,section:AdvancedSection):boolean{
 return Object.keys(draft.editorErrors??{}).some(key=>key.startsWith(`advanced.${section}.`));
}
/** An incomplete form cannot be discarded by switching to raw editing. */
export function editAdvancedJson(draft:ProjectDraft,section:AdvancedSection,text:string):ProjectDraft{
 if(hasAdvancedFormError(draft,section))return draft;
 const parsed=inspectAdvanced(section,text),key=advancedJsonKeys[section],editorText={...draft.editorText},editorErrors={...draft.editorErrors};
 for(const field of Object.keys(editorText))if(field.startsWith(`advanced.${section}.`))delete editorText[field];
 editorText[key]=text;
 if(parsed.error)editorErrors[key]=parsed.error;else delete editorErrors[key];
 return {...draft,editorText,editorErrors,config:parsed.value?{...draft.config,profile:{...draft.config.profile,[section]:parsed.value}}:draft.config};
}
/** Patch one scalar token, preserving other values, whitespace and exact string seeds. */
export function editAdvancedField(draft:ProjectDraft,section:AdvancedSection,key:string,input:string,raw:string|undefined,inputError?:string):ProjectDraft{
 if(inspectAdvanced(section,advancedSource(draft,section)).error)return draft;
 const field=advancedFieldKey(section,key),editorText={...draft.editorText,[field]:input},editorErrors={...draft.editorErrors};
 let next=draft.config,error=inputError;
 if(!error&&raw!==undefined)try{
  const source=advancedSource(draft,section);
  const text=patchScenario(source,[key],raw),parsed=inspectAdvanced(section,text);
  if(parsed.error)throw new Error(parsed.error);
  editorText[advancedJsonKeys[section]]=text;delete editorErrors[advancedJsonKeys[section]];
  next={...draft.config,profile:{...draft.config.profile,[section]:parsed.value!}};
 }catch(cause){error=(cause as Error).message;}
 if(error)editorErrors[field]=error;else delete editorErrors[field];
 return {...draft,editorText,editorErrors,config:next};
}
