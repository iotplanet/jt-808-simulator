import {parseAbsolute,type ZonedDateTime} from '@internationalized/date';

/** Reorder the actual segments, including DOM and keyboard order, rather than CSS. */
export function fixedPickerSegments<T extends {type:string;text:string}>(segments:readonly T[]):T[]{
 const field=(type:string)=>segments.find(segment=>segment.type===type);
 const literal=segments.find(segment=>segment.type==='literal');
 if(!literal)return [...segments];
 const parts:T[]=[];
 for(const [index,type] of ['year','month','day','hour','minute','second'].entries()){
  const segment=field(type);if(!segment)continue;
  if(parts.length)parts.push({...literal,text:index<3?'-':index===3?' ':':'});
  parts.push(segment);
 }
 return parts;
}

/** The API stores instants; the picker displays the viewer's local clock. */
export function pickerDateTime(iso:string,timeZone:string):ZonedDateTime|null{
 return iso?parseAbsolute(iso,timeZone):null;
}
export function filterInstant(value:ZonedDateTime|null):string{
 return value?new Date(value.toAbsoluteString()).toISOString():'';
}

/** Preserve HeroUI's segmented editing and local clock, with fixed punctuation. */
export function pickerSegmentText(segment:{type:string;text:string;isPlaceholder:boolean}):string{
 if(segment.type==='literal')return segment.text.replaceAll('/','-');
 const placeholders:Record<string,string>={year:'yyyy',month:'MM',day:'dd',hour:'HH',minute:'mm',second:'ss'};
 if(segment.isPlaceholder)return placeholders[segment.type]??segment.text;
 return /^\d+$/.test(segment.text)?segment.text.padStart(segment.type==='year'?4:2,'0'):segment.text;
}
