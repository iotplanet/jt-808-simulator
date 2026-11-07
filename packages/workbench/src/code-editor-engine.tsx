import {memo,useCallback,useEffect,useMemo} from 'react';
import CodeMirror,{EditorState,type BasicSetupOptions} from '@uiw/react-codemirror';
import {EditorView,keymap,type ViewUpdate} from '@codemirror/view';
import {json,jsonParseLinter} from '@codemirror/lang-json';
import {StreamLanguage} from '@codemirror/language';
import {linter} from '@codemirror/lint';
import {useResolvedTheme} from './theme';
import {codeEditorTheme,codeHighlight} from './code-editor-theme';
import type {CodeLanguage} from './code-editor-utils';

const hexLanguage=StreamLanguage.define({
  token(stream){
    if(stream.eatSpace())return null;
    if(stream.match(/(?:7[eEdD])/))return 'keyword';
    if(stream.match(/[0-9a-fA-F]{2}/))return 'number';
    stream.next();return 'invalid';
  },
});

interface Props {
  value:string;label:string;language:CodeLanguage;readOnly:boolean;wrap:boolean;
  onChange:(value:string)=>void;
  onReady:(view:EditorView|null)=>void;
  onPosition:(line:number,column:number)=>void;
  onFormat:()=>void;
}
export default memo(function CodeEditorEngine({value,label,language,readOnly,wrap,onChange,onReady,onPosition,onFormat}:Props){
  const theme=useResolvedTheme();
  const extensions=useMemo(()=>[
    codeEditorTheme(theme==='dark'),
    codeHighlight,
    EditorState.tabSize.of(2),
    EditorView.contentAttributes.of({'aria-label':label,'aria-readonly':String(readOnly),spellcheck:'false',autocapitalize:'off',autocorrect:'off'}),
    ...(wrap?[EditorView.lineWrapping]:[]),
    ...(language==='json'?[json(),...(!readOnly?[linter(jsonParseLinter(),{delay:500})]:[])]:language==='hex'?[hexLanguage]:[]),
    ...(!readOnly&&language==='json'?[keymap.of([{key:'Mod-Shift-f',run:()=>{onFormat();return true;}}])]:[]),
  ],[theme,label,language,readOnly,wrap,onFormat]);
  const basicSetup=useMemo<BasicSetupOptions>(()=>({
    lineNumbers:true,foldGutter:language==='json',highlightActiveLine:!readOnly,highlightActiveLineGutter:!readOnly,
    bracketMatching:language==='json',closeBrackets:!readOnly&&language==='json',autocompletion:false,
    indentOnInput:language==='json',history:!readOnly,highlightSelectionMatches:true,
  }),[language,readOnly]);
  const updated=useCallback((update:ViewUpdate)=>{
    if(update.selectionSet||update.docChanged){const head=update.state.selection.main.head,line=update.state.doc.lineAt(head);onPosition(line.number,head-line.from+1);}
  },[onPosition]);
  useEffect(()=>()=>onReady(null),[onReady]);
  return <CodeMirror value={value} height="100%" theme="none" {...{extensions,basicSetup,readOnly,onChange}} indentWithTab={!readOnly} onCreateEditor={onReady} onUpdate={updated}/>;
});
