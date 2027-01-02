import {useMemo} from 'react';
import type {CodecInspection} from './contracts';
import {useWorkbenchTranslation} from './localization-react';

export function PacketStrip({inspection,lines,frameLines,frame,pick,issues}:{
 issues?:{frame:number}[];
 inspection:CodecInspection;lines?:number[];frameLines:(number|undefined)[];frame:number;pick:(index:number)=>void;
}){
 const {t}=useWorkbenchTranslation();
 const parts=useMemo(()=>{
  const fields=new Map(inspection.fields.map(f=>[f.path,f.rawHex]));
  return inspection.frames.map((_,i)=>({
   line:frameLines[i],bytes:(fields.get('frames['+i+'].body')?.length??0)/2,
   serial:parseInt(fields.get('frames['+i+'].header.serialNumber')??'',16),
  }));
 },[inspection,frameLines]);
 const failed=new Set(issues?.map(issue=>issue.frame));
 const current=parts[frame]??parts[0];
 const duplicates=(lines?.length??0)-parts.length;
 const reordered=parts.some((p,i)=>i>0&&(p.line??0)<(parts[i-1].line??0));
 return <div className="lab-parts">
  <div>
   <b>{t(parts[0].serial===parts[1].serial?'lab:fixed':'lab:incremental')}</b>
   <span>#{frame+1}/{parts.length} · {current.bytes} B · {t('lab:serial',{serial:current.serial})}</span>
   {current.line&&<span>{t('lab:line',{line:current.line})}</span>}
   {duplicates>0&&<span>{t('lab:duplicates',{n:duplicates})}</span>}
   {reordered&&<span>{t('lab:reordered')}</span>}
  </div>
  <div className="lab-part-bar">{parts.map(({line,bytes,serial},i)=>{
   const title=['#'+(i+1),line&&t('lab:line',{line}),bytes+' B',t('lab:serial',{serial}),failed.has(i)&&t('diagnostics:categories.invalidChecksum')].filter(Boolean).join(' · ');
   return <button type="button" data-error={failed.has(i)} title={title} aria-label={title} aria-pressed={frame===i} key={i}
    style={{flexGrow:Math.max(bytes,1)}} onClick={()=>pick(i)}/>;
  })}</div>
 </div>;
}
