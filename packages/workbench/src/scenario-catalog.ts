import type {Edition,GroupConfig} from './contracts.ts';

export interface ScenarioChoice {
 reference:string;title:string;description:string;source:'builtin'|'project'|'missing';versions?:readonly Edition[];issue?:string;
}
/** Mirrors the three names accepted by jt808-scenario::builtin_scenario. */
export const builtinScenarios:readonly ScenarioChoice[]=[
 {reference:'builtin:register-location',title:'注册、鉴权与位置上报',source:'builtin',versions:['2011','2013','2019'],description:'连接后注册、鉴权；每 30 秒发送心跳，每秒上报 1 个位置点（0x0200）。'},
 {reference:'builtin:batch-location-normal',title:'批量位置上报',source:'builtin',versions:['2013','2019'],description:'连接后注册、鉴权；每 30 秒发送心跳，每秒上报 1 批位置，每批 10 点（0x0704，正常上报）。'},
 {reference:'builtin:batch-location-blind',title:'盲区位置补报',source:'builtin',versions:['2013','2019'],description:'连接后注册、鉴权；每 30 秒发送心跳，每秒补报 1 批位置，每批 10 点（0x0704，盲区补报）。'},
];

export function projectScenarioChoices(resources:Record<string,string>):ScenarioChoice[]{
 return Object.entries(resources).filter(([reference])=>!reference.startsWith('builtin:')).sort(([a],[b])=>a.localeCompare(b)).map(([reference,content])=>{
  // Read metadata only. The original JSON string (including exact large numbers)
  // stays untouched; the Rust preflight remains authoritative for all steps.
  try {
   const scene=JSON.parse(content);
   if(!scene||scene.formatVersion!==1||typeof scene.name!=='string'||!scene.name.trim()||!Array.isArray(scene.steps))return {reference,title:reference,source:'project',description:'此资源不是有效的场景文档。',issue:'需要 formatVersion: 1、name 和 steps 数组；请在场景资源中修正。'};
   return {reference,title:scene.name,source:'project',description:`自定义场景 · ${scene.steps.length} 个顶层步骤；具体交互由项目资源定义，版本兼容性以预检为准。`};
  }catch{return {reference,title:reference,source:'project',description:'场景 JSON 尚未完整或格式错误。',issue:'请在场景资源中修正 JSON 后再选择。'};}
 });
}
export function scenarioChoices(resources:Record<string,string>):ScenarioChoice[]{return [...builtinScenarios,...projectScenarioChoices(resources)];}
export function resolveScenario(reference:string|undefined,choices:readonly ScenarioChoice[]):ScenarioChoice {
 return choices.find(choice=>choice.reference===reference)??{reference:reference??'',title:reference?'未找到场景':'未选择场景',source:'missing',description:'',issue:reference?.startsWith('builtin:')?'此内置场景不存在，请重新选择。':reference?'项目中没有这个场景资源，请导入资源或重新选择。':'请选择一个内置场景或项目场景。'};
}
export function scenarioIssue(choice:ScenarioChoice,versions:readonly Edition[]):string|undefined {
 return choice.issue??(choice.versions&&versions.some(version=>!choice.versions!.includes(version))?'2011 不支持 0x0704；请为 2011 分组选择普通位置上报，或改用 2013 / 2019。':undefined);
}
/** Common choices affect only groups which actually inherit the common scene. */
export function commonScenarioVersions(groups:readonly GroupConfig[]):Edition[]{return [...new Set(groups.filter(group=>group.scenario===undefined).map(group=>group.version))];}
export function scenarioTitle(reference:string|undefined,choices:readonly ScenarioChoice[]):string {
 const choice=resolveScenario(reference,choices);return choice.source==='missing'?(reference||'未选择场景'):choice.title;
}
