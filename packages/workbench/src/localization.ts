import {createInstance} from 'i18next';
import zhCN from './locales/zh-CN.json' with {type:'json'};
import zhTW from './locales/zh-TW.json' with {type:'json'};
import zhHK from './locales/zh-HK.json' with {type:'json'};
import en from './locales/en.json' with {type:'json'};

export const languages=[
 {id:'zh-CN',name:'简体中文'},
 {id:'zh-TW',name:'繁體中文（台灣）'},
 {id:'zh-HK',name:'繁體中文（香港）'},
 {id:'en',name:'English'},
] as const;
export type WorkbenchLanguage=(typeof languages)[number]['id'];
export const LANGUAGE_KEY='jt808.locale';
export const languageResources={'zh-CN':zhCN,'zh-TW':zhTW,'zh-HK':zhHK,en};
export function isWorkbenchLanguage(value:unknown):value is WorkbenchLanguage{return languages.some(language=>language.id===value);}

/** Match regions before scripts: zh-Hant-HK must not select Taiwan. */
export function matchLanguage(value:string):WorkbenchLanguage|undefined{
 let locale:Intl.Locale;
 try{locale=new Intl.Locale(value);}catch{return;}
 if(locale.language==='en')return 'en';
 if(locale.language!=='zh')return;
 if(locale.region==='HK'||locale.region==='MO')return 'zh-HK';
 if(locale.region==='TW')return 'zh-TW';
 if(locale.region==='CN'||locale.region==='SG')return 'zh-CN';
 return locale.script==='Hant'?'zh-TW':'zh-CN';
}
export function preferredLanguage(saved:unknown,deviceLanguages:readonly string[]):WorkbenchLanguage{
 if(isWorkbenchLanguage(saved))return saved;
 for(const language of deviceLanguages){const matched=matchLanguage(language);if(matched)return matched;}
 return 'en';
}

export const workbenchI18n=createInstance();
// Synchronous, bundled dictionaries: no language-file requests or suspense remounts.
// Standalone presenters retain the historical Chinese default; the app resolves
// its device preference before rendering either authentication or project views.
void workbenchI18n.init({
 resources:languageResources,lng:'zh-CN',fallbackLng:'en',supportedLngs:languages.map(language=>language.id),
 load:'currentOnly',initAsync:false,defaultNS:'common',keySeparator:'.',
 interpolation:{escapeValue:false},returnNull:false,returnEmptyString:false,
});
export const currentLanguage=():WorkbenchLanguage=>isWorkbenchLanguage(workbenchI18n.language)?workbenchI18n.language:'en';
/** Counts may arrive as exact integers; never coerce protocol-sized values to Number. */
export function translate(key:string,params:Record<string,unknown>={}):string{
 const count=params.count;
 if(typeof count==='bigint'||typeof count==='number'&&Number.isSafeInteger(count)||typeof count==='string'&&count.length<=256&&/^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,3}(?:,\d{4})+)$/.test(count)){
  const integer=typeof count==='string'?BigInt(count.replaceAll(',','')):BigInt(count);
  const branch=`${key}_${integer===1n?'one':'other'}`;
  return String(workbenchI18n.t(workbenchI18n.exists(branch)?branch:key,{...params,count:formatNumber(integer)}));
 }
 return String(workbenchI18n.t(key,params));
}
export interface MessageDescriptor {key:string;params?:Record<string,unknown>}
export type LocalizedMessage=string|MessageDescriptor;
export const message=(key:string,params?:Record<string,unknown>):MessageDescriptor=>({key,...(params?{params}:{})});
export const resolveMessage=(value:LocalizedMessage):string=>typeof value==='string'?value:translate(value.key,value.params);

/** Local validation errors retain their meaning while a draft stays mounted. */
export class LocalizedError extends Error {
 readonly key:string;
 readonly params?:Record<string,unknown>;
 constructor(key:string,params?:Record<string,unknown>){
  super();this.key=key;this.params=params;
  Object.defineProperty(this,'message',{get:()=>translate(key,params),configurable:true});
 }
}
export const errorMessage=(error:unknown):string=>error instanceof Error?error.message:String(error??'');

type LanguageStorage=Pick<Storage,'getItem'|'setItem'>;
function deviceStorage():LanguageStorage|undefined{try{return globalThis.localStorage;}catch{return;}}
function deviceLanguages():readonly string[]{return globalThis.navigator?.languages?.length?globalThis.navigator.languages:[globalThis.navigator?.language??'en'];}
let initialized=false;
export function initializeWorkbenchLanguage(storage:LanguageStorage|undefined=deviceStorage(),requested:readonly string[]=deviceLanguages()):WorkbenchLanguage{
 if(initialized)return currentLanguage();
 initialized=true;
 let saved:unknown;try{saved=storage?.getItem(LANGUAGE_KEY);}catch{/* Device storage may be disabled. */}
 const language=preferredLanguage(saved,requested);
 void workbenchI18n.changeLanguage(language);
 if(typeof document!=='undefined')document.documentElement.lang=language;
 return language;
}
export function selectWorkbenchLanguage(language:WorkbenchLanguage,storage:LanguageStorage|undefined=deviceStorage()){
 if(!isWorkbenchLanguage(language))return;
 // Apply before persistence; a blocked device store cannot block this session.
 void workbenchI18n.changeLanguage(language);
 if(typeof document!=='undefined')document.documentElement.lang=language;
 try{storage?.setItem(LANGUAGE_KEY,language);}catch{/* Keep the in-memory choice. */}
}

const numberFormats=new Map<string,Intl.NumberFormat>();
export function formatNumber(value:number|bigint,options:Intl.NumberFormatOptions={},language:WorkbenchLanguage=currentLanguage()):string{
 const key=JSON.stringify([language,options]);
 const groupByFour=language!=='en'&&options.useGrouping!==false&&(options.notation??'standard')==='standard';
 let formatter=numberFormats.get(key);
 if(!formatter){
  formatter=new Intl.NumberFormat(language,groupByFour?{...options,useGrouping:false}:options);
  numberFormats.set(key,formatter);
 }
 if(!groupByFour)return formatter.format(value);
 return formatter.formatToParts(value).map(part=>
  part.type==='integer'?part.value.replace(/(.)(?=(?:.{4})+$)/gu,'$1,'):part.value,
 ).join('');
}

export function formatCount(value:unknown):string|undefined{
 if(typeof value==='number'&&Number.isFinite(value)&&value>=0)return formatNumber(value);
 if(typeof value==='bigint'&&value>=0n)return formatNumber(value);
 if(typeof value==='string'&&/^\d+$/.test(value))return formatNumber(BigInt(value));
}
