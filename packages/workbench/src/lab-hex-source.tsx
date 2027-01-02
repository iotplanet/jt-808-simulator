import type {PacketLink} from './packet-link';
import {useMemo,useState} from 'react';
import {Tooltip} from '@heroui/react/tooltip';
import type {EditorView} from '@codemirror/view';
import {ArrowDown,ArrowUp,CheckCheck,Eye,EyeOff,Link2,Unlink2,ListChecks,Check,Grid2X2,ScanSearch,TextCursorInput,Trash2,Undo2} from 'lucide-react';
import {DataInspector} from './data-inspector';
import {InlineAlert} from './inline-alert';
import {CodeEditor} from './code-editor';
import {HexGrid,type Cursor} from './hex-grid';
import {editBytes,rawGrid,sourceHex} from './hex-grid-model';
import {useWorkbenchTranslation} from './localization-react';
import {Button,Input,Select,SelectOption} from './ui';
import {useViewState,ViewStateScope} from './view-state';
import {gridLine,nextIssue} from './lab-packets';
import {maxLabBytes,type LabDocument} from './lab-documents';

type Props={link?:PacketLink;linked:boolean;toggleLink:()=>void;paused:boolean;doc:LabDocument;check:(line?:number)=>void;text:string;editor:React.RefObject<EditorView|null>;run:(line:number,group:boolean)=>void;lines?:number[];onChange:(text:string)=>void;warn:(message:string)=>void};

export function LabHexSource({link,linked,toggleLink,paused,text,editor,run,lines,onChange,warn,doc,check}:Props){
 const {t}=useWorkbenchTranslation();
 const [open,setOpen]=useViewState('source-grid',false);
 const [line,setLine]=useViewState('grid-line',1);
 const portion=useMemo(()=>open?gridLine(text.replace(/\r\n?/g,'\n'),line):undefined,[open,text,line]);
 const [invalid,setInvalid]=useState(false);
 const [hints,setHints]=useViewState('packet-hints',true);
 const linkHint=t(linked&&paused?'lab:linkPaused':'lab:linkHint');
 const {report,checking}=doc;
 function currentLine(){
  const state=editor.current?.state;
  return state?.doc.lineAt(state.selection.main.head).number??1;
 }
 function jump(backwards:boolean){
  const view=editor.current;
  const n=nextIssue(report?.issues??[],currentLine(),backwards);
  if(!view||!n||n>view.state.doc.lines)return false;
  setHints(true);
  view.dispatch({selection:{anchor:view.state.doc.line(n).from},scrollIntoView:true});
  view.focus();
  return true;
 }
 function scan(section:boolean){
  editor.current?.focus();
  setHints(true);
  check(section?currentLine():undefined);
 }

 const [showData,setData]=useViewState('source-data',false);
 const [cursor,setCursor]=useViewState<Cursor>('source-selection');
 const [mode,setMode]=useViewState<'insert'|'overwrite'>('source-edit-mode','overwrite');
 const [input,setInput]=useState('');
 const hex=useMemo(()=>portion&&!portion.comment?sourceHex(portion.value):null,[portion]);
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
  if(!visible){
   const state=editor.current?.state;
   const n=state?.doc.lineAt(state.selection.main.head).number??1;
   const row=gridLine(state?.doc.toString()??text,n);
   if(row.comment){warn(t('lab:noPacket'));return;}
   if(sourceHex(row.value)===null){setInvalid(true);return;}
   setLine(n);
  }
  setInvalid(false);setInput('');setCursor(undefined);setOpen(!visible);
  if(visible)requestAnimationFrame(()=>editor.current?.focus());
 }
 function apply(remove=false){
  const view=editor.current;
  if(!view||(!remove&&!valid)||(remove&&!count))return;
  const current=view.state.doc.toString();
  if(!portion||current!==text.replace(/\r\n?/g,'\n'))return;
  const change=editBytes(portion.value,range,remove?'delete':action,digits??'');
  if(!change)return;
  change.from+=portion.from;change.to+=portion.from;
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
   const row=gridLine(editor.current.state.doc.toString(),line);
   if(row.comment||sourceHex(row.value)===null)setOpen(false);
  }
 }
 return <>
  {invalid&&<InlineAlert status="warning" title={t('codec:grid.invalidSource')}/>}
  <CodeEditor autoFocus hidden={visible} editorRef={editor} packets={{link:visible?undefined:link,run,lines,hints:report?.hints,visible:hints,jump}} maxBytes={maxLabBytes} onOverflow={()=>warn(t('lab:tooLarge'))}
   stateId="lab-source" label={t('codec:rawHex')} language="hex" value={text} fill onChange={value=>{setInvalid(false);onChange(value);}}
   actions={<>
    <Tooltip delay={300} closeDelay={100}>
     <Button variant="ghost" isIconOnly className="lab-link" aria-pressed={linked} aria-label={t('lab:link')}
      data-paused={linked&&paused} aria-description={linkHint} onPress={toggleLink}>
      {linked&&!paused?<Link2 size={15}/>:<Unlink2 size={15}/>}
     </Button>
     <Tooltip.Content placement="bottom" showArrow className="lab-link-tip"><Tooltip.Arrow/>{linkHint}</Tooltip.Content>
    </Tooltip>
    <Button variant="ghost" tone="accent" className="hex-mode" onPress={toggle}><Grid2X2 size={13}/>{t('codec:grid.grid')}</Button></>}/>
  {!visible&&<div className="lab-checks" onKeyDown={event=>{
   if(event.key==='F8'&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&jump(event.shiftKey))event.preventDefault();
  }}>
   <Button variant="ghost" isIconOnly aria-pressed={hints} aria-label={t('lab:inlay')} title={t('lab:inlay')} onPress={()=>setHints(!hints)}>
    {hints?<Eye size={14}/>:<EyeOff size={14}/>}
   </Button>
   <Button variant="ghost" tone="accent" isDisabled={checking||!text.trim()} onPress={()=>scan(true)}><ListChecks size={14}/>{t('lab:checkSection')}</Button>
   <Button variant="ghost" tone="accent" isDisabled={checking||!text.trim()} onPress={()=>scan(false)}><CheckCheck size={14}/>{t('lab:checkAll')}</Button>
   <span role="status" data-error={!!report?.issues.length} title={report?t(report.section?'lab:checkSection':'lab:checkAll'):undefined}>
    {checking?t('lab:checking'):report?t(report.section?'lab:sectionSummary':'lab:checkSummary',{total:report.hints.size,errors:report.issues.length}):null}
   </span>
   {!!report?.issues.length&&[true,false].map(backwards=>{
    const label=t(backwards?'lab:previousIssue':'lab:nextIssue');
    return <Button key={label} variant="ghost" isIconOnly aria-label={label} title={label+(backwards?' · Shift + F8':' · F8')} onPress={()=>jump(backwards)}>
     {backwards?<ArrowUp size={14}/>:<ArrowDown size={14}/>}
    </Button>;
   })}
  </div>}
  {doc.checkError&&!visible&&<InlineAlert status="warning" title={doc.checkError}/>}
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
