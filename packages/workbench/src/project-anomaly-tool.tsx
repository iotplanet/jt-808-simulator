import {AnalyzePacketButton} from './packet-analysis';
import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
import {Alert} from '@heroui/react/alert';
import {InlineAlert} from './inline-alert';
import {useViewState} from './view-state';
import {useEffect,useRef,useState} from 'react';
import {Chip} from '@heroui/react/chip';
import type {AnomalyBody,PacketCursor,ProjectTerminal} from './contracts';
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
 useWorkbenchTranslation();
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
 // The preview may be clipped. Only use the original event and its own run's terminal edition.
 const terminalId=packet?.hasWire&&selected?.taskId===runId?selected.terminalId:null;
 const [terminal,setTerminal]=useState<ProjectTerminal>();
 useEffect(()=>{
  if(!terminalId)return;
  let active=true;
  void adapter.call('runTerminals',{runId,query:{offset:0,limit:1,selectedId:terminalId}})
   .then(({selected})=>{if(active&&selected?.id===terminalId)setTerminal(selected);})
   .catch(e=>{if(active)error.current(e);});
  return()=>{active=false;};
 },[adapter,runId,terminalId]);
 const [eventPage,setEventPage]=useViewState('eventPage',0);

 const eventDetail=selected&&<div className="monitor-step-detail"><div className="monitor-data-heading"><h3>{t('monitor:anomaly.selected')}</h3><StatusChip value={selected.direction}/><span className="hint">{recordingTime(selected.timestamp)}</span>
    {packet&&terminal&&terminal.id===terminalId&&<AnalyzePacketButton entry={selected} packet={packet} version={terminal.version} phoneNumber={terminal.phoneNumber}/>}
   </div>
    {packet?.omitted&&<InlineAlert status="default" className="monitor-data-notice" title={t('monitor:anomaly.omitted')}>{t('monitor:anomaly.omittedHint')}</InlineAlert>}
    {packet?.error&&<InlineAlert status="warning" title={t('monitor:anomaly.decode')}>{packet.error}</InlineAlert>}
    {packet?.frames.slice(0,4).map((frame,i)=><div className="monitor-wire" key={i}><span className="hint">{t('monitor:anomaly.frame',{index:i+1})}</span><code>{frame.slice(0,4096)}{frame.length>4096?t('monitor:anomaly.fullBytes'):''}</code></div>)}
    {!!packet&&packet.frames.length>4&&<p className="hint">{t('monitor:anomaly.moreFrames',{count:packet.frames.length-4})}</p>}
    <div className="monitor-data-columns"><section><h4>{t('monitor:anomaly.header')}</h4><ValueDetails value={packet?.header}/></section><section><h4>{selected.direction==='state'?t('monitor:anomaly.state'):t('monitor:anomaly.content')}</h4><ValueDetails value={packet?.body??record(selected.detail)}/></section></div>
   </div>;
 const contextDetail=<>  {selection&&!body&&(failed?<InlineAlert status="danger" role="alert" title={t('monitor:anomaly.failed')} actions={<Button tone="accent" onPress={()=>setSelection(previous=>previous?{...previous,revision:previous.revision+1}:previous)}>{t('monitor:anomaly.retry')}</Button>}/>:<Empty>{t('monitor:anomaly.loading')}</Empty>)}
  {body?.state==='gap'&&<Alert status="warning" className="monitor-data-notice" title={body.reason}><Alert.Indicator/><Alert.Content><Alert.Title>{evidenceGap(body.reason)}</Alert.Title><Alert.Description>{t('monitor:anomaly.gapHint')}</Alert.Description></Alert.Content></Alert>}
  {context&&<section className="monitor-data-section"><div className="monitor-data-heading"><h3>{t('monitor:anomaly.context')}</h3><StatusChip presentation={anomalyTitle(context.summary.kind)}/><Chip size="sm" variant="soft" color={context.summary.truncated?'warning':'accent'}>{context.summary.truncated?t('monitor:anomaly.incomplete'):t('monitor:anomaly.retained')}</Chip></div>
   <dl className="monitor-fact-grid"><MonitorFact title={t('monitor:anomaly.occurrences')} tone="danger">{recordingCount(context.summary.occurrences)}</MonitorFact><MonitorFact title={t('monitor:anomaly.retainedEvidence')} tone="accent">{t('monitor:scenario.records',{count:recordingCount(context.summary.retainedEvents)})}</MonitorFact><MonitorFact title={t('monitor:anomaly.missingEvidence')} tone={context.summary.omittedEvents>0?'warning':'success'} hint={t('monitor:anomaly.missingHint')}>{t('monitor:scenario.records',{count:recordingCount(context.summary.omittedEvents)})}</MonitorFact></dl>
   <p className="hint">{t('monitor:anomaly.windowHint')}</p>
   <div className="project-toolbar"><PageNavigation label={t('monitor:anomaly.evidencePages')} page={eventPage} pageCount={Math.ceil(context.events.length/50)} summary={t('monitor:anomaly.evidenceSummary',{count:context.events.length})} onPageChange={setEventPage} previousLabel={t('monitor:anomaly.previousEvidence')} nextLabel={t('monitor:anomaly.nextEvidence')}/></div>
   <ToolTable label={t('monitor:anomaly.events')} columns={[t('monitor:anomaly.time'),t('monitor:anomaly.direction'),t('monitor:anomaly.message'),t('monitor:anomaly.actions')]} rows={context.events.slice(eventPage*50,(eventPage+1)*50).map(event=>({key:event.id,detail:event.id===eventId?eventDetail:undefined,onToggle:()=>setEventId(value=>value===event.id?undefined:event.id),cells:[<time>{recordingTime(event.timestamp)}</time>,<StatusChip value={event.direction}/>,<>{messageLabel(event.messageId)}<small><StatusChip value={event.status}/></small></>,<Button aria-expanded={event.id===eventId} onPress={()=>setEventId(value=>value===event.id?undefined:event.id)}>{event.id===eventId?t('monitor:anomaly.collapseEvent'):t('monitor:anomaly.viewEvent')}</Button>]}))}/>

  </section>}</>;
 return <ToolDataView name={t('monitor:anomaly.name')} raw={<><JsonView stateId="project-anomaly-tool:jsonview:1" label={t('monitor:anomaly.rawList')} value={page}/>{body&&<JsonView stateId="project-anomaly-tool:jsonview:2" label={t('monitor:anomaly.rawSelected')} value={body}/>} {selected&&<JsonView stateId="project-anomaly-tool:jsonview:3" label={t('monitor:anomaly.rawEvent')} value={selected}/>}</>}>
  <p className="hint">{t('monitor:anomaly.listHint')}</p>
  {!page?<Empty>{t('monitor:anomaly.loadingSummary')}</Empty>:page.entries.length?<ToolTable label={t('monitor:anomaly.name')} columns={[t('monitor:anomaly.terminal'),t('monitor:anomaly.reason'),t('monitor:anomaly.range'),t('monitor:anomaly.count'),t('monitor:anomaly.records'),t('monitor:anomaly.actions')]} rows={page.entries.map(anomaly=>({key:anomaly.id,detail:selection?.id===anomaly.id?contextDetail:undefined,onToggle:()=>toggleAnomaly(anomaly.id),cells:[anomaly.terminalId?<Button variant="ghost" onPress={()=>onFocus(anomaly.terminalId!,anomaly.firstAt,anomaly.lastAt)}>{anomaly.terminalId}</Button>:t('monitor:anomaly.project'),<StatusChip presentation={anomalyTitle(anomaly.kind)}/>,<><time>{recordingTime(anomaly.firstAt)}</time><small>{recordingTime(anomaly.lastAt)}</small></>,recordingCount(anomaly.occurrences),<>{t('monitor:scenario.records',{count:recordingCount(anomaly.retainedEvents)})}{anomaly.truncated&&<small><Chip size="sm" variant="soft" color="warning">{t('monitor:anomaly.incomplete')}</Chip></small>}</>,<Button aria-expanded={selection?.id===anomaly.id} onPress={()=>toggleAnomaly(anomaly.id)}>{selection?.id===anomaly.id?t('monitor:anomaly.collapse'):t('monitor:anomaly.view')}</Button>]}))}/>:<Empty>{t('monitor:anomaly.empty')}</Empty>}
  <div className="project-toolbar"><PageNavigation label={t('monitor:anomaly.pages')} page={pagination.page} hasNext={Boolean(page?.next)} summary={<><span>{t('monitor:anomaly.pageSummary',{page:formatNumber(pagination.page+1),count:page?.entries.length??'—'})}</span><Button isDisabled={!before} onPress={pagination.reset}>{t('monitor:anomaly.latest')}</Button></>} onPageChange={next=>pagination.change(next,page?.next)} previousLabel={t('monitor:anomaly.newer')} nextLabel={t('monitor:anomaly.older')}/></div>
  {page?.gaps.map((gap,i)=><InlineAlert status="warning" className="monitor-data-notice" key={`${gap.reason}-${i}`} title={evidenceGap(gap.reason)}>{recordingTime(gap.firstAt)} ～ {recordingTime(gap.lastAt)}</InlineAlert>)}
  {selection&&!page?.entries.some(anomaly=>anomaly.id===selection.id)&&contextDetail}

 </ToolDataView>;
}
