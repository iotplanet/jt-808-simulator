import {useMemo,useRef,useState} from 'react';
import type {EditorView} from '@codemirror/view';
import {Check,Grid2X2,ScanSearch,TextCursorInput,Trash2,Undo2} from 'lucide-react';
import {DataInspector} from './data-inspector';
import {InlineAlert} from './inline-alert';
import {CodeEditor} from './code-editor';
import {HexGrid,type Cursor} from './hex-grid';
import {editBytes,rawGrid,sourceHex} from './hex-grid-model';
import {useWorkbenchTranslation} from './localization-react';
import {Button,Input,Select,SelectOption} from './ui';
import {useViewState,ViewStateScope} from './view-state';
import {maxLabBytes} from './lab-documents';

type Props={text:string;onChange:(text:string)=>void;warn:(message:string)=>void};

export function LabHexSource({text,onChange,warn}:Props){
 const {t}=useWorkbenchTranslation();
 const editor=useRef<EditorView|null>(null);
 const [invalid,setInvalid]=useState(false);
 const [open,setOpen]=useViewState('source-grid',false);
 const [showData,setData]=useViewState('source-data',false);
 const [cursor,setCursor]=useViewState<Cursor>('source-selection');
 const [mode,setMode]=useViewState<'insert'|'overwrite'>('source-edit-mode','overwrite');
 const [input,setInput]=useState('');
 const hex=useMemo(()=>open?sourceHex(text):null,[open,text]);
 const model=useMemo(()=>rawGrid(hex??''),[hex]);
 const visible=hex!==null;
 const range=cursor&&cursor.head<model.size&&cursor.anchor<model.size?
  {start:Math.min(cursor.anchor,cursor.head),end:Math.max(cursor.anchor,cursor.head)+1}:
  {start:model.size,end:model.size};
 const count=range.end-range.start;
 const digits=sourceHex(input);
 const action=count?mode:'insert';
 const valid=digits&&digits.length>0&&(action==='insert'||digits.length===count*2);
 function toggle(){
  if(!visible&&sourceHex(text)===null){setInvalid(true);return;}
  setInvalid(false);setInput('');setCursor(undefined);setOpen(!visible);
  if(visible)requestAnimationFrame(()=>editor.current?.focus());
 }
 function apply(remove=false){
  const view=editor.current;
  if(!view||(!remove&&!valid)||(remove&&!count))return;
  const current=view.state.doc.toString();
  if(sourceHex(current)!==hex)return;
  const change=editBytes(current,range,remove?'delete':action,digits??'');
  if(!change)return;
  // Dispatch through the original editor so text and grid share undo history
  // and the same byte limit. Never write a separate, normalized HEX source.
  const before=view.state.doc;
  view.dispatch({changes:change,selection:{anchor:change.from+change.insert.length},userEvent:'input.hex'});
  if(view.state.doc===before)return;
  setInput('');
  setCursor(remove?undefined:{anchor:range.start,head:range.start+(digits?.length??0)/2-1,exact:true});
 }
 async function undo(){
  const {undo}=await import('@codemirror/commands');
  if(editor.current&&undo(editor.current)){
   setCursor(undefined);setInput('');
   if(sourceHex(editor.current.state.doc.toString())===null)setOpen(false);
  }
 }
 return <>
  {invalid&&<InlineAlert status="warning" title={t('codec:grid.invalidSource')}/>}
  <CodeEditor autoFocus hidden={visible} editorRef={editor} maxBytes={maxLabBytes} onOverflow={()=>warn(t('lab:tooLarge'))}
   stateId="lab-source" label={t('codec:rawHex')} language="hex" value={text} fill onChange={value=>{setInvalid(false);onChange(value);}}
   actions={<Button variant="ghost" tone="accent" className="hex-mode" onPress={toggle}><Grid2X2 size={13}/>{t('codec:grid.grid')}</Button>}/>
  {visible&&<ViewStateScope name="hex-source">
   <div className="hex-source">
    <HexGrid model={model} source sizes={showData} cursor={count?cursor:undefined} setCursor={setCursor} onSelect={()=>{}}
     controls={<><Button variant="ghost" tone="accent" onPress={toggle}><TextCursorInput size={14}/>{t('codec:grid.text')}</Button>
      <Button className="source-inspect" variant={showData?'secondary':'ghost'} tone={showData?'accent':undefined} aria-pressed={showData}
       onPress={()=>setData(!showData)}><ScanSearch size={14}/>{t('codec:data.title')}</Button></>}/>
    {showData&&<DataInspector model={model} ranges={count?[range]:[]}/>}
    <div className="hex-edit">
     <div className="hex-edit-line">
      <Select aria-label={t('codec:grid.mode')} value={action} disabled={!count} onValueChange={v=>setMode(v==='insert'?'insert':'overwrite')}>
       <SelectOption value="overwrite">{t('codec:grid.overwrite')}</SelectOption>
       <SelectOption value="insert">{t(count?'codec:grid.insert':'codec:grid.append')}</SelectOption>
      </Select>
      <Input aria-label={t('codec:grid.newBytes')} value={input} maxLength={maxLabBytes} placeholder="7D 02" onChange={e=>setInput(e.target.value)}
       onKeyDown={e=>{if(e.key==='Enter')apply();}}/>
      <Button variant="primary" isIconOnly aria-label={t('codec:grid.apply')} title={t('codec:grid.apply')} isDisabled={!valid} onPress={()=>apply()}><Check size={15}/></Button>
      <Button variant="ghost" tone="danger" isIconOnly aria-label={t('codec:grid.delete')} title={t('codec:grid.delete')} isDisabled={!count} onPress={()=>apply(true)}><Trash2 size={14}/></Button>
      <Button variant="ghost" isIconOnly aria-label={t('codec:grid.undo')} title={t('codec:grid.undo')} onPress={()=>void undo()}><Undo2 size={14}/></Button>
     </div>
     <span role="status">{digits===null?t('codec:grid.invalid'):t(action==='overwrite'?'codec:grid.overwriteHint':count?'codec:grid.insertHint':'codec:grid.appendHint',{bytes:count})}</span>
    </div>
   </div>
  </ViewStateScope>}
 </>;
}
