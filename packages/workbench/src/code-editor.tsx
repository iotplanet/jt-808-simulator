import type {PacketLink} from './packet-link';
import {errorMessage} from './localization';
import {lazy,memo,Suspense,useCallback,useEffect,useId,useRef,useState} from 'react';
import type {PacketHints} from './lab-packets';
import type {EditorView} from '@codemirror/view';
import {Binary,Braces,Check,Copy,FileCode2,LockKeyhole,Search,TextQuote,WrapText} from 'lucide-react';
import {Button} from './ui';
import {formatJsonText,type CodeLanguage} from './code-editor-utils';
import {useViewState} from './view-state';
import {useWorkbenchTranslation} from './localization-react';
import './code-editor.css';

const EditorEngine=lazy(()=>import('./code-editor-engine'));
const languageNames={json:'JSON',hex:'HEX',text:'TEXT'};
export interface CodeEditorProps {
  value:string;
  label:string;
  stateId?:string;
  language?:CodeLanguage;
  onChange?:(value:string)=>void;
  readOnly?:boolean;
  rows?:number;
  autoFocus?:boolean;
  maxBytes?:number;
  onOverflow?:()=>void;
  filename?:string;
  className?:string;
  fill?:boolean;
  actions?:React.ReactNode;
  editorRef?:React.RefObject<EditorView|null>;
  hidden?:boolean;
  packets?:{link?:PacketLink;run:(line:number,group:boolean)=>void;lines?:readonly number[];hints?:PacketHints;visible:boolean;jump:(backwards:boolean)=>boolean};
}

export const CodeEditor=memo(function CodeEditor({value,label,actions,packets,editorRef,hidden,stateId,autoFocus,maxBytes,onOverflow,language='json',onChange,readOnly=false,rows=14,filename,className='',fill=false}:CodeEditorProps){
  const generated=useId(),identity=stateId??generated;
  const {t}=useWorkbenchTranslation();
  const editor=useRef<EditorView|null>(null);
  const current=useRef({value,onChange});current.current={value,onChange};
  const [wrap,setWrap]=useViewState(`editor-wrap:${identity}`,true);
  const [position,setPosition]=useState({line:1,column:1});
  const [message,setMessage]=useState<{key:string;params?:Record<string,unknown>}>();
  const [copied,setCopied]=useState(false);
  const Icon=language==='json'?Braces:language==='hex'?Binary:FileCode2;
  const changed=useCallback((text:string)=>{setMessage(undefined);setCopied(false);current.current.onChange?.(text);},[]);
  const ready=useCallback((view:EditorView|null)=>{editor.current=view;if(editorRef)editorRef.current=view;if(view){if(autoFocus&&!hidden)view.focus();const head=view.state.selection.main.head,line=view.state.doc.lineAt(head);setPosition({line:line.number,column:head-line.from+1});}},[]);
  const moved=useCallback((line:number,column:number)=>setPosition(previous=>previous.line===line&&previous.column===column?previous:{line,column}),[]);
  const formatJson=useCallback(()=>{
    const view=editor.current;if(!view)return;
    try{
      const original=view.state.doc.toString();const formatted=formatJsonText(original);
      if(formatted!==original)view.dispatch({changes:{from:0,to:original.length,insert:formatted}});
      setMessage(undefined);view.focus();
    }catch(error){setMessage({key:'editors:formatFailed',params:{get message(){return errorMessage(error);}}});}
  },[]);
  useEffect(()=>setCopied(false),[value]);
  const search=async()=>{try{const {openSearchPanel}=await import('@codemirror/search');if(editor.current)openSearchPanel(editor.current);}catch{setMessage({key:'editors:searchFailed'});}};
  const copy=async()=>{
    const text=editor.current?.state.doc.toString()??current.current.value;
    try{
      if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);
      else{
        const input=document.createElement('textarea');input.value=text;input.style.position='fixed';input.style.opacity='0';
        document.body.append(input);
        try{input.select();if(!document.execCommand('copy'))throw new Error('浏览器未允许复制');}
        finally{input.remove();editor.current?.focus();}
      }
      setCopied(true);setMessage(undefined);
    }catch{setMessage({key:'editors:copyFailed'});}
  };
  return <section hidden={hidden} className={`code-editor ${fill?'code-editor-fill':''} ${className}`} data-language={language} data-readonly={readOnly} aria-label={t('editors:title',{label})}>
    <header className="code-editor-heading"><span className="code-editor-title" title={filename??label}><Icon size={14}/><span>{filename??label}</span></span><div className="code-editor-actions">
      {actions}<span className="code-editor-language">{languageNames[language]}</span>{readOnly&&<span className="code-editor-readonly"><LockKeyhole size={11}/>{t('common:readOnly')}</span>}
      <Button variant="ghost" size="sm" isIconOnly aria-label={t('editors:namedSearch',{label})} title={t('editors:searchShortcut')} onPress={()=>void search()}><Search size={13}/></Button>
      <Button variant="ghost" size="sm" isIconOnly aria-label={t('editors:namedWrap',{label})} aria-pressed={wrap} title={t('editors:wrap')} onPress={()=>setWrap(previous=>!previous)}><WrapText size={13}/></Button>
      {!readOnly&&language==='json'&&<Button variant="ghost" size="sm" isIconOnly aria-label={t('editors:namedFormat',{label})} title={t('editors:formatShortcut')} onPress={formatJson}><TextQuote size={13}/></Button>}
      <Button variant="ghost" size="sm" isIconOnly aria-label={t('editors:namedCopy',{label})} title={t(copied?'common:copied':'editors:copyContent')} onPress={()=>void copy()}>{copied?<Check size={13}/>:<Copy size={13}/>}</Button>
    </div></header>
    <div className="code-editor-body" style={fill?undefined:{height:`${Math.max(readOnly?2:5,Math.min(rows,28))*21+16}px`}}>
      <Suspense fallback={<pre className="code-editor-loading" aria-busy="true">{value.slice(0,65536)||t('editors:loading')}</pre>}>
        <EditorEngine key={`${language}:${identity}`} stateId={identity} {...{value,label,language,readOnly,wrap,maxBytes,onOverflow,packets}} onChange={changed} onReady={ready} onPosition={moved} onFormat={formatJson}/>
      </Suspense>
    </div>
    <footer className="code-editor-status"><span>{readOnly?t('editors:preview'):t('editors:position',position)}</span><span>{t('editors:characters',{count:value.length})}</span><span className="code-editor-status-end">{language==='hex'?t('editors:rawBytes'):'UTF-8'}{!readOnly&&language==='json'?t('editors:indentation'):''}</span></footer>
    {message&&<p role="status" className="code-editor-message">{t(message.key,message.params??{})}</p>}
  </section>;
});
