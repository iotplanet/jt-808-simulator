import {memo,useEffect,useRef} from 'react';
import {Compartment,EditorState} from '@codemirror/state';
import {drawSelection,EditorView,keymap,lineNumbers} from '@codemirror/view';
import {highlightSelectionMatches,searchKeymap} from '@codemirror/search';
import {json} from '@codemirror/lang-json';
import {MergeView} from '@codemirror/merge';
import {codeEditorTheme,codeHighlight} from './code-editor-theme';
import {useResolvedTheme} from './theme';
import type {CodeDiffControls,CodeDiffSummary} from './code-diff';

interface Props {
 before:string;after:string;beforeLabel:string;afterLabel:string;wrap:boolean;
 onReady:(controls:CodeDiffControls|null)=>void;onSummary:(summary:CodeDiffSummary)=>void;
}
interface PaneConfig {theme:Compartment;wrap:Compartment}
export default memo(function CodeDiffEngine({before,after,beforeLabel,afterLabel,wrap,onReady,onSummary}:Props){
 const parent=useRef<HTMLDivElement>(null);
 const current=useRef<{view:MergeView;a:PaneConfig;b:PaneConfig}|null>(null);
 const theme=useResolvedTheme();
 const options=useRef({theme,wrap});options.current={theme,wrap};
 useEffect(()=>{
  if(!parent.current)return;
  const a={theme:new Compartment(),wrap:new Compartment()},b={theme:new Compartment(),wrap:new Compartment()};
  const extensions=(label:string,config:PaneConfig)=>[
   config.theme.of(codeEditorTheme(options.current.theme==='dark')),codeHighlight,json(),lineNumbers(),drawSelection(),
   highlightSelectionMatches(),keymap.of(searchKeymap),EditorState.tabSize.of(2),
   config.wrap.of(options.current.wrap?EditorView.lineWrapping:[]),
   EditorState.readOnly.of(true),EditorView.editable.of(false),
   EditorView.contentAttributes.of({'aria-label':label,'aria-readonly':'true',role:'textbox',tabindex:'0',spellcheck:'false'}),
  ];
  const view=new MergeView({
   a:{doc:before,extensions:extensions(beforeLabel,a)},
   b:{doc:after,extensions:extensions(afterLabel,b)},
   parent:parent.current,highlightChanges:true,gutter:true,
   // Bound expensive comparisons; the fallback still preserves every source line.
   diffConfig:{scanLimit:1000,timeout:150},
  });
  current.current={view,a,b};
  let active:number|null=null;
  const publish=()=>onSummary({total:view.chunks.length,active,precise:view.chunks.every(chunk=>chunk.precise)});
  // MergeView supplies aligned spacers and a single vertical scroll container.
  // Keep horizontal scrolling aligned too when wrapping is disabled.
  const programmedScroll=new WeakMap<HTMLElement,number>();
  const sync=(from:EditorView,to:EditorView)=>{
   if(programmedScroll.get(from.scrollDOM)===from.scrollDOM.scrollLeft){programmedScroll.delete(from.scrollDOM);return;}
   if(to.scrollDOM.scrollLeft!==from.scrollDOM.scrollLeft){
    to.scrollDOM.scrollLeft=from.scrollDOM.scrollLeft;
    // Browsers clamp narrower documents. Ignore the resulting scroll event so
    // it cannot pull the longer document back and prevent scrolling to its end.
    programmedScroll.set(to.scrollDOM,to.scrollDOM.scrollLeft);
   }
  };
  const scrollA=()=>sync(view.a,view.b),scrollB=()=>sync(view.b,view.a);
  view.a.scrollDOM.addEventListener('scroll',scrollA);
  view.b.scrollDOM.addEventListener('scroll',scrollB);
  onReady({navigate(direction){
   if(!view.chunks.length)return;
   active=active===null?(direction===1?0:view.chunks.length-1):(active+direction+view.chunks.length)%view.chunks.length;
   const chunk=view.chunks[active],posA=Math.min(chunk.fromA,view.a.state.doc.length),posB=Math.min(chunk.fromB,view.b.state.doc.length);
   view.a.dispatch({selection:{anchor:posA}});
   view.b.dispatch({selection:{anchor:posB},effects:EditorView.scrollIntoView(posB,{y:'center'})});
   publish();
  }});
  publish();
  return()=>{
   onReady(null);current.current=null;
   view.a.scrollDOM.removeEventListener('scroll',scrollA);view.b.scrollDOM.removeEventListener('scroll',scrollB);
   view.destroy();view.dom.remove();
  };
 },[before,after,beforeLabel,afterLabel,onReady,onSummary]);
 useEffect(()=>{
  const value=current.current;if(!value)return;
  for(const [view,config] of [[value.view.a,value.a],[value.view.b,value.b]] as const){
   view.dispatch({effects:[config.theme.reconfigure(codeEditorTheme(theme==='dark')),config.wrap.reconfigure(wrap?EditorView.lineWrapping:[])]});
  }
 },[theme,wrap]);
 return <div ref={parent} className="code-diff-engine"/>;
});
