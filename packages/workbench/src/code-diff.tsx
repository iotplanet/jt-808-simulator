import {lazy,memo,Suspense,useCallback,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,GitCompareArrows,LockKeyhole,Minus,Plus,WrapText} from 'lucide-react';
import {Button} from './ui';
import './code-editor.css';
import './code-diff.css';

const DiffEngine=lazy(()=>import('./code-diff-engine'));
export interface CodeDiffSummary {total:number;active:number|null;precise:boolean}
export interface CodeDiffControls {navigate:(direction:-1|1)=>void}
export interface CodeDiffProps {
 before:string;after:string;beforeLabel:string;afterLabel:string;
 label?:string;rows?:number;
}

/** Compare source verbatim: parsing JSON here would round large protocol numbers. */
export const CodeDiff=memo(function CodeDiff({before,after,beforeLabel,afterLabel,label='配置差异',rows=14}:CodeDiffProps){
 const controls=useRef<CodeDiffControls|null>(null);
 const [wrap,setWrap]=useState(false);
 const [summary,setSummary]=useState<CodeDiffSummary>();
 const ready=useCallback((value:CodeDiffControls|null)=>{controls.current=value;},[]);
 const changed=useCallback((value:CodeDiffSummary)=>setSummary(value),[]);
 const pending=!summary;
 return <section className="code-diff" aria-label={label} data-wrap={wrap}>
  <header className="code-editor-heading code-diff-heading">
   <span className="code-editor-title"><GitCompareArrows size={14}/><span>{label}</span></span>
   <div className="code-editor-actions">
    <span className="code-diff-count" role="status">{pending?'正在计算差异…':summary.total===0?'内容一致':`${summary.active===null?'':`${summary.active+1} / `}${summary.total} 处差异`}</span>
    <Button variant="ghost" size="sm" isIconOnly aria-label={`${label}：上一处差异`} title="上一处差异" isDisabled={pending||summary.total===0} onPress={()=>controls.current?.navigate(-1)}><ArrowUp size={13}/></Button>
    <Button variant="ghost" size="sm" isIconOnly aria-label={`${label}：下一处差异`} title="下一处差异" isDisabled={pending||summary.total===0} onPress={()=>controls.current?.navigate(1)}><ArrowDown size={13}/></Button>
    <Button variant="ghost" size="sm" isIconOnly aria-label={`${label}：自动换行`} aria-pressed={wrap} title="自动换行" onPress={()=>setWrap(previous=>!previous)}><WrapText size={13}/></Button>
   </div>
  </header>
  <div className="code-diff-pane-headings"><span title={beforeLabel}><Minus size={13}/>{beforeLabel}</span><span title={afterLabel}><Plus size={13}/>{afterLabel}</span></div>
  <div className="code-diff-body" style={{height:`${Math.max(6,Math.min(rows,28))*21+16}px`}}>
   <Suspense fallback={<div className="code-diff-loading" aria-busy="true">正在载入差异视图…</div>}>
    <DiffEngine {...{before,after,beforeLabel,afterLabel,wrap}} onReady={ready} onSummary={changed}/>
   </Suspense>
  </div>
  <footer className="code-editor-status code-diff-status"><span className="code-diff-removed"><Minus size={11}/>删除 / 更新前</span><span className="code-diff-added"><Plus size={11}/>新增 / 更新后</span><span className="code-diff-readonly"><LockKeyhole size={10}/>只读 · 同步滚动</span></footer>
  {summary&&!summary.precise&&<p className="code-editor-message">内容差异较大，部分修改按整段标记；左右原文均完整保留。</p>}
 </section>;
});
