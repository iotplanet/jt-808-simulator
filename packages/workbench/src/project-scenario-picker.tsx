import {useEffect,useRef,useState} from 'react';
import type {Edition,ProjectConfig,SharedResourceKind,SharedResourcePage,SharedResourceSummary} from './contracts';
import {hostError} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {ScenarioPicker} from './scenario-picker';
import {SharedResourcePicker} from './shared-resource-picker';
import {bindingFor} from './shared-resource-state';
import {selectSharedScenario} from './project-scenario-selection';

/** The visible selector is also the public-library entry point, for common and group scenes. */
export function ProjectScenarioPicker({adapter,config,groupIndex,label,ariaLabel=label,versions,onConfigChange,onManageResources,onLibrary,onError}:{
 adapter:ProjectAdapter;config:ProjectConfig;groupIndex?:number;label:string;ariaLabel?:string;versions:readonly Edition[];
 onConfigChange:(config:ProjectConfig)=>void;onManageResources:(reference?:string)=>void;
 onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;
}) {
 const group=groupIndex===undefined?undefined:config.profile.groups[groupIndex];
 const value=groupIndex===undefined?config.profile.scenario:group?.scenario;
 const effective=value??config.profile.scenario;
 const origin=effective?bindingFor(config,{type:'scenario',path:effective}):undefined;
 const [open,setOpen]=useState(false),[page,setPage]=useState(0),[catalog,setCatalog]=useState<SharedResourcePage>(),[loading,setLoading]=useState(false),[applying,setApplying]=useState(false),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 const current=useRef({config,onConfigChange,onError});current.current={config,onConfigChange,onError};const generation=useRef(0),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++;};},[]);
 useEffect(()=>{let stale=false;if(!open)return;setLoading(true);setError('');void adapter.call('sharedResourceList',{kind:'scenario',offset:page*20,limit:20}).then(result=>{if(!stale){setCatalog(result);setPage(result.offset/20);}}).catch(error=>{if(!stale){setCatalog(undefined);setError(hostError(error).message);}}).finally(()=>{if(!stale)setLoading(false);});return()=>{stale=true;};},[adapter,open,page,refresh]);
 const assign=(reference:string|undefined)=>onConfigChange({...config,profile:groupIndex===undefined?{...config.profile,scenario:reference??config.profile.scenario}:{...config.profile,groups:config.profile.groups.map((group,index)=>index===groupIndex?{...group,scenario:reference}:group)}});
 const choose=async(resource:SharedResourceSummary)=>{
  const request=++generation.current;setApplying(true);
  try{
   const next=await selectSharedScenario(adapter,config,resource,versions,groupIndex);
   if(!mounted.current||request!==generation.current)return;
   if(current.current.config!==config)throw new Error('项目草稿已变化，请重新选择公共场景，避免覆盖其他修改。');
   current.current.onConfigChange(next);
  }catch(error){if(mounted.current&&request===generation.current)current.current.onError(error);}
  finally{if(mounted.current&&request===generation.current)setApplying(false);}
 };
 const manage=()=>{setOpen(false);onLibrary(undefined,'scenario');};
 const actions=effective&&!effective.startsWith('builtin:')&&<SharedResourcePicker {...{adapter,config,onLibrary,onError,versions}} kind="scenario" target={{type:'scenario',path:effective}} allowSelection={false} showOrigin={false} onChange={(next,target)=>{
   onConfigChange(target?.type==='scenario'?{...next,profile:groupIndex===undefined?{...next.profile,scenario:target.path}:{...next.profile,groups:next.profile.groups.map((group,index)=>index===groupIndex?{...group,scenario:target.path}:group)}}:next);
  }}/>;
 return <div className="project-scenario-picker">
  <ScenarioPicker {...{label,ariaLabel,value,versions,onManageResources,origin,actions}} onChange={assign} resources={config.resources} inherit={groupIndex===undefined?undefined:{reference:config.profile.scenario}} library={{entries:catalog?.entries??[],total:catalog?.total??0,page,loading,applying,error,onOpenChange:setOpen,onPageChange:setPage,onRetry:()=>setRefresh(value=>value+1),onSelect:resource=>void choose(resource),onManage:manage}}/>
 </div>;
}
