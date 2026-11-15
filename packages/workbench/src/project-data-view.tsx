import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {useViewState} from './view-state';
import {Chip} from '@heroui/react/chip';
import {Table} from '@heroui/react/table';
import {CircleCheck,Clock3,TriangleAlert} from 'lucide-react';
import {type ReactNode} from 'react';
import type {Json} from './contracts';
import {JsonView} from './components';
import {formatDateTime} from './display-time';
import {ProjectToolTabs} from './project-tool-tabs';
import {record,statusPresentation,type StatusTone} from './monitor-presenters';
import {ExpandableTableRow} from './expandable-table-row';

export type DataViewMode='visual'|'json';

export function ToolDataView({name,children,value,raw,view,onViewChange,context}:{name:string;children:ReactNode;value?:unknown;raw?:ReactNode;view?:DataViewMode;onViewChange?:(mode:DataViewMode)=>void;context?:ReactNode}){
 useWorkbenchTranslation();
 const [local,setLocal]=useViewState<DataViewMode>('mode','visual');
 const active=view??local;
 const views=[['visual',t('monitor:data.visual')],['json',t('monitor:data.json')]] as const;
 return <ProjectToolTabs stateId="monitor-data" label={t('monitor:data.display',{name:name})} regionLabel={t('monitor:data.view',{name:name})} tabs={views} active={active} onSelect={onViewChange??setLocal} className="monitor-data-views" context={context}>
  {active==='json'?raw??<JsonView stateId="project-data-view:jsonview:1" label={t('monitor:data.raw',{name:name})} value={value as Json}/>:children}
 </ProjectToolTabs>;
}
export type FactTone=StatusTone|'time';
export function MonitorFact({title,children,hint,tone='default'}:{title:string;children:ReactNode;hint?:string;tone?:FactTone}){
 useWorkbenchTranslation();
 const Icon=tone==='success'?CircleCheck:tone==='warning'||tone==='danger'?TriangleAlert:null;
 return <div className="recording-fact" data-tone={tone}><dt>{title}</dt><dd className="recording-fact-value">{tone==='time'?<><Clock3 size={14} aria-hidden="true"/><span>{children}</span></>:<Chip size="md" variant="soft" color={tone}>{Icon&&<Icon size={13} aria-hidden="true"/>}<Chip.Label>{children}</Chip.Label></Chip>}</dd>{hint&&<dd className="hint">{hint}</dd>}</div>;
}
export function StatusChip({value,presentation}:{value?:unknown;presentation?:[string,StatusTone]}){
 useWorkbenchTranslation();
 const [label,color]=presentation??statusPresentation(value);
 return <Chip size="sm" variant="soft" color={color}>{label}</Chip>;
}
export function ToolTable({label,columns,rows}:{label:string;columns:readonly string[];rows:{key:string;cells:ReactNode[];detail?:ReactNode;onToggle?:()=>void}[]}){
 useWorkbenchTranslation();
 return <div className="table-scroll monitor-data-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={label} selectionMode="none">
  <Table.Header>{columns.map((column,i)=><Table.Column key={i} id={`column-${i}`} isRowHeader={i===0}>{column}</Table.Column>)}</Table.Header>
  <Table.Body>{rows.flatMap(row=>{
   const cells=row.cells.map((cell,i)=><Table.Cell key={i}>{cell}</Table.Cell>);
   const summary=row.onToggle?<ExpandableTableRow key={row.key} textValue={`${label} ${row.key}`} expanded={Boolean(row.detail)} onToggle={row.onToggle}>{cells}</ExpandableTableRow>:<Table.Row key={row.key}>{cells}</Table.Row>;
   return row.detail?[summary,<Table.Row key={`detail:${row.key}`} className="monitor-data-detail-row" textValue={t('monitor:data.expanded')} isDisabled disabledBehavior="selection"><Table.Cell colSpan={columns.length}>{row.detail}</Table.Cell></Table.Row>]:[summary];
  })}</Table.Body>
 </Table.Content></Table.ScrollContainer></Table></div>;
}
const fieldNames:Record<string,string>={get connectTimeout(){return t('monitor:fields.connectTimeout');},get responseTimeout(){return t('monitor:fields.responseTimeout');},get maxInflightRequests(){return t('monitor:fields.maxInflightRequests');},get businessRetries(){return t('monitor:fields.businessRetries');},get reconnectAttempts(){return t('monitor:fields.reconnectAttempts');},get initialBackoff(){return t('monitor:fields.initialBackoff');},get maxBackoff(){return t('monitor:fields.maxBackoff');},get shutdownGrace(){return t('monitor:fields.shutdownGrace');},get maxBodyBytesPerFrame(){return t('monitor:fields.maxBodyBytesPerFrame');},get maxWireFrameBytes(){return t('monitor:fields.maxWireFrameBytes');},get maxReassembledBytes(){return t('monitor:fields.maxReassembledBytes');},get maxReassemblyGroups(){return t('monitor:fields.maxReassemblyGroups');},get reassemblyTimeout(){return t('monitor:fields.reassemblyTimeout');},get eventRetention(){return t('monitor:fields.eventRetention');},get failureRetention(){return t('monitor:fields.failureRetention');},get fixedTime(){return t('monitor:fields.fixedTime');},get seed(){return t('monitor:fields.seed');},get timezone(){return t('monitor:fields.timezone');},get type(){return t('monitor:fields.type');},get data(){return t('monitor:fields.data');},get alarm(){return t('monitor:fields.alarm');},get status(){return t('monitor:traffic.status');},get latitude(){return t('monitor:fields.latitude');},get longitude(){return t('monitor:fields.longitude');},get altitude(){return t('monitor:fields.altitude');},get speed(){return t('monitor:fields.speed');},get direction(){return t('monitor:fields.direction');},get time(){return t('monitor:fields.time');},get year(){return t('monitor:fields.year');},get month(){return t('monitor:fields.month');},get day(){return t('monitor:fields.day');},get hour(){return t('monitor:fields.hour');},get minute(){return t('monitor:fields.minute');},get second(){return t('monitor:fields.second');},get extras(){return t('monitor:fields.extras');},get kind(){return t('monitor:fields.kind');},get records(){return t('monitor:fields.records');},get requestId(){return t('monitor:fields.requestId');},get responseId(){return t('monitor:fields.responseId');},get messageId(){return t('monitor:fields.messageId');},get serialNumber(){return t('monitor:fields.serialNumber');},get replyMessageId(){return t('monitor:fields.replyMessageId');},get replySerialNumber(){return t('monitor:fields.replySerialNumber');},get phoneNumber(){return t('monitor:fields.phoneNumber');},get version(){return t('monitor:fields.version');},get category(){return t('monitor:fields.category');},get message(){return t('monitor:fields.message');},get path(){return t('monitor:fields.path');},get expected(){return t('monitor:fields.expected');},get actual(){return t('monitor:fields.actual');},get result(){return t('monitor:fields.result');},get error(){return t('monitor:fields.error');},get stepPath(){return t('monitor:fields.stepPath');},get stepId(){return t('monitor:fields.stepId');},get source(){return t('monitor:fields.source');},get terminalId(){return t('monitor:fields.terminalId');},get protocolVersion(){return t('monitor:fields.version');},get remoteAddress(){return t('monitor:fields.remoteAddress');},get localAddress(){return t('monitor:fields.localAddress');}};
/** Bounded semantic tree: never mounts code editors or expands unlimited payloads. */
export function ValueDetails({value,depth=0}:{value:unknown;depth?:number}){
 useWorkbenchTranslation();
 if(value===null||value===undefined)return <span className="hint">{t('monitor:data.missing')}</span>;
 if(typeof value!=='object'){
  const text=typeof value==='number'&&Number.isInteger(value)&&!Number.isSafeInteger(value)?t('monitor:data.unsafe'):typeof value==='boolean'?(value?t('monitor:data.yes'):t('monitor:data.no')):String(value);
  return <span className="monitor-value">{text.length>500?t('monitor:data.truncated',{text:text.slice(0,500)}):text}</span>;
 }
 const keys=Array.isArray(value)?null:Object.keys(record(value));
 const total=keys?.length??(value as unknown[]).length;
 if(!total)return <span className="hint">{Array.isArray(value)?t('monitor:data.emptyList'):t('monitor:data.emptyObject')}</span>;
 if(depth>=3)return <span className="hint">{t('monitor:data.itemSummary',{count:total})}</span>;
 const items=Array.isArray(value)?value.slice(0,20).map((item,i)=>[String(i+1),item] as const):keys!.slice(0,20).map(key=>[key,record(value)[key]] as const);
 return <dl className="monitor-value-list">{items.map(([key,item])=><div key={key}><dt>{fieldNames[key]??key}</dt><dd>{typeof item==='string'&&(/At$/.test(key)||key==='timestamp'||key==='fixedTime')?formatDateTime(item):<ValueDetails value={item} depth={depth+1}/>}</dd></div>)}{total>20&&<div><dt>{t('monitor:data.more')}</dt><dd>{t('monitor:data.moreSummary',{count:total-20})}</dd></div>}</dl>;
}
