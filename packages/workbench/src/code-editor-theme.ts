import {EditorView} from '@codemirror/view';
import {HighlightStyle,syntaxHighlighting} from '@codemirror/language';
import {tags} from '@lezer/highlight';

export const codeHighlight=syntaxHighlighting(HighlightStyle.define([
  {tag:tags.propertyName,color:'var(--editor-property)'},
  {tag:tags.string,color:'var(--editor-string)'},
  {tag:tags.number,color:'var(--editor-number)'},
  {tag:[tags.bool,tags.null,tags.keyword],color:'var(--editor-keyword)'},
  {tag:[tags.punctuation,tags.bracket],color:'var(--editor-punctuation)'},
  {tag:tags.invalid,color:'var(--wb-failure)',textDecoration:'underline wavy'},
]));

/** Keep source and diff panes on the same editor typography and theme tokens. */
export function codeEditorTheme(dark:boolean){
 return EditorView.theme({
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
 },{dark});
}
