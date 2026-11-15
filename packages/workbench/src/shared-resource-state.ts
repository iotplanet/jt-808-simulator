import {translate as t} from './localization.ts';
import type {GroupConfig,ProjectConfig,ResourceBinding,ResourceTarget} from './contracts.ts';
/** Compare exact source text; merely opening a document is not a modification. */
export function resourceDraftChanged(draft:{name:string;description:string;content:string},saved:typeof draft|undefined):boolean {
 return !saved||draft.name!==saved.name||draft.description!==saved.description||draft.content!==saved.content;
}
export function sameTarget(a:ResourceTarget,b:ResourceTarget):boolean{return a.type===b.type&&(a.type==='commonServer'||a.type==='groupServer'&&b.type==='groupServer'&&a.index===b.index||a.type==='scenario'&&b.type==='scenario'&&a.path===b.path);}
export function targetLabel(target:ResourceTarget):string{return target.type==='commonServer'?t('scenarios:resources.commonServer'):target.type==='groupServer'?t('scenarios:resources.groupServer',{index:target.index+1}):t('scenarios:resources.scenarioPath',{path:target.path});}
export function bindingFor(config:ProjectConfig,target:ResourceTarget):ResourceBinding|undefined{return config.resourceBindings?.find(binding=>sameTarget(binding.target,target));}
export function detachResource(config:ProjectConfig,target:ResourceTarget):ProjectConfig {
 const bindings=config.resourceBindings??[];
 if(target.type==='commonServer'&&config.serverDefaults){
  const inherited=new Set(bindings.flatMap(b=>b.target.type==='groupServer'&&b.inherited?[b.target.index]:[]));
  return {...config,resourceBindings:bindings.filter(b=>b.target.type!=='commonServer'&&!(b.target.type==='groupServer'&&b.inherited)),profile:{...config.profile,groups:config.profile.groups.map((group,index)=>inherited.has(index)?{...group,server:{transport:group.server?.transport??config.profile.server.transport}}:group)}};
 }
 const resourceBindings=bindings.filter(binding=>!sameTarget(binding.target,target)).map(binding=>target.type==='commonServer'&&binding.target.type==='groupServer'&&binding.inherited?{...binding,inherited:false}:binding);
 return {...config,resourceBindings};
}
/** Keep indexed destinations attached to the exact existing group objects after deletion. */
export function remapGroupBindings(config:ProjectConfig,groups:GroupConfig[]):ProjectConfig{
 const old=config.profile.groups;
 const resourceBindings=(config.resourceBindings??[]).flatMap(binding=>{
  if(binding.target.type!=='groupServer')return [binding];
  const previous=old[binding.target.index];let index=groups.indexOf(previous);
  // A normal edit replaces exactly one object without moving the group.
  if(index<0&&groups.length===old.length)index=binding.target.index;
  return index<0?[]:[{...binding,target:{type:'groupServer' as const,index}}];
 });
 return {...config,profile:{...config.profile,groups},resourceBindings};
}
