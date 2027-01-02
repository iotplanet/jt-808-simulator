import {EditorSelection,Prec,StateEffect,StateField} from '@codemirror/state';
import {Decoration,type DecorationSet,EditorView,gutter,GutterMarker,keymap} from '@codemirror/view';
import {foldedRanges,foldService,HighlightStyle,StreamLanguage,syntaxHighlighting,unfoldEffect} from '@codemirror/language';
import type {PacketLink} from './packet-link';
import {toggleLineComment} from '@codemirror/commands';
import {tags} from '@lezer/highlight';
import {translate as t} from './localization';
import {inlayHints} from './packet-hints';
import {packetText,sectionTitle} from './lab-packets';

const language=StreamLanguage.define({
 languageData:{commentTokens:{line:'#'}},
 token(stream){
  if(stream.eatSpace())return null;
  if(stream.match(/###(?:\s|$).*/))return 'heading';
  if(stream.match(/#\s*@version\b.*/i))return 'meta';
  if(stream.match(/(?:#|\/\/).*/))return 'comment';
  if(stream.match(/7[ed]/i))return 'keyword';
  if(stream.match(/[\da-f]{2}/i))return 'number';
  stream.next();return 'invalid';
 },
});

export const markPackets=StateEffect.define<readonly number[]>();
const execution=StateField.define({
 create:()=>Decoration.none,
 update(value,tr){
  if(tr.docChanged)value=Decoration.none;
  for(const effect of tr.effects)if(effect.is(markPackets)){
   const ranges=effect.value.filter(n=>n>0&&n<=tr.newDoc.lines)
    .map(n=>Decoration.line({class:'cm-packet-result'}).range(tr.newDoc.line(n).from));
   value=Decoration.set(ranges,true);
  }
  return value;
 },
 provide:field=>EditorView.decorations.from(field),
});

const markBytes=StateEffect.define<DecorationSet>();
const linkedBytes=StateField.define({
 create:()=>Decoration.none,
 update(value,tr){
  if(tr.docChanged)return Decoration.none;
  for(const effect of tr.effects)if(effect.is(markBytes))return effect.value;
  return value;
 },
 provide:field=>EditorView.decorations.from(field),
});

export function connectPacketEditor(view:EditorView,link:PacketLink){
 const disconnect=link.connect(marks=>{
  const {doc}=view.state;
  const ranges=marks.flatMap(({line,from,to,kind})=>{
   if(line>doc.lines)return [];
   const row=doc.line(line);
   if(to>row.length)return [];
   return [Decoration.mark({class:'cm-linked-'+kind}).range(row.from+from,row.from+to)];
  });
  const effects:StateEffect<unknown>[]=[markBytes.of(Decoration.set(ranges,true))];
  if(ranges.length&&!view.hasFocus&&!view.dom.closest('[hidden]')){
   const target=ranges.find(r=>r.value.spec.class!=='cm-linked-field')??ranges[0];
   foldedRanges(view.state).between(target.from,target.to,(from,to)=>{
    effects.push(unfoldEffect.of({from,to}));
   });
   // Reveal without moving the caret, taking focus or adding an undo step.
   effects.push(EditorView.scrollIntoView(EditorSelection.range(target.to,target.from),{x:'nearest',y:'nearest'}));
  }
  view.dispatch({effects});
 });
 return ()=>{
  disconnect();
  view.dispatch({effects:markBytes.of(Decoration.none)});
 };
}

class RunMarker extends GutterMarker{
 constructor(readonly line:number,readonly label:string){super();}
 eq(other:RunMarker){return this.line===other.line&&this.label===other.label;}
 toDOM(){
  const button=document.createElement('button');
  button.type='button';button.tabIndex=-1;
  button.dataset.packetLine=String(this.line);
  button.title=this.label;button.setAttribute('aria-label',this.label);
  button.textContent='▶';
  return button;
 }
}

export function packetExtensions(run:(line:number,group:boolean)=>void,jump:(backwards:boolean)=>boolean){
 return [
  language,execution,linkedBytes,inlayHints,
  syntaxHighlighting(HighlightStyle.define([
   {tag:tags.heading,color:'var(--accent)',fontWeight:'650'},
   {tag:tags.comment,color:'var(--muted)',fontStyle:'italic'},
   {tag:tags.meta,color:'var(--editor-string)'},
  ])),
  foldService.of((state,from,to)=>{
   const line=state.doc.lineAt(from);
   if(!sectionTitle.test(line.text))return null;
   let end=to;
   for(let i=line.number+1;i<=state.doc.lines;i++){
    const next=state.doc.line(i);
    if(sectionTitle.test(next.text))break;
    end=next.to;
   }
   return end>to?{from:to,to:end}:null;
  }),
  gutter({
   class:'cm-packet-runs',
   lineMarker(view,block){
    const line=view.state.doc.lineAt(block.from);
    return packetText(line.text).trim()?new RunMarker(line.number,t('lab:runLine',{line:line.number})):null;
   },
   domEventHandlers:{
    mousedown:()=>true,
    click(view,block,event){
     const line=view.state.doc.lineAt(block.from);
     if(!(event.target instanceof HTMLButtonElement))return false;
     view.dispatch({selection:{anchor:line.from}});
     view.focus();
     run(line.number,(event as MouseEvent).shiftKey);
     return true;
    },
   },
  }),
  Prec.highest(keymap.of([
   {key:'Mod-Enter',run(view){run(view.state.doc.lineAt(view.state.selection.main.head).number,false);return true;}},
   {key:'Mod-Shift-Enter',run(view){run(view.state.doc.lineAt(view.state.selection.main.head).number,true);return true;}},
   {key:'Mod-/',run:toggleLineComment},
   {key:'F8',run:()=>jump(false)},
   {key:'Shift-F8',run:()=>jump(true)},
  ])),
 ];
}
