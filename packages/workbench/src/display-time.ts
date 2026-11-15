import {translate as t} from './localization.ts';
const pad=(value:number,width=2)=>String(value).padStart(width,'0');
const zonedFormats=new Map<string,Intl.DateTimeFormat>();

/** Stable display only: API timestamps and editable/exported source stay intact. */
export function formatDateTime(value:unknown,timeZone?:string):string{
 if(value===null||value===undefined||value==='')return t('common:noRecords');
 if(typeof value!=='string'&&!(value instanceof Date))return t('common:invalidTime');
 const date=value instanceof Date?value:new Date(value);
 if(Number.isNaN(date.getTime()))return t('common:invalidTime');
 if(!timeZone)return `${pad(date.getFullYear(),4)}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(),3)}`;
 let formatter=zonedFormats.get(timeZone);
 if(!formatter){
  formatter=new Intl.DateTimeFormat('en-GB-u-ca-gregory-nu-latn',{timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3});
  zonedFormats.set(timeZone,formatter);
 }
 const parts=Object.fromEntries(formatter.formatToParts(date).map(part=>[part.type,part.value]));
 return `${parts.year.padStart(4,'0')}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}`;
}
