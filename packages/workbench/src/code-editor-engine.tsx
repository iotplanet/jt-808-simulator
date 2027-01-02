import {memo,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import CodeMirror,{EditorState,type BasicSetupOptions} from '@uiw/react-codemirror';
import {EditorView,keymap,type ViewUpdate} from '@codemirror/view';
import {json} from '@codemirror/lang-json';
import {foldState} from '@codemirror/language';
import {historyField} from '@codemirror/commands';
import {useViewContext} from './view-state';
import {linter} from '@codemirror/lint';
import {parseTree,printParseErrorCode,type ParseError} from 'jsonc-parser';
import {translate} from './localization';
import {search} from '@codemirror/search';
import {useResolvedTheme} from './theme';
import {codeEditorTheme,codeHighlight} from './code-editor-theme';
import type {CodeLanguage} from './code-editor-utils';
import {useWorkbenchTranslation} from './localization-react';
import {editorPhrases,refreshSearchPanelLanguage} from './code-editor-phrases';

import type {CodeEditorProps} from './code-editor';
import {showHints} from './packet-hints';
import {connectPacketEditor,packetExtensions,markPackets} from './packet-editor';
import {hexLanguage} from './hex-language';

interface Props {
  packets?:CodeEditorProps['packets'];
  maxBytes?:number;onOverflow?:()=>void;
  value:string;label:string;stateId:string;language:CodeLanguage;readOnly:boolean;wrap:boolean;
  onChange:(value:string)=>void;
  onReady:(view:EditorView|null)=>void;
  onPosition:(line:number,column:number)=>void;
  onFormat:()=>void;
}
export default memo(function CodeEditorEngine({value,packets,label,stateId,maxBytes,onOverflow,language,readOnly,wrap,onChange,onReady,onPosition,onFormat}:Props){
  const context=useViewContext(),viewRef=useRef<EditorView|null>(null),restoreFrame=useRef(0);
  const stateKey=`editor:${language}:${stateId}`;
  const {language:locale}=useWorkbenchTranslation();
  const saved=useMemo(()=>context?.store.read<{json:Record<string,unknown>;top:number;left:number}>(context.scope,stateKey)?.value,[context,stateKey]);
  const fields=useMemo(()=>({history:historyField,fold:foldState}),[]);
  const initialState=useMemo(()=>saved?.json.doc===value?{json:saved.json,fields}:undefined,[]);
  const control=useRef(packets);control.current=packets;
  const [notebookView,setNotebookView]=useState<EditorView>();
  const link=packets?.link;
  useLayoutEffect(()=>{
    if(notebookView&&link)return connectPacketEditor(notebookView,link);
  },[notebookView,link]);
  const created=useCallback((view:EditorView)=>{
    viewRef.current=view;
    // The editor can mount after the React effects below. Recover transient
    // decorations from the open document, outside CodeMirror's undo history.
    const packet=control.current;
    if(packet)view.dispatch({effects:[
      markPackets.of(packet.lines??[]),
      showHints.of({hints:packet.hints,visible:packet.visible}),
    ]});
    if(packet)setNotebookView(view);
    onReady(view);
    if(initialState&&saved){
      view.scrollDOM.scrollTop=saved.top;view.scrollDOM.scrollLeft=saved.left;
      restoreFrame.current=requestAnimationFrame(()=>{
        restoreFrame.current=0;view.scrollDOM.scrollTop=saved.top;view.scrollDOM.scrollLeft=saved.left;
      });
    }
  },[onReady,initialState,saved]);
  useLayoutEffect(()=>()=>{cancelAnimationFrame(restoreFrame.current);const view=viewRef.current;if(view&&context)context.store.write(context.scope,stateKey,{json:view.state.toJSON(fields),top:view.scrollDOM.scrollTop,left:view.scrollDOM.scrollLeft},maxBytes?'state':'data');},[context,stateKey,fields,maxBytes]);
  const theme=useResolvedTheme();
  const overflow=useRef(onOverflow);overflow.current=onOverflow;
  const hints=packets?.hints,visible=packets?.visible??false;
  const notebook=!!packets;
  const marked=packets?.lines;
  useEffect(()=>{
    if(notebook)viewRef.current?.dispatch({effects:markPackets.of(marked??[])});
  },[notebook,marked]);
  useEffect(()=>{
    if(notebook)viewRef.current?.dispatch({effects:showHints.of({hints,visible})});
  },[notebook,hints,visible,locale]);
  const extensions=useMemo(()=>[
    ...(maxBytes?[EditorState.changeFilter.of(tr=>{
      if(!tr.docChanged||new TextEncoder().encode(tr.newDoc.toString()).length<=maxBytes)return true;
      queueMicrotask(()=>overflow.current?.());
      return false;
    })]:[]),
    codeEditorTheme(theme==='dark'),
    codeHighlight,
    EditorState.tabSize.of(2),
    search(),
    EditorState.phrases.of(editorPhrases[locale]),
    EditorView.updateListener.of(refreshSearchPanelLanguage),
    EditorView.contentAttributes.of({'aria-label':label,'aria-readonly':String(readOnly),spellcheck:'false',autocapitalize:'off',autocorrect:'off'}),
    ...(wrap?[EditorView.lineWrapping]:[]),
    ...(language==='json'?[json(),...(!readOnly?[linter(view=>{const errors:ParseError[]=[];parseTree(view.state.doc.toString(),errors,{allowTrailingComma:false,disallowComments:true});return errors.map(error=>({from:error.offset,to:Math.min(view.state.doc.length,error.offset+error.length),severity:'error' as const,message:translate('editors:jsonSyntax',{code:printParseErrorCode(error.error)})}));},{delay:500})]:[])]:notebook?packetExtensions((line,group)=>control.current?.run(line,group),backwards=>control.current?.jump(backwards)??false):language==='hex'?[hexLanguage]:[]),
    ...(!readOnly&&language==='json'?[keymap.of([{key:'Mod-Shift-f',run:()=>{onFormat();return true;}}])]:[]),
  ],[notebook,maxBytes,theme,label,language,locale,readOnly,wrap,onFormat]);
  const basicSetup=useMemo<BasicSetupOptions>(()=>({
    lineNumbers:true,foldGutter:notebook||language==='json',highlightActiveLine:!readOnly,highlightActiveLineGutter:!readOnly,
    bracketMatching:language==='json',closeBrackets:!readOnly&&language==='json',autocompletion:false,
    indentOnInput:language==='json',history:!readOnly,highlightSelectionMatches:true,
  }),[language,readOnly,notebook]);
  const selectionFrame=useRef(0);
  useLayoutEffect(()=>()=>cancelAnimationFrame(selectionFrame.current),[link]);
  const updated=useCallback((update:ViewUpdate)=>{
    const link=control.current?.link;
    if(update.selectionSet||update.docChanged)cancelAnimationFrame(selectionFrame.current);
    if(link&&update.selectionSet&&!update.docChanged&&update.transactions.some(tr=>tr.isUserEvent('select'))){
      // Coalesce drag events. A select-all immediately followed by replacement
      // must not overwrite a pinned field selection with the entire document.
      const {from,to,head,anchor}=update.state.selection.main;
      const line=update.state.doc.lineAt(from);
      if(to<=line.to)selectionFrame.current=requestAnimationFrame(()=>{
        if(control.current?.link===link&&update.view.hasFocus)link.select(line.number,from-line.from,to-line.from,head<anchor);
      });
    }
    if(update.selectionSet||update.docChanged){const head=update.state.selection.main.head,line=update.state.doc.lineAt(head);onPosition(line.number,head-line.from+1);}
  },[onPosition]);
  useEffect(()=>()=>onReady(null),[onReady]);
  return <CodeMirror value={value} height="100%" theme="none" {...{extensions,basicSetup,readOnly,onChange,initialState}} indentWithTab={!readOnly} onCreateEditor={created} onUpdate={updated}/>;
});
