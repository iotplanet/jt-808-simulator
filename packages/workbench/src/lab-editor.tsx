import {PacketLink} from './packet-link';
import {BitComposer} from './bit-composer';
import {FrameDiagnostics} from './frame-diagnostics';
import type {BitWord} from './bit-inspector-model';
import type {EditorView} from '@codemirror/view';
import {packetTarget} from './lab-packets';
import {PacketStrip} from './lab-packet-strip';
import {LabHexSource} from './lab-hex-source';
import type {Cursor} from './hex-grid';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Save,Copy,ArrowRightLeft,FlaskConical,Play,Info,Layers} from 'lucide-react';
import {Chip} from '@heroui/react/chip';
import {Button,Select,SelectOption} from './ui';
import {InlineAlert} from './inline-alert';
import {CodeEditor} from './code-editor';
import {CodecTrace,resultTools,type ResultTool} from './codec-inspection';
import {EditorPaneResize} from './editor-pane-resize';
import {ProjectToolTabs} from './project-tool-tabs';
import {useWorkbenchTranslation} from './localization-react';
import {ViewStateScope,useViewState} from './view-state';
import {LabResultTabs,PinResult} from './lab-result-tabs';
import {dirty,maxLabBytes,type LabDocument} from './lab-documents';
import type {Lab} from './use-protocol-lab';
import type {Edition,TraceField} from './contracts';
import './lab.css';

const preference='jt808.lab.linkBytes';
export function LabEditor({lab,doc}:{lab:Lab;doc:LabDocument}){
 const {t}=useWorkbenchTranslation();
 const {source}=doc,hex=source.format==='hex';
 const [width,setWidth]=useViewState('width',420);
 const [chosenArea,setArea]=useViewState<'input'|'result'>('area');
 const root=useRef<HTMLDivElement>(null);
 const [bounds,setBounds]=useState(0);
 useEffect(()=>{
  const observer=new ResizeObserver(([entry])=>setBounds(entry.contentRect.width));
  observer.observe(root.current!);
  return()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  function key(e:KeyboardEvent){
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&!document.querySelector('[role=dialog]')){
    e.preventDefault();lab.save(doc,e.shiftKey);
   }
  }
  window.addEventListener('keydown',key);
  return()=>window.removeEventListener('keydown',key);
 });
 const area=chosenArea??(doc.selectedPin||doc.state==='current'&&doc.result||doc.diagnosis?'result':'input');
 const error=doc.libraryError??(doc.selectedPin?doc.selectedPin.error:doc.error);
 const narrow=bounds>0&&bounds<780;
 const editor=useRef<EditorView|null>(null);
 const pin=doc.selectedPin;
 const lines=pin?pin.revision===doc.revision?pin.lines:undefined:doc.target?.lines;
 const [linked,setLinked]=useState(()=>{
  try{return localStorage.getItem(preference)!=='off';}catch{return true;}
 });
 function toggleLink(){
  setLinked(!linked);
  try{localStorage.setItem(preference,linked?'off':'on');}catch{/* Preferences are optional. */}
 }
 const snapshot=pin??doc.target;
 const result=pin?pin.result:doc.state==='current'?doc.result:undefined;
 const paused=pin?pin.revision!==doc.revision:doc.state==='stale'&&!doc.target;
 const index=useMemo(()=>hex&&result&&snapshot?new PacketLink(result.inspection,snapshot.source.text,snapshot.lines,result.checksumIssues):undefined,
  [hex,result,snapshot]);
 const link=linked&&!paused?index:undefined;
 const run=async(line?:number,group=false)=>{
  const snapshot=doc.source;
  const state=editor.current?.state;
  const n=line??state?.doc.lineAt(state.selection.main.head).number??1;
  const target=hex?packetTarget(snapshot,n,group):undefined;
  if(typeof target==='string'){lab.warn(t('lab:'+target));return;}
  await lab.inspect(doc,target);
  if(!doc.active)return;
  if(snapshot===doc.source&&narrow&&(!doc.error||doc.diagnosis))setArea('result');
 };
 const hint=lab.adapter.kind==='web'?t('lab:web'):t('lab:local');
 return <section className={'codec-workspace lab-editor'+(narrow?' is-narrow':'')} aria-label={t('lab:title')}>
  <div className="lab-bar">
   <Chip size="sm" color="accent" variant="soft">{source.format.toUpperCase()}</Chip>
   <Select aria-label={t('codec:editorVersion')} value={source.version} onValueChange={version=>{doc.edit({version:version as Edition});lab.update();}}>
    {['2011','2013','2019'].map(v=><SelectOption key={v} value={v}>{v}</SelectOption>)}
   </Select>
   <Button variant="primary" aria-busy={doc.pending} isDisabled={!source.text.trim()} onPress={()=>void run()}><Play size={13}/>{t(hex?'codec:decode':'codec:encode')}</Button>
   {hex&&<Button tone="accent" title={t('lab:groupHint')} isDisabled={!source.text.trim()} onPress={()=>void run(undefined,true)}><Layers size={14}/>{t('lab:reassemble')}</Button>}
   <Button isDisabled={doc.saving} onPress={()=>lab.save(doc)}><Save size={14}/>{t('common:save')}</Button>
   <Button variant="ghost" isDisabled={doc.saving} onPress={()=>lab.save(doc,true)}><Copy size={14}/>{t('lab:saveAs')}</Button>
   <span className="lab-status">{doc.saving?t('lab:saving'):dirty(doc)?t('shell:unsaved'):doc.entry?t('common:saved'):t('lab:temporary')}</span>
   {narrow&&<Button onPress={()=>setArea(area==='input'?'result':'input')}>{t(area==='input'?'codec:result':'codec:input')}</Button>}
  </div>
  {error&&<InlineAlert status="warning" title={error} actions={doc.libraryError&&doc.entry&&<Button onPress={()=>lab.reload(doc)}>{t('lab:reload')}</Button>}/>}
  <div className="codec-panes" ref={root} style={{'--codec-input-width':Math.min(width,Math.max(310,bounds-400))+'px'} as React.CSSProperties}>
   <section className="codec-input-pane" hidden={narrow&&area!=='input'}>
    {hex?<LabHexSource doc={doc} link={narrow&&area!=='input'?undefined:link} linked={linked} toggleLink={toggleLink} paused={paused} check={line=>void lab.check(doc,line)} editor={editor} lines={lines} run={run} key={doc.key} text={source.text} warn={lab.warn} onChange={text=>{doc.edit({text});lab.update();}}/>:
    <CodeEditor autoFocus maxBytes={maxLabBytes} onOverflow={()=>lab.warn(t('lab:tooLarge'))} stateId="lab-source" label={t('codec:structuredMessage')} language={source.format} value={source.text} fill onChange={text=>{doc.edit({text});lab.update();}}/>}
    <footer className="codec-input-footer"><Info size={13}/>{hint}</footer>
   </section>
   {!narrow&&<EditorPaneResize label={t('codec:inputWidth')} min={310} max={Math.max(310,bounds-400)} initial={420} value={Math.min(width,Math.max(310,bounds-400))} onChange={setWidth}/>}
   <section className="codec-result-pane" hidden={narrow&&area!=='result'}>
    <LabResultTabs lab={lab} doc={doc}/>
    <ViewStateScope name={`result:${doc.selectedPin?.id??doc.liveId}`} key={doc.selectedPin?.id??doc.liveId}>
     <ResultView lab={lab} doc={doc} index={index} link={link} locate={line=>{
      const view=editor.current;
      if(!lines||!view||view.dom.closest('[hidden]')||line>view.state.doc.lines)return;
      view.dispatch({selection:{anchor:view.state.doc.line(line).from},scrollIntoView:true});
     }}/>
    </ViewStateScope>
   </section>
  </div>
 </section>;
}

function ResultView({lab,doc,locate,index,link}:{lab:Lab;doc:LabDocument;index?:PacketLink;link?:PacketLink;locate:(line:number)=>void}){
 const {t}=useWorkbenchTranslation();
 const pin=doc.selectedPin;
 const source=pin?.source??doc.target?.source??doc.source,hex=source.format==='hex';
 const lines=pin?pin.lines:doc.target?.lines;
 const result=pin?pin.result:doc.result,inspection=result?.inspection;
 const diagnosis=pin?pin.diagnosis:doc.diagnosis;
 const packet=inspection?.header.packet;
 const current=!!pin||doc.state==='current'&&!!result;
 const [editing,setEditing]=useState<BitWord>();
 const [selectedTool,setTool]=useViewState<ResultTool|'diagnosis'>('tool','trace');
 const report=current?result?.diagnosis:undefined;
 const tool=selectedTool==='diagnosis'&&!report?'trace':selectedTool;
 const tools: [ResultTool|'diagnosis',string][]=resultTools.map(([k,label])=>[k,t(label)]);
 if(report)tools.push(['diagnosis',t('codec:diagnose.title')]);
 const issues=result?.checksumIssues;
 const [frame,setFrame]=useViewState('frame',0);
 const [cursor,setCursor]=useViewState<Cursor>('hex-cursor');
 const [selection,setField]=useViewState<TraceField>('field');
 const [view,setView]=useViewState('bytes','wire');
 const field=selection&&inspection?.fields.includes(selection)?selection:undefined;
 const issue=issues?.find(i=>i.frame===frame)??issues?.[0];
 const badPart=packet??(issue&&inspection&&inspection.frames.length>1?{index:issue.frame+1,total:inspection.frames.length}:undefined);
 const byte=(n:number)=>n.toString(16).padStart(2,'0').toUpperCase();
 // The temporary tab can be reused without remounting the selected tool.
 const previous=useRef(inspection);
 useEffect(()=>{
  if(previous.current===inspection)return;
  previous.current=inspection;
  setCursor(undefined);setField(undefined);setFrame(0);
 },[inspection,setCursor,setField,setFrame]);
 const frameLines=useMemo(()=>inspection&&inspection.frames.length>1?index?.frameLines??[]:[],[index,inspection]);
 function showFrame(index:number,revealLine=false){
  setFrame(index);
  const line=frameLines[index];
  if(line&&(revealLine||!link))locate(line);
 }
 const pinButton=doc.canPin?<PinResult lab={lab} doc={doc}/>:undefined;
 const output=result?.derived;
 const text=useMemo(()=>{
  if(!inspection||tool==='trace')return '';
  if(tool!=='message')return inspection.frames.join('\n');
  return hex&&output||JSON.stringify({header:inspection.header,body:inspection.body},null,2);
 },[inspection,tool,hex,output]);
 return <>
  {editing&&current&&inspection?.fields.includes(editing.field)&&<BitComposer word={editing} inspection={inspection}
   lab={lab} source={source} close={()=>setEditing(undefined)}/>}
    {diagnosis?<ViewStateScope name="report"><FrameDiagnostics report={diagnosis} actions={pinButton} create={text=>lab.create({format:'hex',version:source.version,text},undefined,undefined,true)}/></ViewStateScope>:
     !inspection?<div className="lab-empty"><FlaskConical size={30}/><strong>{t(doc.state==='current'?'lab:evicted':'lab:ready')}</strong><span>{t(hex?'lab:packetHint':'lab:hint')}</span>
       {hex&&<div className="lab-keys"><code>###</code>{t('lab:section')}<code># @version 2019</code>{t('lab:edition')}<code>Ctrl / ⌘ + Enter</code>{t('lab:runCurrent')}<code>Shift + ▶</code>{t('lab:reassemble')}</div>}</div>:
     <ProjectToolTabs context={pinButton} stateId="lab-result" label={t('codec:resultViews')} className="codec-result-tools" tabs={tools} active={tool} onSelect={setTool}>
      {tool==='diagnosis'&&report?<ViewStateScope name="report"><FrameDiagnostics report={report} create={text=>lab.create({format:'hex',version:source.version,text},undefined,undefined,true)}/></ViewStateScope>:<>
      <div className="codec-result-context">
       <Chip variant="soft" size="sm" color="accent">0x{inspection.header.messageId.toString(16).padStart(4,'0').toUpperCase()}</Chip>
       {lines?.length===1&&<span>{t('lab:line',{line:lines[0]})}</span>}
       <span>{inspection.header.version} · {inspection.bodyHex.length/2} B</span>
       {current&&output&&<Button tone="accent" onPress={()=>lab.create({format:hex?'json':'hex',version:source.version,text:output},undefined,undefined,true)}><ArrowRightLeft size={14}/>{t('lab:derive',{format:hex?'JSON':'HEX'})}</Button>}
      </div>
      {current&&inspection.frames.length>1&&<PacketStrip inspection={inspection} issues={issues} lines={lines} frameLines={frameLines}
       frame={frame<inspection.frames.length?frame:0} pick={index=>{
        showFrame(index,true);setField(undefined);setCursor(undefined);setView('wire');setTool('trace');
       }}/>}
      {!current?<InlineAlert status="warning" title={t('lab:stale')}/>:
       issue?<InlineAlert status="warning" title={[
        badPart&&t('lab:partHint',badPart),frameLines[issue.frame]&&t('lab:line',{line:frameLines[issue.frame]}),
        t('diagnostics:categories.invalidChecksum'),t('codec:diagnose.xor',{received:byte(issue.received),expected:byte(issue.expected)}),
       ].filter(Boolean).join(' · ')} actions={<Button variant="secondary" tone="accent" onPress={()=>{
        showFrame(issue.frame);setView('wire');setTool('trace');setCursor(undefined);
        setField(inspection.fields.find(f=>f.path==='frames['+issue.frame+'].checksum'));
       }}>{t('lab:locateChecksum')}</Button>}>
        {t('lab:checksumPreview',{n:issues?.length})}{inspection.error&&' · '+lab.failure(inspection.error)}
       </InlineAlert>:
       packet?<InlineAlert status="accent" title={t('lab:fragment',packet)}/>:
       !result?.derived&&<InlineAlert status="warning" title={t('lab:lossy')}>{inspection.error&&lab.failure(inspection.error)}</InlineAlert>}
      {tool==='trace'?current&&<CodecTrace link={link} edit={packet||issue?undefined:setEditing} cursor={cursor} setCursor={setCursor} inspection={inspection} frame={frame<inspection.frames.length?frame:0} view={packet&&view==='reassembled'?'wire':view} selected={field} onFrame={showFrame} onView={setView} onSelect={f=>{
        setField(f);
        if(f?.wireRanges.length&&!f.wireRanges.some(m=>m.frame===frame))showFrame(f.wireRanges[0].frame);
       }}/>:
       <CodeEditor readOnly fill stateId={tool} language={tool==='message'?'json':'hex'} label={t(tool==='message'?'codec:message':'codec:rawFrames')} value={text}/>}
      </>}
     </ProjectToolTabs>}
 </>;
}
