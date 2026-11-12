import {Alert} from '@heroui/react/alert';
import {InlineAlert} from './inline-alert';
import {useViewState} from './view-state';
import {useEffect,useRef,useState} from 'react';
import {Chip} from '@heroui/react/chip';
import type {AnomalyBody,PacketCursor} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button} from './ui';
import {Empty,JsonView} from './components';
import {MonitorFact,StatusChip,ToolDataView,ToolTable,ValueDetails} from './project-data-view';
import {anomalyTitle,evidenceGap,record} from './monitor-presenters';
import {recordingCount,recordingTime} from './recording-status';
import {messageLabel,packetContent} from './terminal-traffic';
import {useProjectPoll} from './project-poll';
import {PageNavigation} from './page-navigation';
import {useCursorPagination} from './use-cursor-pagination';

export function AnomalyTool({adapter,runId,onFocus,onError}:{adapter:ProjectAdapter;runId:string;onFocus:(terminalId:string,first:string,last:string)=>void;onError:(error:unknown)=>void}){
 const pagination=useCursorPagination<PacketCursor>();const before=pagination.before;
 const page=useProjectPoll(()=>adapter.call('runAnomalies',{runId,query:{terminalId:null,from:null,until:null,before,limit:30}}),[adapter,runId,before],onError,3000);
 const [selection,setSelection]=useViewState<{id:string;revision:number}>('selection');
 const [result,setResult]=useViewState<{selection:object;body:AnomalyBody}|undefined>('result',undefined,'data');const [failed,setFailed]=useState(false);
 const body=result?.selection===selection?result?.body:undefined;
 const [eventId,setEventId]=useViewState<string>('eventId');
 const toggleAnomaly=(id:string)=>{setEventId(undefined);setEventPage(0);setSelection(previous=>previous?.id===id?undefined:{id,revision:(previous?.revision??0)+1});};
 const error=useRef(onError);error.current=onError;
 useEffect(()=>{
  let alive=true;setFailed(false);
  if(selection)void adapter.call('runAnomaly',{runId,anomalyId:selection.id}).then(value=>{if(alive)setResult({selection,body:value});}).catch(e=>{if(alive){setFailed(true);error.current(e);}});
  return()=>{alive=false;};
 },[adapter,runId,selection]);
 const context=body?.state==='available'?body.context:undefined;
 const selected=context?.events.find(event=>event.id===eventId);
 const packet=selected?packetContent(selected):undefined;
 const [eventPage,setEventPage]=useViewState('eventPage',0);

 const eventDetail=selected&&<div className="monitor-step-detail"><div className="monitor-data-heading"><h3>所选事件</h3><StatusChip value={selected.direction}/><span className="hint">{recordingTime(selected.timestamp)}</span></div>
    {packet?.omitted&&<InlineAlert status="default" className="monitor-data-notice" title="完整报文正文未保留">此事件保留了摘要，完整报文正文未保留。</InlineAlert>}
    {packet?.error&&<InlineAlert status="warning" title="解码提示">{packet.error}</InlineAlert>}
    {packet?.frames.slice(0,4).map((frame,i)=><div className="monitor-wire" key={i}><span className="hint">原始帧 {i+1}</span><code>{frame.slice(0,4096)}{frame.length>4096?'…（完整字节见原始 JSON）':''}</code></div>)}
    {!!packet&&packet.frames.length>4&&<p className="hint">其余 {packet.frames.length-4} 帧请切换原始 JSON 查看。</p>}
    <div className="monitor-data-columns"><section><h4>消息头</h4><ValueDetails value={packet?.header}/></section><section><h4>{selected.direction==='state'?'状态详情':'消息 / 事件内容'}</h4><ValueDetails value={packet?.body??record(selected.detail)}/></section></div>
   </div>;
 const contextDetail=<>  {selection&&!body&&(failed?<InlineAlert status="danger" role="alert" title="异常证据读取失败。" actions={<Button tone="accent" onPress={()=>setSelection(previous=>previous?{...previous,revision:previous.revision+1}:previous)}>重试读取证据</Button>}/>:<Empty>正在读取异常证据…</Empty>)}
  {body?.state==='gap'&&<Alert status="warning" className="monitor-data-notice" title={body.reason}><Alert.Indicator/><Alert.Content><Alert.Title>{evidenceGap(body.reason)}</Alert.Title><Alert.Description>无法展示该异常的详细前后文；这表示证据不可用，不是一次新的协议错误。</Alert.Description></Alert.Content></Alert>}
  {context&&<section className="monitor-data-section"><div className="monitor-data-heading"><h3>异常前后文</h3><StatusChip presentation={anomalyTitle(context.summary.kind)}/><Chip size="sm" variant="soft" color={context.summary.truncated?'warning':'accent'}>{context.summary.truncated?'上下文不完整':'已保留上下文'}</Chip></div>
   <dl className="monitor-fact-grid"><MonitorFact title="异常发生次数" tone="danger">{recordingCount(context.summary.occurrences)}</MonitorFact><MonitorFact title="已保留证据" tone="accent">{recordingCount(context.summary.retainedEvents)} 条</MonitorFact><MonitorFact title="未保留证据" tone={context.summary.omittedEvents>0?'warning':'success'} hint="证据明细缺失数，不是网络丢包数。">{recordingCount(context.summary.omittedEvents)} 条</MonitorFact></dl>
   <p className="hint">以下为异常窗口中独立保存的事件，按发生顺序展示，每页 50 条；普通报文历史清理后仍可回看已保留的证据。截断也可能因为运行提前结束、后窗尚未收齐。</p>
   <div className="project-toolbar"><PageNavigation label="异常证据分页" page={eventPage} pageCount={Math.ceil(context.events.length/50)} summary={`${context.events.length} 条证据 · 每页 50 条`} onPageChange={setEventPage} previousLabel="上一页证据" nextLabel="下一页证据"/></div>
   <ToolTable label="异常证据事件" columns={['时间（本地）','方向','消息 / 状态','操作']} rows={context.events.slice(eventPage*50,(eventPage+1)*50).map(event=>({key:event.id,detail:event.id===eventId?eventDetail:undefined,onToggle:()=>setEventId(value=>value===event.id?undefined:event.id),cells:[<time>{recordingTime(event.timestamp)}</time>,<StatusChip value={event.direction}/>,<>{messageLabel(event.messageId)}<small><StatusChip value={event.status}/></small></>,<Button aria-expanded={event.id===eventId} onPress={()=>setEventId(value=>value===event.id?undefined:event.id)}>{event.id===eventId?'收起事件':'查看事件'}</Button>]}))}/>

  </section>}</>;
 return <ToolDataView name="异常上下文" raw={<><JsonView label="异常列表原始数据" value={page}/>{body&&<JsonView label="所选异常原始数据" value={body}/>} {selected&&<JsonView label="所选事件原始数据" value={selected}/>}</>}>
  <p className="hint">本次运行的全部终端 · 每页最多 30 项。超时、连接异常和场景失败会触发证据窗口；点击终端可定位上方监控，点击前后文可回看独立保存的证据。</p>
  {!page?<Empty>正在读取异常摘要…</Empty>:page.entries.length?<ToolTable label="异常上下文" columns={['终端','异常原因','首次 / 最近（本地）','发生次数','证据记录','操作']} rows={page.entries.map(anomaly=>({key:anomaly.id,detail:selection?.id===anomaly.id?contextDetail:undefined,onToggle:()=>toggleAnomaly(anomaly.id),cells:[anomaly.terminalId?<Button variant="ghost" onPress={()=>onFocus(anomaly.terminalId!,anomaly.firstAt,anomaly.lastAt)}>{anomaly.terminalId}</Button>:'项目',<StatusChip presentation={anomalyTitle(anomaly.kind)}/>,<><time>{recordingTime(anomaly.firstAt)}</time><small>{recordingTime(anomaly.lastAt)}</small></>,recordingCount(anomaly.occurrences),<>{recordingCount(anomaly.retainedEvents)} 条{anomaly.truncated&&<small><Chip size="sm" variant="soft" color="warning">上下文不完整</Chip></small>}</>,<Button aria-expanded={selection?.id===anomaly.id} onPress={()=>toggleAnomaly(anomaly.id)}>{selection?.id===anomaly.id?'收起前后文':'查看前后文'}</Button>]}))}/>:<Empty>当前页没有异常上下文。</Empty>}
  <div className="project-toolbar"><PageNavigation label="异常上下文分页" page={pagination.page} hasNext={Boolean(page?.next)} summary={<><span>第 {pagination.page+1} 页 · 当前页 {page?.entries.length??'—'} 项</span><Button isDisabled={!before} onPress={pagination.reset}>最新异常</Button></>} onPageChange={next=>pagination.change(next,page?.next)} previousLabel="较新异常" nextLabel="更早异常"/></div>
  {page?.gaps.map((gap,i)=><InlineAlert status="warning" className="monitor-data-notice" key={`${gap.reason}-${i}`} title={evidenceGap(gap.reason)}>{recordingTime(gap.firstAt)} ～ {recordingTime(gap.lastAt)}</InlineAlert>)}
  {selection&&!page?.entries.some(anomaly=>anomaly.id===selection.id)&&contextDetail}

 </ToolDataView>;
}
