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
const views=[['visual','可视化'],['json','原始 JSON']] as const;
export function ToolDataView({name,children,value,raw,view,onViewChange,context}:{name:string;children:ReactNode;value?:unknown;raw?:ReactNode;view?:DataViewMode;onViewChange?:(mode:DataViewMode)=>void;context?:ReactNode}){
 const [local,setLocal]=useViewState<DataViewMode>('mode','visual');
 const active=view??local;
 return <ProjectToolTabs label={`${name}显示方式`} regionLabel={`${name}视图`} tabs={views} active={active} onSelect={onViewChange??setLocal} className="monitor-data-views" context={context}>
  {active==='json'?raw??<JsonView label={`${name}原始数据`} value={value as Json}/>:children}
 </ProjectToolTabs>;
}
export type FactTone=StatusTone|'time';
export function MonitorFact({title,children,hint,tone='default'}:{title:string;children:ReactNode;hint?:string;tone?:FactTone}){
 const Icon=tone==='success'?CircleCheck:tone==='warning'||tone==='danger'?TriangleAlert:null;
 return <div className="recording-fact" data-tone={tone}><dt>{title}</dt><dd className="recording-fact-value">{tone==='time'?<><Clock3 size={14} aria-hidden="true"/><span>{children}</span></>:<Chip size="md" variant="soft" color={tone}>{Icon&&<Icon size={13} aria-hidden="true"/>}<Chip.Label>{children}</Chip.Label></Chip>}</dd>{hint&&<dd className="hint">{hint}</dd>}</div>;
}
export function StatusChip({value,presentation}:{value?:unknown;presentation?:[string,StatusTone]}){
 const [label,color]=presentation??statusPresentation(value);
 return <Chip size="sm" variant="soft" color={color}>{label}</Chip>;
}
export function ToolTable({label,columns,rows}:{label:string;columns:readonly string[];rows:{key:string;cells:ReactNode[];detail?:ReactNode;onToggle?:()=>void}[]}){
 return <div className="table-scroll monitor-data-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={label} selectionMode="none">
  <Table.Header>{columns.map((column,i)=><Table.Column key={i} id={`column-${i}`} isRowHeader={i===0}>{column}</Table.Column>)}</Table.Header>
  <Table.Body>{rows.flatMap(row=>{
   const cells=row.cells.map((cell,i)=><Table.Cell key={i}>{cell}</Table.Cell>);
   const summary=row.onToggle?<ExpandableTableRow key={row.key} textValue={`${label} ${row.key}`} expanded={Boolean(row.detail)} onToggle={row.onToggle}>{cells}</ExpandableTableRow>:<Table.Row key={row.key}>{cells}</Table.Row>;
   return row.detail?[summary,<Table.Row key={`detail:${row.key}`} className="monitor-data-detail-row" textValue="展开的详情" isDisabled disabledBehavior="selection"><Table.Cell colSpan={columns.length}>{row.detail}</Table.Cell></Table.Row>]:[summary];
  })}</Table.Body>
 </Table.Content></Table.ScrollContainer></Table></div>;
}
const fieldNames:Record<string,string>={connectTimeout:'连接超时',responseTimeout:'应答超时',maxInflightRequests:'最大并发请求',businessRetries:'业务重试次数',reconnectAttempts:'连接重试次数',initialBackoff:'初始重连间隔',maxBackoff:'最长重连间隔',shutdownGrace:'停止宽限时间',maxBodyBytesPerFrame:'每帧正文上限（字节）',maxWireFrameBytes:'线缆帧上限（字节）',maxReassembledBytes:'重组正文上限（字节）',maxReassemblyGroups:'同时重组分组上限',reassemblyTimeout:'分包重组超时',eventRetention:'事件明细上限',failureRetention:'失败样本上限',fixedTime:'固定生成时间',seed:'随机种子',timezone:'时区',type:'消息类型',data:'消息内容',alarm:'报警标志',status:'状态',latitude:'纬度（百万分之一度）',longitude:'经度（百万分之一度）',altitude:'海拔（m）',speed:'速度（0.1 km/h）',direction:'方向（°）',time:'终端时间',year:'年',month:'月',day:'日',hour:'时',minute:'分',second:'秒',extras:'附加信息',kind:'上传类型',records:'位置点',requestId:'请求标识',responseId:'应答标识',messageId:'消息 ID',serialNumber:'流水号',replyMessageId:'应答消息 ID',replySerialNumber:'应答流水号',phoneNumber:'终端号',version:'协议版本',category:'错误类别',message:'说明',path:'字段路径',expected:'预期值',actual:'实际值',result:'结果',error:'错误',stepPath:'步骤路径',stepId:'步骤 ID',source:'来源',terminalId:'终端标识',protocolVersion:'协议版本',remoteAddress:'远端地址',localAddress:'本地地址'};
/** Bounded semantic tree: never mounts code editors or expands unlimited payloads. */
export function ValueDetails({value,depth=0}:{value:unknown;depth?:number}){
 if(value===null||value===undefined)return <span className="hint">未提供</span>;
 if(typeof value!=='object'){
  const text=typeof value==='number'&&Number.isInteger(value)&&!Number.isSafeInteger(value)?'超出安全整数范围，精度可能受限':typeof value==='boolean'?(value?'是':'否'):String(value);
  return <span className="monitor-value">{text.length>500?`${text.slice(0,500)}…（完整内容见原始 JSON）`:text}</span>;
 }
 const keys=Array.isArray(value)?null:Object.keys(record(value));
 const total=keys?.length??(value as unknown[]).length;
 if(!total)return <span className="hint">{Array.isArray(value)?'空列表':'空对象'}</span>;
 if(depth>=3)return <span className="hint">{total} 项内容，完整字段见原始 JSON</span>;
 const items=Array.isArray(value)?value.slice(0,20).map((item,i)=>[String(i+1),item] as const):keys!.slice(0,20).map(key=>[key,record(value)[key]] as const);
 return <dl className="monitor-value-list">{items.map(([key,item])=><div key={key}><dt>{fieldNames[key]??key}</dt><dd>{typeof item==='string'&&(/At$/.test(key)||key==='timestamp'||key==='fixedTime')?formatDateTime(item):<ValueDetails value={item} depth={depth+1}/>}</dd></div>)}{total>20&&<div><dt>其余内容</dt><dd>还有 {total-20} 项，见原始 JSON</dd></div>}</dl>;
}
