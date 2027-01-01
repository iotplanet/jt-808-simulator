import {useViewContext} from './view-state';
import {memo,useEffect,useRef} from 'react';
import {Compartment,EditorState} from '@codemirror/state';
import {drawSelection,EditorView,keymap,lineNumbers} from '@codemirror/view';
import {highlightSelectionMatches,search,searchKeymap} from '@codemirror/search';
import {hexLanguage} from './hex-language';
import {json} from '@codemirror/lang-json';
import {MergeView} from '@codemirror/merge';
import {codeEditorTheme,codeHighlight} from './code-editor-theme';
import {useResolvedTheme} from './theme';
import type {CodeDiffControls,CodeDiffSummary} from './code-diff';
import {useWorkbenchTranslation} from './localization-react';
import {editorPhrases,refreshSearchPanelLanguage} from './code-editor-phrases';

interface Props {
 language:'json'|'hex';stateId:string;before:string;after:string;beforeLabel:string;afterLabel:string;wrap:boolean;
 onReady:(controls:CodeDiffControls|null)=>void;onSummary:(summary:CodeDiffSummary)=>void;
}
interface PaneConfig {theme:Compartment;wrap:Compartment;phrases:Compartment;attributes:Compartment}
export default memo(function CodeDiffEngine({language:mode,stateId,before,after,beforeLabel,afterLabel,wrap,onReady,onSummary}:Props){
 const context=useViewContext();
 const parent=useRef<HTMLDivElement>(null);
 const current=useRef<{view:MergeView;a:PaneConfig;b:PaneConfig}|null>(null);
 const theme=useResolvedTheme();
 const {language}=useWorkbenchTranslation();
 const options=useRef({theme,wrap,language,beforeLabel,afterLabel});options.current={theme,wrap,language,beforeLabel,afterLabel};
 useEffect(()=>{
  if(!parent.current)return;
  const pane=()=>({theme:new Compartment(),wrap:new Compartment(),phrases:new Compartment(),attributes:new Compartment()});
  const a=pane(),b=pane();
  const extensions=(label:string,config:PaneConfig)=>[
   config.theme.of(codeEditorTheme(options.current.theme==='dark')),codeHighlight,mode==='hex'?hexLanguage:json(),lineNumbers(),drawSelection(),
   search(),highlightSelectionMatches(),keymap.of(searchKeymap),EditorState.tabSize.of(2),
   config.wrap.of(options.current.wrap?EditorView.lineWrapping:[]),
   config.phrases.of(EditorState.phrases.of(editorPhrases[options.current.language])),
   EditorView.updateListener.of(refreshSearchPanelLanguage),
   EditorState.readOnly.of(true),EditorView.editable.of(false),
   config.attributes.of(EditorView.contentAttributes.of({'aria-label':label,'aria-readonly':'true',role:'textbox',tabindex:'0',spellcheck:'false'})),
  ];
  const view=new MergeView({
   a:{doc:before,extensions:extensions(options.current.beforeLabel,a)},
   b:{doc:after,extensions:extensions(options.current.afterLabel,b)},
   parent:parent.current,highlightChanges:true,gutter:true,
   // Bound expensive comparisons; the fallback still preserves every source line.
   diffConfig:{scanLimit:1000,timeout:150},
  });
  current.current={view,a,b};
  const stateKey=`diff:${stateId}`;
  const saved=context?.store.read<{before:string;after:string;anchorA:number;headA:number;anchorB:number;headB:number;top:number;left:number;active:number|null}>(context.scope,stateKey)?.value;
  let restoreFrame=0;
  let active:number|null=null;
  if(saved&&saved.before===before&&saved.after===after){
   view.a.dispatch({selection:{anchor:saved.anchorA,head:saved.headA}});
   view.b.dispatch({selection:{anchor:saved.anchorB,head:saved.headB}});
   active=saved.active;
   restoreFrame=requestAnimationFrame(()=>{view.dom.scrollTop=saved.top;view.a.scrollDOM.scrollLeft=saved.left;view.b.scrollDOM.scrollLeft=saved.left;});
  }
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
   cancelAnimationFrame(restoreFrame);
   context?.store.write(context.scope,stateKey,{before,after,anchorA:view.a.state.selection.main.anchor,headA:view.a.state.selection.main.head,anchorB:view.b.state.selection.main.anchor,headB:view.b.state.selection.main.head,top:view.dom.scrollTop,left:view.a.scrollDOM.scrollLeft,active},'data');
   onReady(null);current.current=null;
   view.a.scrollDOM.removeEventListener('scroll',scrollA);view.b.scrollDOM.removeEventListener('scroll',scrollB);
   view.destroy();view.dom.remove();
  };
 },[before,after,onReady,onSummary,context,stateId,mode]);
 useEffect(()=>{
  const value=current.current;if(!value)return;
  for(const [view,config,label] of [[value.view.a,value.a,beforeLabel],[value.view.b,value.b,afterLabel]] as const){
   view.dispatch({effects:[config.theme.reconfigure(codeEditorTheme(theme==='dark')),config.wrap.reconfigure(wrap?EditorView.lineWrapping:[]),config.phrases.reconfigure(EditorState.phrases.of(editorPhrases[language])),config.attributes.reconfigure(EditorView.contentAttributes.of({'aria-label':label,'aria-readonly':'true',role:'textbox',tabindex:'0',spellcheck:'false'}))]});
  }
 },[theme,wrap,language,beforeLabel,afterLabel]);
 return <div ref={parent} className="code-diff-engine"/>;
});
