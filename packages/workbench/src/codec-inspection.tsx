import {useLayoutEffect,useRef,useState} from 'react';
import {Chip} from '@heroui/react/chip';
import {Drawer} from '@heroui/react/drawer';
import {Table} from '@heroui/react/table';
import {ArrowRight,Binary,BookOpen,Layers,X} from 'lucide-react';
import type {Capabilities,CodecInspection,TraceField} from './contracts';
import {Button,Select,SelectOption} from './ui';
import {PageNavigation} from './page-navigation';
import {InlineAlert} from './inline-alert';
import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {codecTemplate} from './codec-templates';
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

export function CodecTrace({inspection,selected,frame,view,onSelect,onFrame,onView}:{inspection:CodecInspection;selected?:TraceField;frame:number;view:string;onSelect:(field:TraceField|undefined)=>void;onFrame:(frame:number)=>void;onView:(view:string)=>void}){
 useWorkbenchTranslation();
 const byteRoot=useRef<HTMLDivElement>(null),fieldRoot=useRef<HTMLDivElement>(null);
 const [bytePage,setBytePage]=useState(0),[fieldPage,setFieldPage]=useState(0);
 const currentHex=view==='reassembled'?inspection.bodyHex:view==='unescaped'?inspection.unescapedFrames[frame]:inspection.frames[frame];
 const bytes=currentHex?.match(/../g)??[],wireMap:{start:number;end:number}[]=[],wire=inspection.frames[frame]?.match(/../g)??[];
 for(let index=1;index<wire.length-1;index++){const start=index;if(wire[index]==='7D')index++;wireMap.push({start,end:index+1});}
 const contains=(field:TraceField,index:number)=>view==='reassembled'?field.span.view==='reassembled'&&index>=field.span.range.start&&index<field.span.range.end:field.wireRanges.some(mapping=>mapping.frame===frame&&(view==='wire'?index>=mapping.range.start&&index<mapping.range.end:(wireMap[index]?.start??-1)>=mapping.range.start&&(wireMap[index]?.start??-1)<mapping.range.end));
 // Keep large reassembled payloads out of the DOM while retaining absolute offsets.
 const byteSize=128,fieldSize=128;
 const pages=Math.ceil(bytes.length/byteSize),fieldPages=Math.ceil(inspection.fields.length/fieldSize);
 const byteStart=Math.max(0,Math.min(bytePage,pages-1))*byteSize;
 const fieldStart=Math.max(0,Math.min(fieldPage,fieldPages-1))*fieldSize;
 useLayoutEffect(()=>{
  const mapping=selected?.wireRanges.find(m=>m.frame===frame);
  const index=view==='reassembled'?selected?.span.view==='reassembled'?selected.span.range.start:0
   :view==='unescaped'?wireMap.findIndex(range=>range.start===mapping?.range.start):mapping?.range.start;
  setBytePage(Math.floor(Math.max(0,index??0)/byteSize));
  setFieldPage(Math.floor(Math.max(0,selected?inspection.fields.indexOf(selected):0)/fieldSize));
 },[inspection,selected,view,frame]);
 useLayoutEffect(()=>{
  for(const [element,selector] of [[byteRoot.current,'.highlight'],[fieldRoot.current,'.active']] as const){if(!element)continue;const target=element.querySelector<HTMLElement>(selector);if(!target)continue;const outer=element.getBoundingClientRect(),inner=target.getBoundingClientRect();if(inner.top<outer.top)element.scrollTop-=outer.top-inner.top;else if(inner.bottom>outer.bottom)element.scrollTop+=inner.bottom-outer.bottom;}
 },[selected,frame,view,byteStart,fieldStart]);
 return <div className="codec-trace">
  <div className="codec-byte-inspector"><div className="codec-byte-toolbar"><Binary size={14}/><Select variant="secondary" aria-label={t('codec:byteView')} value={view} onValueChange={onView}><SelectOption value="wire">{t('codec:wire')}</SelectOption><SelectOption value="unescaped">{t('codec:unescaped')}</SelectOption><SelectOption value="reassembled">{t('codec:reassembled')}</SelectOption></Select>{inspection.frames.length>1&&<Select variant="secondary" aria-label={t('codec:fragment')} value={frame} disabled={view==='reassembled'} onValueChange={value=>onFrame(Number(value))}>{inspection.frames.map((_,index)=><SelectOption key={index} value={index}>{t('codec:frameNumber',{index:index+1})}</SelectOption>)}</Select>}</div>
   {pages>1&&<PageNavigation compact label={t('codec:byteMap')} page={byteStart/byteSize} pageCount={pages} onPageChange={page=>{setBytePage(page);byteRoot.current?.scrollTo(0,0);}}/>}
   <div ref={byteRoot} className="hex-grid codec-hex-grid" role="group" aria-label={t('codec:byteMap')}><div className="codec-byte-columns" aria-hidden="true"><span>{t('codec:offset')}</span>{Array.from({length:8},(_,i)=><span key={i}>{i.toString(16).padStart(2,'0').toUpperCase()}</span>)}</div>{Array.from({length:Math.ceil(Math.min(byteSize,bytes.length-byteStart)/8)},(_,row)=>row+byteStart/8).map(row=><div key={row} className="codec-byte-row"><code aria-hidden="true">{(row*8).toString(16).toUpperCase().padStart(4,'0')}</code>{bytes.slice(row*8,row*8+8).map((byte,column)=>{const index=row*8+column,highlight=Boolean(selected&&contains(selected,index));return <Button key={index} variant={highlight?'secondary':'ghost'} tone={highlight?'accent':byte==='7E'?'warning':undefined} size="sm" isIconOnly className={`hex-byte${byte==='7E'?' boundary':''}${highlight?' highlight':''}`} aria-label={t('codec:byteLabel',{index:index,byte:byte})} aria-pressed={highlight} title={t('codec:offsetLabel',{index:index})} onPress={()=>{const matches=inspection.fields.filter(field=>contains(field,index));onSelect(matches.sort((a,b)=>(a.span.range.end-a.span.range.start)-(b.span.range.end-b.span.range.start))[0]);}}>{byte}</Button>;})}</div>)}</div>
  </div>
  <div className="codec-field-inspector"><header><strong><Layers size={14}/>{t('codec:fieldMap')}</strong><span>{t('codec:fieldCount',{count:inspection.fields.length})}</span></header>
   {fieldPages>1&&<PageNavigation compact label={t('codec:fieldMap')} page={fieldStart/fieldSize} pageCount={fieldPages} onPageChange={page=>{setFieldPage(page);fieldRoot.current?.scrollTo(0,0);}}/>}
   <div ref={fieldRoot} className="field-list">{inspection.fields.slice(fieldStart,fieldStart+fieldSize).map((field,index)=><Button key={index} variant={selected?.path===field.path?'secondary':'ghost'} tone={selected?.path===field.path?'accent':undefined} className={`field-row${selected?.path===field.path?' active':''}`} onPress={()=>onSelect(field)}><span className="field-path">{field.path}</span><span className="field-value"><span title={JSON.stringify(field.value)}>{JSON.stringify(field.value)}</span><code>[{field.span.range.start}, {field.span.range.end})</code></span></Button>)}</div></div>
  <footer className="hex-caption">{selected?<><span><ArrowRight size={12}/><code>{selected.path}</code></span><code>{selected.rawHex}</code></>:t('codec:selectHint')}</footer>
 </div>;
}
function CodecSupport({capabilities}:{capabilities?:Capabilities}){
 useWorkbenchTranslation();
 if(!capabilities)return <InlineAlert status="accent" title={t('codec:waitCapabilities')}>{t('codec:capabilitiesHint')}</InlineAlert>;
 return <><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('codec:supportMatrix')}><Table.Header><Table.Column id="id" isRowHeader>{t('codec:messageId')}</Table.Column><Table.Column id="name">{t('codec:commonMessage')}</Table.Column><Table.Column id="2011">2011</Table.Column><Table.Column id="2013">2013</Table.Column><Table.Column id="2019">2019</Table.Column></Table.Header><Table.Body>{capabilities.messages.map(item=><Table.Row key={item.messageId}><Table.Cell><code className="codec-message-id">0x{item.messageId.toString(16).toUpperCase().padStart(4,'0')}</code></Table.Cell><Table.Cell>{codecTemplate(item.messageId)?.title??item.name}</Table.Cell>{(['2011','2013','2019'] as const).map(edition=><Table.Cell key={edition}><Chip size="sm" variant="soft" color={item.versions.includes(edition)?'success':'default'}>{item.versions.includes(edition)?t('codec:supported'):'—'}</Chip></Table.Cell>)}</Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table><p className="hint">{t('codec:versionHint')}</p></>;
}
