import {useEffect,useMemo,useState,type KeyboardEvent} from 'react';
import {Modal} from '@heroui/react/modal';
import {ArrowRight,Binary,CopyPlus,RotateCcw} from 'lucide-react';
import {Button,Checkbox} from './ui';
import {InlineAlert} from './inline-alert';
import {useWorkbenchTranslation} from './localization-react';
import {ViewStateScope} from './view-state';
import {CodeDiff} from './code-diff';
import {HexGrid,type Cursor} from './hex-grid';
import {bitGroups,type BitWord} from './bit-inspector-model';
import {bitName,meaning} from './bit-inspector';
import {toggleBit,restoreGroup,hexLines,previewGrid} from './bit-composer-model';
import type {Lab} from './use-protocol-lab';
import type {CodecInspection} from './contracts';
import type {LabSource,BitPreview} from './project-contracts';
import './bit-composer.css';

interface Props {
 word:BitWord;source:LabSource;inspection:CodecInspection;lab:Lab;close:()=>void;
}
const byte=(value:number)=>value.toString(16).toUpperCase().padStart(2,'0');

function usePreview(lab:Lab,source:LabSource,word:BitWord,rawHex:string,recalculate:boolean){
 const {adapter,failure}=lab;
 const input=useMemo(()=>({source,path:word.field.path,rawHex,recalculate}),[source,word,rawHex,recalculate]);
 const [response,setResponse]=useState<{input:typeof input;value?:BitPreview;error?:string}>();
 const dirty=rawHex!==word.field.rawHex;
 useEffect(()=>{
  if(!dirty)return;
  let current=true;
  const timer=setTimeout(()=>{
   void adapter.call('labPreviewBits',input).then(value=>{
    if(current)setResponse({input,value});
   },error=>{
    if(current)setResponse({input,error:failure(error)});
   });
  },100);
  return()=>{current=false;clearTimeout(timer);};
 },[adapter,input,dirty]);
 // Never offer the previous request's bytes while the current one is pending.
 const result=response?.input===input?response:undefined;
 return {dirty,pending:dirty&&!result,preview:result?.value,previous:dirty?response?.value:undefined,error:result?.error};
}

function FramePreview({before,after}:{before:string;after:string}){
 const {t}=useWorkbenchTranslation();
 const [diff,setDiff]=useState(false);
 const [cursor,setCursor]=useState<Cursor>();
 const {model,ranges}=useMemo(()=>previewGrid(before,after),[before,after]);
 useEffect(()=>setCursor(undefined),[model]);
 function nextChange(){
  const next=ranges.find(range=>range.start>(cursor?.head??-1))??ranges[0];
  if(next)setCursor({anchor:next.start,head:next.start,exact:false});
 }
 return <section className="bit-wire">
  <div className="bit-preview-heading">
   <strong>{t('codec:compose.wire')}</strong>
   <code>{before.length/2} B <ArrowRight size={12}/> {after.length/2} B</code>
   <Button variant={diff?'ghost':'secondary'} aria-pressed={!diff} onPress={()=>setDiff(false)}>{t('codec:grid.grid')}</Button>
   <Button variant={diff?'secondary':'ghost'} aria-pressed={diff} onPress={()=>setDiff(true)}>{t('codec:compose.compare')}</Button>
  </div>
  {diff?<CodeDiff language="hex" label={t('codec:compose.compare')} stateId="bit-wire" rows={7}
   before={hexLines(before)} after={hexLines(after)} beforeLabel={t('codec:compose.before')} afterLabel={t('codec:compose.after')}/>:
   <div className="codec-workspace hex-source">
    <HexGrid source model={model} branchRanges={ranges} onSelect={()=>{}} cursor={cursor} setCursor={setCursor}
     controls={<Button variant="ghost" tone="accent" isDisabled={!ranges.length} onPress={nextChange}>{t('codec:compose.changes',{n:ranges.length})}</Button>}/>
   </div>}
 </section>;
}

export function BitComposer({lab,word,source,inspection,close}:Props){
 const {t}=useWorkbenchTranslation();
 const original=word.field.rawHex;
 const [raw,setRaw]=useState(original);
 const [recalculate,setRecalculate]=useState(true);
 const [frame,setFrame]=useState<number>();
 const [active,setActive]=useState(0);
 const [hover,setHover]=useState<number>();
 const {dirty,pending,preview,previous,error}=usePreview(lab,source,word,raw,recalculate);
 const groups=bitGroups(word.kind,raw,word.version);
 const changes=groups.filter((g,i)=>g.value!==word.groups[i].value);
 const focus=hover??active;
 const current=groups.find(g=>g.low<=focus&&g.high>=focus)!;
 const frames=(pending?previous:preview)?.changes??[];
 const selected=frames.find(f=>f.frame===frame)??frames[0];
 const index=selected?.frame??word.field.wireRanges[0].frame;
 const before=inspection.frames[index];
 const checksum=inspection.unescapedFrames[index].slice(-2);
 const mismatch=!pending&&frames.some(f=>f.checksum!==f.expected);
 const header=word.kind==='properties';
 function navigate(e:KeyboardEvent<HTMLButtonElement>,bit:number){
  const end=raw.length*4-1;
  const next=({ArrowLeft:bit+1,ArrowRight:bit-1,Home:end,End:0} as Record<string,number>)[e.key];
  if(next===undefined)return;
  e.preventDefault();e.stopPropagation();
  e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-toggle-bit="'+next+'"]')?.focus();
 }
 function create(){
  if(!preview||!dirty)return;
  if(lab.create({format:'hex',text:preview.hex,version:source.version},undefined,undefined,true))close();
 }
 return <Modal.Backdrop isOpen isDismissable={!dirty} onOpenChange={open=>{if(!open)close();}} className="project-modal-backdrop">
  <Modal.Container size="lg" className="bit-compose-container">
   <Modal.Dialog aria-label={t('codec:compose.edit')} className="bit-compose">
    <Modal.Header className="bit-compose-title">
     <Modal.Heading><Binary size={19}/>{t('codec:compose.edit')} · {t('codec:tree.'+word.kind)}</Modal.Heading>
     <code>{word.field.path} · {source.version}</code>
    </Modal.Header>
    <div className="bit-compose-body">
     <div className="bit-inspector" data-kind={word.kind}>
      <div className="bit-word-change">
       <code>0x{original}</code><ArrowRight size={16}/><code data-changed={dirty}>0x{raw}</code>
       <Button variant="ghost" isDisabled={!dirty} onPress={()=>setRaw(original)}><RotateCcw size={13}/>{t('codec:compose.reset')}</Button>
      </div>
      <div className="bit-strip" role="group" aria-label={t('codec:compose.toggle')}>
       {groups.flatMap((group,j)=>[...group.binary].map((digit,i)=>{
        const bit=group.high-i;
        const changed=digit!==word.groups[j].binary[i];
        return <button type="button" key={bit} data-toggle-bit={bit} data-tone={group.tone} data-active={bit===focus}
         data-changed={changed} aria-label={'Bit '+bit+' · '+bitName(group)} aria-pressed={digit==='1'} tabIndex={bit===active?0:-1}
         onFocus={()=>{setActive(bit);setHover(undefined);}} onMouseEnter={()=>setHover(bit)} onMouseLeave={()=>setHover(undefined)}
         onKeyDown={e=>navigate(e,bit)} onClick={()=>{setActive(bit);setRaw(previous=>toggleBit(previous,bit));}}>
         <span data-on={digit==='1'}><small>{bit}</small><b>{digit}</b></span>
        </button>;
       }))}
      </div>
      <div className="bit-detail" data-tone={current.tone}>
       <span><code>Bit {focus}</code><strong>{bitName(current)}</strong>{meaning(word,current)}</span>
       <code>{t('codec:bits.mask')} {current.mask}</code>
      </div>
      {!header&&<div className="bit-labels" aria-label={t('codec:compose.toggle')}>
       {groups.slice().reverse().filter(g=>g.max===1&&g.tone!=='muted').map(group=>
        <button type="button" key={group.low} data-tone={group.tone} aria-pressed={!!group.value} data-active={!!group.value}
         onMouseEnter={()=>setHover(group.low)} onMouseLeave={()=>setHover(undefined)} onFocus={()=>setActive(group.low)}
         onClick={()=>{setActive(group.low);setRaw(previous=>toggleBit(previous,group.low));}}>
         <code>{group.low}</code>{bitName(group)}
        </button>)}
      </div>}
      <div className="bit-deltas">
       {!dirty&&t('codec:compose.hint')}
       {changes.map(group=>{
        const old=word.groups.find(g=>g.low===group.low)!;
        const label=group.tone==='muted'?bitName(group)+' · '+group.low:bitName(group);
        return <button type="button" key={group.low} title={t('codec:compose.restore')}
         onClick={()=>setRaw(previous=>restoreGroup(previous,old))}>
         {label} <del>{meaning(word,old)}</del><ArrowRight size={11}/><ins>{meaning(word,group)}</ins>
        </button>;
       })}
      </div>
     </div>
     {header&&dirty&&<InlineAlert status="warning" title={t('codec:compose.headerWarning')}/>}
     <div className="bit-checksum">
      <Checkbox label={t('codec:compose.recalculate')} checked={recalculate} onChange={setRecalculate}>{t('codec:compose.recalculate')}</Checkbox>
      <div className="bit-frames">
       {frames.length>1&&frames.map(item=><Button key={item.frame} variant={index===item.frame?'secondary':'ghost'}
        aria-pressed={index===item.frame} onPress={()=>setFrame(item.frame)}>#{item.frame+1}</Button>)}
       {frames.length<=1&&inspection.frames.length>1&&<code>#{index+1}</code>}
       <code aria-live="polite">XOR {checksum} → {pending||error?'…':selected?byte(selected.checksum):checksum}</code>
       {!pending&&selected&&selected.expected!==selected.checksum&&<strong>{t('codec:compose.expected',{value:byte(selected.expected)})}</strong>}
      </div>
     </div>
     {mismatch&&<InlineAlert status="warning" title={t('codec:compose.mismatch')}/>}
     {error&&<InlineAlert status="danger" title={error}/>}
     <ViewStateScope name="bit-preview">
      <div aria-busy={pending} className="bit-preview-wrap">
       {pending&&<span role="status">{t('codec:compose.loading')}</span>}
       <div inert={pending}><FramePreview before={before} after={selected?.wire??before}/></div>
      </div>
     </ViewStateScope>
    </div>
    <Modal.Footer>
     <Button variant="ghost" onPress={close}>{t('common:cancel')}</Button>
     <Button variant="primary" onPress={create} isDisabled={!preview||!dirty}><CopyPlus size={15}/>{t('codec:compose.create')}</Button>
    </Modal.Footer>
   </Modal.Dialog>
  </Modal.Container>
 </Modal.Backdrop>;
}
