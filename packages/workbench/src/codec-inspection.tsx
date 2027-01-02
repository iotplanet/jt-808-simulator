import type {PacketLink} from './packet-link';
import {useEffect,useLayoutEffect,useMemo,useState} from 'react';
import {Chip} from '@heroui/react/chip';
import {Drawer} from '@heroui/react/drawer';
import {Table} from '@heroui/react/table';
import {ArrowRight,Binary,BookOpen,X} from 'lucide-react';
import type {Capabilities,CodecInspection,TraceField} from './contracts';
import {Button,Select,SelectOption} from './ui';
import {BitInspector} from './bit-inspector';
import {bitLocation,bitWord,type BitWord,type BitGroup} from './bit-inspector-model';
import {FieldTree} from './field-tree';
import {DataInspector} from './data-inspector';
import {useViewState} from './view-state';
import {buildFieldTree,type FieldNode} from './field-tree-model';
import {InlineAlert} from './inline-alert';
import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {codecTemplate} from './codec-templates';
import {gridSelection,offsetHex,traceGrid} from './hex-grid-model';
import {HexGrid,type Cursor} from './hex-grid';
import './workspace-codec.css';

export const resultTools=[['trace','codec:trace'],['message','codec:messageJson'],['frames','codec:frames']] as const;
export type ResultTool=(typeof resultTools)[number][0];

export function CodecSupportButton({capabilities}:{capabilities?:Capabilities}){
 useWorkbenchTranslation();
 const [support,setSupport]=useState(false);
 return <>
  <Button variant="secondary" onPress={()=>setSupport(true)}><BookOpen size={14}/>{t('codec:supportMatrix')}</Button>
  <Drawer.Backdrop isOpen={support} onOpenChange={setSupport}><Drawer.Content placement="right"><Drawer.Dialog className="codec-support-drawer" aria-label={t('codec:supportMatrix')}><Drawer.Header><div><Drawer.Heading><BookOpen size={17}/>{t('codec:supportMatrix')}</Drawer.Heading><p>{t('codec:supportDescription')}</p></div><Button variant="ghost" isIconOnly aria-label={t('codec:closeSupport')} onPress={()=>setSupport(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body><CodecSupport capabilities={capabilities}/></Drawer.Body></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </>;
}

export function CodecTrace({link,edit,inspection,selected,frame,view,cursor,setCursor,onSelect,onFrame,onView}:{link?:PacketLink;edit?:(word:BitWord)=>void;cursor?:Cursor;setCursor:(cursor:Cursor|undefined)=>void;inspection:CodecInspection;selected?:TraceField;frame:number;view:string;onSelect:(field:TraceField|undefined)=>void;onFrame:(frame:number,revealLine?:boolean)=>void;onView:(view:string)=>void}){
 useWorkbenchTranslation();
 const model=useMemo(()=>traceGrid(inspection,view,frame),[inspection,view,frame]);
 const tree=useMemo(()=>buildFieldTree(inspection,model,view,frame),[inspection,model,view,frame]);
 const active=selected?tree.byField.get(selected):cursor?.branch?tree.nodes.get(cursor.branch):undefined;
 const word=useMemo(()=>bitWord(active,tree,inspection,frame),[active,tree,inspection,frame]);
 const bit=word?.groups.find(group=>group.low===cursor?.bit);
 const gridCursor=useMemo(()=>{
  if(cursor?.branch)return;
  if(!bit||!word)return cursor;
  const target=bitLocation(word.field,bit,inspection.frames,view==='reassembled');
  if(!target||target.frame!==undefined&&target.frame!==frame)return;
  return {head:model.wireIndex(target.start),anchor:model.wireIndex(target.end)-1,exact:true};
 },[cursor,bit,word,inspection,model,frame,view]);
 const [panel,setPanel]=useViewState<'auto'|'fields'|'data'>('hex-panel','auto');
 const showData=panel==='auto'?!!cursor?.exact&&cursor.anchor!==cursor.head:panel==='data';
 const ranges=useMemo(()=>gridSelection(gridCursor,active?.ranges??[]),[gridCursor,active]);
 // Only user selections flow back from CodeMirror. Painting the source
 // changes neither its selection nor the active grid, so it cannot echo.
 useLayoutEffect(()=>{
  if(!link)return;
  link.pick=(index,range,backwards,exact)=>{
   const next=link.project(view,index,range);
   const target=next.frame===frame&&view===next.view?model:traceGrid(inspection,next.view,next.frame);
   const head=backwards?next.start:next.end-1,anchor=backwards?next.end-1:next.start;
   const field=exact?undefined:target.fieldAt(head);
   onSelect(field);
   onFrame(next.frame);
   onView(next.view);
   setCursor({anchor,head,exact:!field});
  };
  return ()=>{link.pick=undefined;};
 },[link,onSelect,onFrame,onView,view,frame,model,inspection,setCursor]);
 useEffect(()=>{
  if(!link)return;
  const spans=()=>ranges.flatMap(range=>link.spans(view,frame,range));
  const fields=gridCursor?.exact?[]:selected?.wireRanges??spans();
  const focus=!gridCursor?[]:gridCursor.exact?spans():
   link.spans(view,frame,{start:gridCursor.head,end:gridCursor.head+1});
  link.highlight(fields,focus);
 },[link,ranges,view,frame,selected,gridCursor]);
 useEffect(()=>()=>link?.highlight([],[]),[link]);
 function pickBit(group:BitGroup){
  if(!word)return;
  const target=bitLocation(word.field,group,inspection.frames,view==='reassembled');
  const child=tree.byField.get(word.field)?.children.find(node=>node.key===group.key);
  onSelect(child?.field??word.field);
  if(target?.frame!==undefined&&target.frame!==frame)onFrame(target.frame);
  setCursor({anchor:0,head:0,exact:false,bit:group.low});
 }
 const index=cursor&&!cursor.branch?cursor.head:active?.ranges[0]?.start;
 const byte=index===undefined?undefined:model.hex.slice(index*2,index*2+2);
 function pick(node:FieldNode){
  if(node.field){setCursor(undefined);onSelect(node.field);return;}
  onSelect(undefined);
  setCursor({anchor:0,head:0,exact:false,branch:node.id});
  if(view!=='reassembled'&&!node.ranges.length&&node.frame!==undefined)onFrame(node.frame);
 }
 function selectView(next:string){
  const branch=active&&!active.field&&active.region==='body'?active.id:undefined;
  if(bit&&word&&(next!=='reassembled'||word.kind!=='properties')){
   const target=bitLocation(word.field,bit,inspection.frames,next==='reassembled');
   if(target?.frame!==undefined)onFrame(target.frame);
   onView(next);
   return;
  }
  setCursor(branch?{anchor:0,head:0,exact:false,branch}:undefined);
  if(next==='reassembled'&&selected?.span.view!=='reassembled')onSelect(undefined);
  if(next!=='reassembled'&&selected?.wireRanges.length&&!selected.wireRanges.some(m=>m.frame===frame))onFrame(selected.wireRanges[0].frame);
  onView(next);
 }
 function selectFrame(index:number){
  setCursor(undefined);
  if(!selected?.wireRanges.some(range=>range.frame===index))onSelect(undefined);
  onFrame(index,true);
 }
 return <div className="codec-trace">
  <HexGrid model={model} sizes={showData} selected={selected} onSelect={onSelect} cursor={gridCursor} branchRanges={cursor?.branch?active?.ranges:undefined} setCursor={next=>{
   if(showData&&next?.exact&&next.head===next.anchor)setPanel('data');
   setCursor(next);
  }} controls={<>
   <Binary size={14}/><Select variant="secondary" aria-label={t('codec:byteView')} value={view} onValueChange={selectView}><SelectOption value="wire">{t('codec:wire')}</SelectOption><SelectOption value="unescaped">{t('codec:unescaped')}</SelectOption>{!inspection.header.packet&&<SelectOption value="reassembled">{t('codec:reassembled')}</SelectOption>}</Select>{inspection.frames.length>1&&<Select variant="secondary" aria-label={t('codec:fragment')} value={frame} disabled={view==='reassembled'} onValueChange={value=>selectFrame(Number(value))}>{inspection.frames.map((_,index)=><SelectOption key={index} value={index}>{t('codec:frameNumber',{index:index+1})}</SelectOption>)}</Select>}
  </>}/>
  <FieldTree tree={tree} active={active} byteSelection={cursor} title={codecTemplate(inspection.header.messageId)?.title??''} onPick={pick} onPanel={setPanel}>
   {showData&&<DataInspector model={model} ranges={ranges} field={gridCursor?.exact?undefined:active}/>}
  </FieldTree>
  {!showData&&(word?<BitInspector key={word.field.path} word={word} edit={edit?()=>edit(word):undefined} selected={bit??word.groups.find(group=>group.key===active?.key)} onPick={pickBit}/>:<footer className="hex-caption">
   {index!==undefined&&byte?<div className="hex-focus">
    <code>0x{offsetHex(index)}</code>
    <span>HEX <b>{byte}</b></span>
    <span>DEC <b>{parseInt(byte,16)}</b></span>
    <span>BIN <code className="hex-bits">{[...parseInt(byte,16).toString(2).padStart(8,'0')].map((bit,i)=>
     <b key={i} data-on={bit==='1'}>{bit}</b>)}</code></span>
   </div>:!active&&t('codec:selectHint')}
   {active?<span><ArrowRight size={12}/><code>{selected?.path??active.path}</code><code title={selected?.rawHex}>{selected?.rawHex}</code></span>:
    index!==undefined&&cursor&&<span><ArrowRight size={12}/>
     {cursor.anchor===index?t('codec:grid.'+model.region(index)):
      <code>0x{offsetHex(Math.min(cursor.anchor,index))} – 0x{offsetHex(Math.max(cursor.anchor,index))}</code>}
     {model.escapeAt(index)}
    </span>}
  </footer>)}
 </div>;
}
function CodecSupport({capabilities}:{capabilities?:Capabilities}){
 useWorkbenchTranslation();
 if(!capabilities)return <InlineAlert status="accent" title={t('codec:waitCapabilities')}>{t('codec:capabilitiesHint')}</InlineAlert>;
 return <><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('codec:supportMatrix')}><Table.Header><Table.Column id="id" isRowHeader>{t('codec:messageId')}</Table.Column><Table.Column id="name">{t('codec:commonMessage')}</Table.Column><Table.Column id="2011">2011</Table.Column><Table.Column id="2013">2013</Table.Column><Table.Column id="2019">2019</Table.Column></Table.Header><Table.Body>{capabilities.messages.map(item=><Table.Row key={item.messageId}><Table.Cell><code className="codec-message-id">0x{item.messageId.toString(16).toUpperCase().padStart(4,'0')}</code></Table.Cell><Table.Cell>{codecTemplate(item.messageId)?.title??item.name}</Table.Cell>{(['2011','2013','2019'] as const).map(edition=><Table.Cell key={edition}><Chip size="sm" variant="soft" color={item.versions.includes(edition)?'success':'default'}>{item.versions.includes(edition)?t('codec:supported'):'—'}</Chip></Table.Cell>)}</Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table><p className="hint">{t('codec:versionHint')}</p></>;
}
