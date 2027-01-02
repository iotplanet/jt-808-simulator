import {useMemo,type ReactNode} from 'react';
import {Activity,CheckCircle2,CircleAlert,CopyPlus,GitCompareArrows,Grid2X2} from 'lucide-react';
import {Chip} from '@heroui/react/chip';
import {Button} from './ui';
import {useWorkbenchTranslation} from './localization-react';
import {ViewStateScope,useViewState} from './view-state';
import {HexGrid,type Cursor} from './hex-grid';
import {offsetHex,rawGrid,inside} from './hex-grid-model';
import {hexLines} from './bit-composer-model';
import {CodeDiff} from './code-diff';
import type {FrameDiagnosis,FrameCheck} from './project-contracts';
import './frame-diagnostics.css';

const byte=(n:number)=>n.toString(16).toUpperCase().padStart(2,'0');
export function FrameDiagnostics({report,create,actions}:{report:FrameDiagnosis;actions?:ReactNode;create:(hex:string)=>void}){
 const {t}=useWorkbenchTranslation();
 const {wire,checks,repair,repairedChecksum}=report;
 const failures=checks.filter(check=>!check.ok);
 const [selected,setActive]=useViewState<FrameCheck>('check');
 const active=selected&&checks.includes(selected)?selected:failures[0]??checks[0];
 const [cursor,setCursor]=useViewState<Cursor>('diagnosis-cursor');
 const [preview,setPreview]=useViewState('diagnosis-preview',false);
 const model=useMemo(()=>{
  const header=checks.find(c=>c.kind.type==='header'&&c.ok)?.ranges;
  const checksum=checks.find(c=>c.kind.type==='checksum')?.ranges;
  const escaped=checks.find(c=>c.kind.type==='escape')?.ranges;
  return {...rawGrid(wire),region:(i:number)=>{
   if((i===0||i===wire.length/2-1)&&wire.slice(i*2,i*2+2)==='7E')return 'boundary';
   if(checksum&&inside(checksum,i))return 'checksum';
   if(escaped&&inside(escaped,i))return 'escape';
   if(header)return inside(header,i)?'header':'body';
   return 'raw';
  }} as const;
 },[wire,checks]);
 function describe({kind,ok}:FrameCheck){
  const key='codec:diagnose.';
  switch(kind.type){
   case 'boundary':return ok?'7E … 7E':t(key+'incomplete');
   case 'escape':return ok?t(key+'pairs',{n:kind.count}):t(key+'invalidEscape');
   case 'header':return ok?'JT/T 808 · '+kind.version:
    t(key+({'header.version':'version','header.phoneNumber':'phone','header.protocolVersion':'protocol','header.packet':'packet'}[kind.error??'']??'short'));
   case 'length':return t(key+'sizes',{declared:kind.declared,actual:kind.actual});
   case 'checksum':return ok?'XOR · '+byte(kind.received):t(key+'xor',{received:byte(kind.received),expected:byte(kind.expected)});
  }
 }
 function locate(check:FrameCheck){
  setPreview(false);setActive(check);
  const next=check.ranges.find(r=>r.start>(active===check?cursor?.head??-1:-1))??check.ranges[0];
  setCursor(next?{head:next.start,anchor:next.start,exact:false}:undefined);
 }
 return <ViewStateScope name="diagnosis">
  <div className="lab-diagnosis">
   <header><Activity size={16}/><strong>{t('codec:diagnose.title')}</strong>
    <Chip size="sm" variant="soft" color={failures.length?'danger':'warning'}>{t('codec:diagnose.count',{n:failures.length})}</Chip>
    {repair&&<Button variant="secondary" tone="accent" aria-pressed={preview} onPress={()=>setPreview(!preview)}>
     {preview?<Grid2X2 size={14}/>:<GitCompareArrows size={14}/>}{t(preview?'codec:diagnose.back':'codec:diagnose.preview')}
    </Button>}
    {actions}
   </header>
   {preview&&repair?<CodeDiff language="hex" label={t('codec:diagnose.preview')} rows={11} stateId="diagnosis"
    before={hexLines(wire,8)} after={hexLines(repair,8)} beforeLabel={t('codec:compose.before')} afterLabel={t('codec:compose.after')}/>:
    <HexGrid model={model} branchRanges={active.ranges} cursor={cursor} setCursor={setCursor} onSelect={()=>{}}
     controls={<code className="diagnosis-focus">{t('codec:diagnose.'+active.kind.type)}</code>}/>}
   <div className="diagnosis-checks">
    {checks.map(check=>{
     const Icon=check.ok?CheckCircle2:CircleAlert;
     return <button type="button" className="diagnosis-check" key={check.kind.type} data-check={check.kind.type}
      data-valid={check.ok} aria-pressed={active===check&&!preview&&!cursor?.exact} disabled={!check.ranges.length}
      onClick={()=>locate(check)}>
      <Icon size={15} aria-label={t(check.ok?'codec:diagnose.pass':'codec:diagnose.fail')}/>
      <strong>{t('codec:diagnose.'+check.kind.type)}</strong>
      <span>{describe(check)}</span>
      <code>{check.ranges.length?'0x'+offsetHex(check.ranges[0].start):'—'}</code>
     </button>;
    })}
   </div>
   <footer>
    <span>{repair&&repairedChecksum!==null?t('codec:diagnose.plan',{value:byte(repairedChecksum)}):t('codec:diagnose.unavailable')}</span>
    {preview&&repair&&<Button variant="primary" onPress={()=>create(repair)}><CopyPlus size={14}/>{t('codec:diagnose.create')}</Button>}
   </footer>
  </div>
 </ViewStateScope>;
}
