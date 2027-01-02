import {StateEffect,type Range} from '@codemirror/state';
import {Decoration,ViewPlugin,type DecorationSet,type EditorView,type ViewUpdate} from '@codemirror/view';
import {translate as t} from './localization';
import {codecTemplate} from './codec-templates';
import type {PacketHints} from './lab-packets';

type Display={hints?:PacketHints;visible:boolean};
export const showHints=StateEffect.define<Display>();

// Only recognise literal message IDs for the unverified preview. Escaped
// headers, version inference, checksums and body decoding belong to the host.
function previewId(text:string){
 const prefix=text.slice(0,64).replace(/[ \t]/g,'').toUpperCase();
 if(!/^7E[0-9A-F]{4}/.test(prefix)||/^7E(?:7[DE]|..7[DE])/.test(prefix))return;
 return parseInt(prefix.slice(2,6),16);
}

function visibleHints(view:EditorView,{hints,visible}:Display){
 if(!visible)return Decoration.none;
 const ranges:Range<Decoration>[]=[];
 const doc=view.state.doc;
 let previous=0;
 for(const {from,to} of view.visibleRanges){
  for(let n=Math.max(previous+1,doc.lineAt(from).number),end=doc.lineAt(to).number;n<=end;n++){
   previous=n;
   const line=doc.line(n);
   const item=hints?.get(n);
   const id=item?.messageId??previewId(line.text);
   if(!item&&id===undefined)continue;
   const name=id===undefined?'':['0x'+id.toString(16).padStart(4,'0').toUpperCase(),codecTemplate(id)?.title].filter(Boolean).join(' ');
   const part=item?.packet&&t('lab:partHint',item.packet);
   const status=item?.error==='badVersion'?t('lab:skippedSection'):
    item?.error?t('diagnostics:categories.'+item.error):item&&!part?'✓':'';
   const label=[name,item?.version,part,status].filter(Boolean).join(' · ');
   const detail=[label,item?.serial!==undefined?t('lab:serial',{serial:item.serial}):!item?t('lab:unverified'):''].filter(Boolean).join(' · ');
   const tone=item?.error?'error':item?.packet?'packet':item?'ok':'preview';
   // Generated content leaves copy, search, cursor positions and undo intact.
   ranges.push(Decoration.line({attributes:{
    'data-packet-hint':label,'data-check':tone,title:detail,
   }}).range(line.from));
  }
 }
 return Decoration.set(ranges);
}

export const inlayHints=ViewPlugin.fromClass(class{
 display:Display={visible:true};
 decorations:DecorationSet;
 constructor(view:EditorView){this.decorations=visibleHints(view,this.display);}
 update(update:ViewUpdate){
  let refresh=update.viewportChanged||update.docChanged;
  if(update.docChanged)this.display={visible:this.display.visible};
  for(const tr of update.transactions)for(const effect of tr.effects)if(effect.is(showHints)){
   this.display=effect.value;refresh=true;
  }
  if(refresh)this.decorations=visibleHints(update.view,this.display);
 }
},{decorations:plugin=>plugin.decorations});
