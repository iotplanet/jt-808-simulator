import {lazy,memo,Suspense,useCallback,useId,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,GitCompareArrows,LockKeyhole,Minus,Plus,WrapText} from 'lucide-react';
import {useViewState} from './view-state';
import {Button} from './ui';
import {formatNumber} from './localization.ts';
import {useWorkbenchTranslation} from './localization-react';
import './code-editor.css';
import './code-diff.css';

const DiffEngine=lazy(()=>import('./code-diff-engine'));
export interface CodeDiffSummary {total:number;active:number|null;precise:boolean}
export interface CodeDiffControls {navigate:(direction:-1|1)=>void}
export interface CodeDiffProps {
 before:string;after:string;beforeLabel:string;afterLabel:string;
 language?:'json'|'hex';label?:string;rows?:number;stateId?:string;
}

/** Compare source verbatim: parsing JSON here would round large protocol numbers. */
export const CodeDiff=memo(function CodeDiff({before,after,beforeLabel,afterLabel,label:providedLabel,language='json',rows=14,stateId}:CodeDiffProps){
 const {t}=useWorkbenchTranslation();
 const generated=useId(),identity=stateId??generated;
 const label=providedLabel??t('editors:diff.title');
 const controls=useRef<CodeDiffControls|null>(null);
 const [wrap,setWrap]=useViewState(`diff-wrap:${identity}`,false);
 const [summary,setSummary]=useState<CodeDiffSummary>();
 const ready=useCallback((value:CodeDiffControls|null)=>{controls.current=value;},[]);
 const changed=useCallback((value:CodeDiffSummary)=>setSummary(value),[]);
 const pending=!summary;
 return <section className="code-diff" aria-label={label} data-wrap={wrap}>
  <header className="code-editor-heading code-diff-heading">
   <span className="code-editor-title"><GitCompareArrows size={14}/><span>{label}</span></span>
   <div className="code-editor-actions">
    <span className="code-diff-count" role="status">{pending?t('editors:diff.calculating'):summary.total===0?t('editors:diff.equal'):t('editors:diff.count',{count:summary.total,position:summary.active===null?'':`${formatNumber(summary.active+1)} / `})}</span>
    <Button variant="ghost" size="sm" isIconOnly aria-label={t('editors:diff.namedPrevious',{label})} title={t('editors:diff.previous')} isDisabled={pending||summary.total===0} onPress={()=>controls.current?.navigate(-1)}><ArrowUp size={13}/></Button>
    <Button variant="ghost" size="sm" isIconOnly aria-label={t('editors:diff.namedNext',{label})} title={t('editors:diff.next')} isDisabled={pending||summary.total===0} onPress={()=>controls.current?.navigate(1)}><ArrowDown size={13}/></Button>
    <Button variant="ghost" size="sm" isIconOnly aria-label={t('editors:namedWrap',{label})} aria-pressed={wrap} title={t('editors:wrap')} onPress={()=>setWrap(previous=>!previous)}><WrapText size={13}/></Button>
   </div>
  </header>
  <div className="code-diff-pane-headings"><span title={beforeLabel}><Minus size={13}/>{beforeLabel}</span><span title={afterLabel}><Plus size={13}/>{afterLabel}</span></div>
  <div className="code-diff-body" style={{height:`${Math.max(6,Math.min(rows,28))*21+16}px`}}>
   <Suspense fallback={<div className="code-diff-loading" aria-busy="true">{t('editors:diff.loading')}</div>}>
    <DiffEngine language={language} stateId={identity} {...{before,after,beforeLabel,afterLabel,wrap}} onReady={ready} onSummary={changed}/>
   </Suspense>
  </div>
  <footer className="code-editor-status code-diff-status"><span className="code-diff-removed"><Minus size={11}/>{t('editors:diff.before')}</span><span className="code-diff-added"><Plus size={11}/>{t('editors:diff.after')}</span><span className="code-diff-readonly"><LockKeyhole size={10}/>{t('editors:diff.readonly')}</span></footer>
  {summary&&!summary.precise&&<p className="code-editor-message">{t('editors:diff.approximate')}</p>}
 </section>;
});
