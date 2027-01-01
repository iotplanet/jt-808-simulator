import {useMemo,useState} from 'react';
import {Binary,Check,Copy,ScanText,Signpost,TriangleAlert} from 'lucide-react';
import {useWorkbenchTranslation} from './localization-react';
import {copyText} from './copy-text';
import {selectedBytes,maxInterpretBytes} from './data-inspector-model';
import {offsetHex,type GridModel} from './hex-grid-model';
import {displayValue,type FieldNode} from './field-tree-model';
import type {ByteRange} from './contracts';
import './data-inspector.css';

function Reading({label,value}:{label:string;value?:string}){
 const {t}=useWorkbenchTranslation();
 const [result,setResult]=useState<{value:string;ok:boolean}>();
 const feedback=result?.value===value?result:undefined;
 async function copy(text:string){
  try{await copyText(text);setResult({value:text,ok:true});}
  catch{setResult({value:text,ok:false});}
 }
 if(value===undefined)return <span className="data-invalid">{t('codec:data.invalid')}</span>;
 return <button type="button" className="data-reading" aria-label={t('codec:data.copy',{name:label})}
  title={feedback?t(feedback.ok?'common:copied':'editors:copyFailed'):value}
  onBlur={()=>setResult(undefined)} onMouseLeave={()=>setResult(undefined)} onClick={()=>void copy(value)}>
  <code dir="ltr">{value}</code>
  {feedback?<span role="status">{feedback.ok?<Check size={12} aria-label={t('common:copied')}/>:<TriangleAlert size={12} aria-label={t('editors:copyFailed')}/>}</span>:<Copy size={11}/>}
 </button>;
}

export function DataInspector({model,ranges,field}:{model:GridModel;ranges:ByteRange[];field?:FieldNode}){
 const {t}=useWorkbenchTranslation();
 const selection=useMemo(()=>selectedBytes(model.hex,ranges),[model.hex,ranges]);
 const data=selection?.data;
 const size=selection?.length??0;
 const bits=size*8;
 const be=t('codec:data.big'),le=t('codec:data.little');
 const context=field?.field&&field.field.rawHex.length<=maxInterpretBytes*2?displayValue(field):'';
 const escaped=selection&&data&&Array.from({length:size},(_,i)=>model.escapeAt(selection.start+i)).some(Boolean);
 const conversions:[string,string|undefined][]=
  size===2?[[t('codec:tree.speed'),data?.speed],[t('codec:tree.altitude'),data?.altitude],[t('codec:tree.direction'),data?.direction]]:
  size===4?[[t('codec:data.coordinate'),data?.coordinate],[t('codec:data.mileage'),data?.mileage]]:
  size===6?[[t('codec:data.time'),data?.time]]:[];
 return <section className="data-inspector" aria-label={t('codec:data.title')} tabIndex={0}>
  {!selection?<div className="data-hint"><Binary size={18}/>{t('codec:data.empty')}</div>:
   !data?<div className="data-hint">{size} B · {t(selection.split?'codec:data.split':'codec:data.limit',{max:maxInterpretBytes})}</div>:<>
    <div className="data-raw">
     <span>0x{offsetHex(selection.start)} · {size} B</span>
     <Reading label="HEX" value={data.hex}/>
     {data.binary&&<Reading label="BIN" value={data.binary}/>}
    </div>
    {field?.field&&<div className="data-context">
     <span>{t('codec:data.field')}</span><code title={field.path}>{field.path}</code>
     {context&&<strong>{context}</strong>}
    </div>}
    {escaped&&<div className="data-note">{t('codec:data.escape')}</div>}
    {data.be&&data.le&&<div className="data-numbers" data-single={size===1}>
     <div className="data-heading"><Binary size={14}/>{t('codec:data.type')}</div>
     <strong>{size===1?t('codec:data.value'):be+' · BE'}</strong>
     {size>1&&<strong>{le} · LE</strong>}
     {(['unsigned','signed','float','octal'] as const).map((name,i)=>{
      const label=name==='octal'?'OCT':['UInt','Int','Float'][i]+bits;
      if(data.be?.[name]===undefined)return null;
      return <div className="data-number" data-format={name} key={name}>
       <code>{label}</code>
       <Reading label={size===1?label:label+' '+be} value={data.be[name]}/>
       {size>1&&<Reading label={label+' '+le} value={data.le?.[name]}/>}
      </div>;
     })}
    </div>}
    {conversions.length>0&&<>
     <div className="data-heading"><Signpost size={13}/>{t('codec:data.units')}</div>
     <div className="data-pairs data-units">
      {conversions.map(([label,value])=><div key={label}><span>{label}</span><Reading label={label} value={value}/></div>)}
     </div>
    </>}
    <div className="data-heading"><ScanText size={13}/>{t('codec:data.text')}</div>
    <div className="data-pairs">
     {(['ascii','utf8','gbk','bcd'] as const).map((key,i)=>{
      const name=['ASCII','UTF-8','GBK','BCD'][i];
      return <div key={key}><span>{name}</span><Reading label={name} value={data[key]}/></div>;
     })}
    </div>
   </>}
 </section>;
}
