import {memo,useCallback,useEffect,useMemo} from 'react';
import CodeMirror,{EditorState,type BasicSetupOptions} from '@uiw/react-codemirror';
import {EditorView,keymap,type ViewUpdate} from '@codemirror/view';
import {json,jsonParseLinter} from '@codemirror/lang-json';
import {HighlightStyle,StreamLanguage,syntaxHighlighting} from '@codemirror/language';
import {linter} from '@codemirror/lint';
import {tags} from '@lezer/highlight';
import {useResolvedTheme} from './theme';
import type {CodeLanguage} from './code-editor-utils';

const hexLanguage=StreamLanguage.define({
  token(stream){
    if(stream.eatSpace())return null;
    if(stream.match(/(?:7[eEdD])/))return 'keyword';
    if(stream.match(/[0-9a-fA-F]{2}/))return 'number';
    stream.next();return 'invalid';
  },
});
const highlight=syntaxHighlighting(HighlightStyle.define([
  {tag:tags.propertyName,color:'var(--editor-property)'},
  {tag:tags.string,color:'var(--editor-string)'},
  {tag:tags.number,color:'var(--editor-number)'},
  {tag:[tags.bool,tags.null,tags.keyword],color:'var(--editor-keyword)'},
  {tag:[tags.punctuation,tags.bracket],color:'var(--editor-punctuation)'},
  {tag:tags.invalid,color:'var(--wb-failure)',textDecoration:'underline wavy'},
]));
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
    EditorView.theme({
      '&':{height:'100%',backgroundColor:'var(--editor-background)',color:'var(--wb-foreground)'},
      '&.cm-focused':{outline:'none'},
      '.cm-scroller':{fontFamily:'var(--editor-font)',fontSize:'12px',lineHeight:'21px',overflow:'auto'},
      '.cm-content':{padding:'8px 0',caretColor:'var(--wb-foreground)'},
      '.cm-line':{padding:'0 12px'},
      '.cm-gutters':{backgroundColor:'var(--editor-background)',color:'var(--editor-line-number)',borderRight:'1px solid var(--editor-guide)'},
      '.cm-lineNumbers .cm-gutterElement':{minWidth:'34px',padding:'0 8px 0 5px'},
      '.cm-activeLine,.cm-activeLineGutter':{backgroundColor:'var(--editor-active-line)'},
      '.cm-activeLineGutter':{color:'var(--wb-foreground)'},
      '.cm-cursor,.cm-dropCursor':{borderLeftColor:'var(--wb-foreground)'},
      '&.cm-focused .cm-selectionBackground,.cm-selectionBackground,::selection':{backgroundColor:'var(--editor-selection) !important'},
      '.cm-matchingBracket':{backgroundColor:'var(--editor-selection)',outline:'1px solid var(--editor-guide)'},
      '.cm-foldPlaceholder':{backgroundColor:'var(--wb-raised)',color:'var(--wb-muted)',border:'1px solid var(--wb-border)'},
      '.cm-tooltip,.cm-panels':{backgroundColor:'var(--wb-panel)',color:'var(--wb-foreground)',borderColor:'var(--wb-border)'},
      '.cm-textfield,.cm-button':{background:'var(--wb-background)',color:'var(--wb-foreground)',border:'1px solid var(--wb-border)',borderRadius:'4px'},
      '.cm-searchMatch':{backgroundColor:'var(--editor-search)'},
      '.cm-searchMatch-selected':{backgroundColor:'var(--editor-search)',outline:'1px solid var(--wb-warning)'},
    },{dark:theme==='dark'}),
    highlight,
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
