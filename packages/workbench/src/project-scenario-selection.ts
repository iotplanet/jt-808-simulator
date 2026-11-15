import {translate as t} from './localization.ts';
import type {Edition,ProjectConfig,SharedResourceSummary} from './contracts.ts';
import type {ProjectAdapter} from './project-contracts.ts';
import {formatDateTime} from './display-time.ts';

export function sharedScenarioIssue(resource:Pick<SharedResourceSummary,'compatibleVersions'>,versions:readonly Edition[]):string|undefined {
 const supported=resource.compatibleVersions;
 if(supported&&versions.some(version=>!supported.includes(version)))return t('scenarios:selection.incompatible',{versions:supported.join(' / ')});
}

/** Reuse only the identical pinned origin; never overwrite a project-local scene. */
export function sharedScenarioPath(config:ProjectConfig,resource:Pick<SharedResourceSummary,'id'|'revision'|'createdAt'>):string {
 const {id:resourceId,revision}=resource;
 const pinned=config.resourceBindings?.find(binding=>binding.target.type==='scenario'&&binding.resourceId===resourceId&&binding.revision===revision&&Object.hasOwn(config.resources,binding.target.path));
 if(pinned?.target.type==='scenario')return pinned.target.path;
 const created=new Date(resource.createdAt);
 const prefix=formatDateTime(Number.isNaN(created.getTime())?new Date():created).replace(/[-:.]/g,'').replace(' ','-');
 // A stable short suffix keeps same-time resources distinct, including legacy IDs.
 let hash=0x811c9dc5;for(const byte of new TextEncoder().encode(resourceId))hash=Math.imul(hash^byte,0x01000193)>>>0;
 const base=`scenarios/library-${prefix}-${hash.toString(16).padStart(8,'0')}-v${revision}`;
 let path=`${base}.json`,suffix=2;
 while(Object.hasOwn(config.resources,path))path=`${base}-${suffix++}.json`;
 return path;
}

/** Selecting a public scene materializes exact source + pinned metadata before assigning it. */
export async function selectSharedScenario(adapter:ProjectAdapter,config:ProjectConfig,resource:SharedResourceSummary,versions:readonly Edition[],groupIndex?:number):Promise<ProjectConfig> {
 if(groupIndex!==undefined&&!config.profile.groups[groupIndex])throw new Error(t('scenarios:selection.groupChanged'));
 const source=await adapter.call('sharedResourceGet',{resourceId:resource.id,revision:resource.revision});
 if(source.deleted||source.data.kind!=='scenario')throw new Error(t('scenarios:selection.deleted'));
 const issue=sharedScenarioIssue(source,versions);if(issue)throw new Error(issue);
 const path=sharedScenarioPath(config,source);
 const next=await adapter.call('sharedResourceApply',{resourceId:source.id,revision:source.revision,target:{type:'scenario',path},config});
 return {...next,profile:groupIndex===undefined?{...next.profile,scenario:path}:{...next.profile,groups:next.profile.groups.map((group,index)=>index===groupIndex?{...group,scenario:path}:group)}};
}
