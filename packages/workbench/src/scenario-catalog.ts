import {translate as t} from './localization.ts';
import type {Edition,GroupConfig} from './contracts.ts';

export interface ScenarioChoice {
 reference:string;title:string;description:string;source:'builtin'|'project'|'missing';versions?:readonly Edition[];issue?:string;
}
/** Mirrors the three names accepted by jt808-scenario::builtin_scenario. */
export const builtinScenarios:readonly ScenarioChoice[]=[
 {reference:'builtin:register-location',get title(){return t('scenarios:catalog.register');},source:'builtin',versions:['2011','2013','2019'],get description(){return t('scenarios:catalog.registerDescription');}},
 {reference:'builtin:batch-location-normal',get title(){return t('scenarios:catalog.batch');},source:'builtin',versions:['2013','2019'],get description(){return t('scenarios:catalog.batchDescription');}},
 {reference:'builtin:batch-location-blind',get title(){return t('scenarios:catalog.blind');},source:'builtin',versions:['2013','2019'],get description(){return t('scenarios:catalog.blindDescription');}},
];

export function projectScenarioChoices(resources:Record<string,string>):ScenarioChoice[]{
 return Object.entries(resources).filter(([reference])=>!reference.startsWith('builtin:')).sort(([a],[b])=>a.localeCompare(b)).map(([reference,content])=>{
  // Read metadata only. The original JSON string (including exact large numbers)
  // stays untouched; the Rust preflight remains authoritative for all steps.
  try {
   const scene=JSON.parse(content);
   if(!scene||scene.formatVersion!==1||typeof scene.name!=='string'||!scene.name.trim()||!Array.isArray(scene.steps))return {reference,title:reference,source:'project',description:t('scenarios:catalog.invalidDocument'),issue:t('scenarios:catalog.requiredFields')};
   return {reference,title:scene.name,source:'project',description:t('scenarios:catalog.customDescription',{count:scene.steps.length})};
  }catch{return {reference,title:reference,source:'project',description:t('scenarios:catalog.invalidJson'),issue:t('scenarios:catalog.fixJson')};}
 });
}
export function scenarioChoices(resources:Record<string,string>):ScenarioChoice[]{return [...builtinScenarios,...projectScenarioChoices(resources)];}
export function resolveScenario(reference:string|undefined,choices:readonly ScenarioChoice[]):ScenarioChoice {
 return choices.find(choice=>choice.reference===reference)??{reference:reference??'',title:reference?t('scenarios:catalog.notFound'):t('scenarios:catalog.notSelected'),source:'missing',description:'',issue:reference?.startsWith('builtin:')?t('scenarios:catalog.unknownBuiltin'):reference?t('scenarios:catalog.missingResource'):t('scenarios:catalog.choose')};
}
export function scenarioIssue(choice:ScenarioChoice,versions:readonly Edition[]):string|undefined {
 return choice.issue??(choice.versions&&versions.some(version=>!choice.versions!.includes(version))?t('scenarios:catalog.batchCompatibility'):undefined);
}
/** Common choices affect only groups which actually inherit the common scene. */
export function commonScenarioVersions(groups:readonly GroupConfig[]):Edition[]{return [...new Set(groups.filter(group=>group.scenario===undefined).map(group=>group.version))];}
export function scenarioTitle(reference:string|undefined,choices:readonly ScenarioChoice[]):string {
 const choice=resolveScenario(reference,choices);return choice.source==='missing'?(reference||t('scenarios:catalog.notSelected')):choice.title;
}
