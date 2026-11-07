export const projectSortOptions=[
 ['manual','手动排序 · 拖动调整'],
 ['createdAsc','创建时间 · 最早优先'],
 ['createdDesc','创建时间 · 最新优先'],
 ['updatedDesc','修改时间 · 最新优先'],
 ['nameAsc','名称 · 升序'],
 ['nameDesc','名称 · 降序'],
] as const;
export type ProjectSort=(typeof projectSortOptions)[number][0];
export interface ProjectTreePreferences {sort:ProjectSort;expanded:string[]}
type Storage=Pick<globalThis.Storage,'getItem'|'setItem'>;
const defaults=():ProjectTreePreferences=>({sort:'createdAsc',expanded:[]});
const key=(scope:string)=>`jt808.project-tree.v1:${scope}`;
const validSort=(value:unknown):value is ProjectSort=>projectSortOptions.some(([id])=>id===value);

// Only view preferences belong here. Project content and private drafts stay in
// the host/session; stable scope contains the endpoint and authenticated user ID.
export function readProjectTreePreferences(scope:string,storage?:Storage):{value:ProjectTreePreferences;restored:boolean}{
 try{
  const raw=(storage??localStorage).getItem(key(scope));if(!raw)return {value:defaults(),restored:false};
  const value=JSON.parse(raw);
  if(value?.version!==1||!validSort(value.sort)||!Array.isArray(value.expanded)||value.expanded.length>10000||value.expanded.some((id:unknown)=>typeof id!=='string'||!id.length||id.length>200))return {value:defaults(),restored:false};
  return {value:{sort:value.sort,expanded:[...new Set<string>(value.expanded)]},restored:true};
 }catch{return {value:defaults(),restored:false};}
}
export function writeProjectTreePreferences(scope:string,value:ProjectTreePreferences,storage?:Storage):void{
 try{(storage??localStorage).setItem(key(scope),JSON.stringify({version:1,sort:value.sort,expanded:value.expanded.slice(-10000)}));}catch{/* Storage may be unavailable or full; the current view still works. */}
}
