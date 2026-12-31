import {AnalyzePacketButton} from './packet-analysis';
import {DiagnosticDetails} from './diagnostic-details';
import {HostError,hostError,type SimulatorError} from './contracts';
import {useWorkbenchTranslation} from './localization-react';
import {formatCount,formatNumber,translate as t} from './localization.ts';
import {useViewState,ViewStateScope,useViewRef} from './view-state';
import {PageNavigation} from './page-navigation';
import {formatDateTime} from './display-time';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Card} from '@heroui/react/card';
import {SearchField} from '@heroui/react/search-field';
import {Tabs} from '@heroui/react/tabs';
import {Button,Link,Select,SelectOption} from './ui';
import {memo,useCallback,useEffect,useMemo,useRef} from "react";
import {ArrowDownLeft,ArrowUpRight,Pause,Play} from "lucide-react";
import type {Edition,HostAdapter,TaskSummary,TimelineEntry,WorkspaceSnapshot} from "./contracts";
import {Empty,JsonView} from "./components";
import {CodeEditor} from "./code-editor";
import {messageLabel,object,packetContent,terminalTraffic} from "./terminal-traffic";

export const terminalStates:Record<string,string>={get prepared(){return t('monitor:terminal.prepared');},get connecting(){return t('monitor:terminal.connecting');},get endpointReady(){return t('monitor:terminal.endpointReady');},get registering(){return t('monitor:terminal.registering');},get registered(){return t('monitor:terminal.registered');},get authenticating(){return t('monitor:terminal.authenticating');},get online(){return t('monitor:terminal.online');},get reconnecting(){return t('monitor:terminal.reconnecting');},get waitingReconnect(){return t('monitor:terminal.reconnecting');},get stopping(){return t('monitor:terminal.stopping');},get stopped(){return t('monitor:terminal.stopped');},get failed(){return t('monitor:terminal.failed');},get connected(){return t('monitor:terminal.connected');},get ready(){return t('monitor:terminal.endpointReady');}};
const pageSize=20;

type Packet=ReturnType<typeof packetContent>;
type PacketResult={id:string;packet?:Packet;error?:SimulatorError};

// One request sequence at a time. A burst of updates coalesces into the newest selection.
function usePacket(adapter:HostAdapter,entry:TimelineEntry|undefined,version:Edition) {
  const desired=useRef(entry);desired.current=entry;
  const [result,setResult]=useViewState<PacketResult|undefined>('packetResult',undefined,'data');const pump=useRef<()=>void>(()=>{});
  useEffect(()=>{
    let alive=true;let loading=false;let completed:string|undefined;
    async function load() {
      if(loading||!alive)return;loading=true;
      try {
        while(alive&&desired.current&&desired.current.id!==completed) {
          const selected=desired.current;let next:PacketResult;
          try {
            const full=await adapter.call("event",{eventId:selected.id});
            if(full.id!==selected.id||full.taskId!==selected.taskId||full.terminalId!==selected.terminalId||full.source!=="terminal")throw new HostError({category:'configuration',code:'packet.terminalMismatch',message:'Packet does not belong to the selected terminal.'});
            const packet=packetContent(full);
            if(alive&&desired.current?.id===selected.id&&full.direction==="send"&&packet.hasWire) {
              try {
                const decoded=await adapter.call("codecDecode",{hex:packet.frames.join("\n"),version});
                packet.header=decoded.header;packet.body=decoded.body;packet.error=decoded.error?.message;packet.diagnostic=decoded.error??undefined;
              }catch(error){packet.diagnostic=hostError(error).detail;packet.error=packet.diagnostic.message;}
            }
            next={id:selected.id,packet};
          }catch(error){next={id:selected.id,error:hostError(error).detail};}
          completed=selected.id;
          if(alive&&desired.current?.id===selected.id)setResult(next);
        }
      }finally{loading=false;}
    }
    pump.current=()=>{void load();};pump.current();
    return()=>{alive=false;pump.current=()=>{};};
  },[adapter,version]);
  useEffect(()=>{pump.current();},[entry?.id]);
  return result?.id===entry?.id?result:undefined;
}

export function PacketDetails({adapter,entry,version,phoneNumber}:{adapter:HostAdapter;entry?:TimelineEntry;version:Edition;phoneNumber?:string}) {
 useWorkbenchTranslation();
  const result=usePacket(adapter,entry,version);
  const [view,setView]=useViewState<'body'|'hex'|'header'>('packetDetailView','body');
  return <section className="terminal-packet-detail" aria-label={t('monitor:packet.current')}>
    <header className="monitor-section-heading"><h3>{t('monitor:packet.title')}</h3>{entry&&<span className="mono">{messageLabel(entry.messageId)}</span>}</header>
    <div className="packet-detail-content">
      {!entry?<Empty>{t('monitor:packet.waiting')}</Empty>:!result?<p className="hint" role="status">{t('monitor:packet.loading')}</p>:result.error?<div role="status"><p>{t('monitor:packet.readFailed')}</p><DiagnosticDetails error={result.error} stateId="packet-read-diagnostic"/></div>:result.packet&&<Tabs className="packet-detail-tabs" selectedKey={view} onSelectionChange={key=>setView(key as typeof view)}>
        <div className="packet-detail-toolbar"><Tabs.ListContainer><Tabs.List aria-label={t('monitor:packet.contents')}><Tabs.Tab id="body"><Tabs.Indicator/>{t('monitor:packet.body')}</Tabs.Tab><Tabs.Tab id="hex"><Tabs.Separator/><Tabs.Indicator/>{t('monitor:packet.hex')}</Tabs.Tab><Tabs.Tab id="header"><Tabs.Separator/><Tabs.Indicator/>{t('monitor:packet.header')}</Tabs.Tab></Tabs.List></Tabs.ListContainer>
         <div className="packet-context"><span className={entry.direction==="send"?"send":"receive"}>{entry.direction==="send"?t('monitor:packet.toServer'):t('monitor:packet.toTerminal')}</span><time dateTime={entry.timestamp} title={formatDateTime(entry.timestamp)}>{formatDateTime(entry.timestamp)}</time>{result.packet.serial!==undefined&&<span>{t('monitor:packet.serial',{serial:result.packet.serial})}</span>}{!result.packet.omitted&&<span>{t('monitor:packet.frames',{count:result.packet.frames.length})}</span>}</div>
         {phoneNumber&&<AnalyzePacketButton {...{entry,version,phoneNumber}} packet={result.packet}/>}
        </div>
        {result.packet.error&&<div className="warning packet-detail-notice"><DiagnosticDetails error={result.packet.diagnostic??{category:'decoding',message:result.packet.error}} stateId="packet-decode-diagnostic"/></div>}
        <Tabs.Panel id="body" className="packet-detail-panel">{view==='body'&&(result.packet.body!==null?<JsonView stateId="workspace-terminal-monitor:jsonview:1" label={t('monitor:packet.bodyLabel')} value={result.packet.body} fill/>:<p className="hint">{result.packet.omitted?t('monitor:packet.omitted'):t('monitor:packet.noBody')}</p>)}</Tabs.Panel>
        <Tabs.Panel id="hex" className="packet-detail-panel">{view==='hex'&&(result.packet.omitted?<p className="warning">{t('monitor:packet.omitted')}</p>:result.packet.frames.length?<CodeEditor stateId="workspace-terminal-monitor:codeeditor:2" label={t('monitor:packet.hexLabel')} language="hex" value={result.packet.frames.join("\n")} readOnly fill/>:<p className="hint">{t('monitor:packet.noBytes')}</p>)}</Tabs.Panel>
        <Tabs.Panel id="header" className="packet-detail-panel">{view==='header'&&(result.packet.header!==null?<JsonView stateId="workspace-terminal-monitor:jsonview:3" label={t('monitor:packet.headerLabel')} value={result.packet.header} fill/>:<p className="hint">{t('monitor:packet.noHeader')}</p>)}</Tabs.Panel>
      </Tabs>}
    </div>
  </section>;
}

function TerminalPackets({adapter,taskId,terminal,events,dropped}:{adapter:HostAdapter;taskId:string;terminal:Record<string,any>;events:TimelineEntry[];dropped:number}) {
 useWorkbenchTranslation();
  const [paused,setPaused]=useViewState<TimelineEntry[]>('packets.paused');const [direction,setDirection]=useViewState('packets.direction',"all");const [page,setPage]=useViewState('page',0);const [pinned,setPinned]=useViewState<TimelineEntry>('packets.pinned');
  const retained=terminalTraffic(paused??events,taskId,terminal.id);
  const packets=direction==="all"?retained:retained.filter(entry=>entry.direction===direction);
  const currentPage=Math.min(page,Math.max(0,Math.ceil(packets.length/30)-1));
  const selected=pinned??packets[0];
  return <section className="terminal-packets" aria-label={t('monitor:traffic.realtime')}>
    <header className="selected-terminal-heading monitor-pane-heading"><div><h2 className="mono">{terminal.phoneNumber}</h2><span>JT/T 808 · {terminal.version}<Chip size="sm" variant="soft" color={terminal.state==="online"?"success":"default"}>{terminalStates[terminal.state]??terminal.state}</Chip></span></div><span className={`live-indicator ${paused?"warning":"success"}`}>{paused?t('monitor:legacy.paused'):t('monitor:legacy.live')}</span></header>
    <div className="packet-toolbar monitor-pane-toolbar"><Select aria-label={t('monitor:traffic.direction')} value={direction} onValueChange={value=>{setDirection(value);setPage(0);setPinned(undefined);}}><SelectOption value="all">{t('monitor:traffic.all')}</SelectOption><SelectOption value="send">{t('monitor:traffic.onlySend')}</SelectOption><SelectOption value="receive">{t('monitor:traffic.onlyReceive')}</SelectOption></Select><Button size="sm" variant="ghost" tone={paused?"success":"warning"} onPress={()=>{setPaused(paused?undefined:events);setPage(0);}}>{paused?<Play size={12}/>:<Pause size={12}/>} {paused?t('monitor:traffic.resume'):t('monitor:traffic.pause')}</Button><Button size="sm" variant="ghost" isDisabled={!pinned&&currentPage===0&&!paused} onPress={()=>{setPinned(undefined);setPage(0);setPaused(undefined);}}>{t('monitor:traffic.follow')}</Button></div>
    <Table variant="primary" className="wb-table monitor-table terminal-packet-list" role="region" aria-label={t('monitor:traffic.list')}>
      <Table.ScrollContainer className="monitor-table-scroll"><Table.Content aria-label={t('monitor:traffic.packets')} selectionMode="single" selectionBehavior="replace" selectedKeys={selected?new Set([selected.id]):new Set()} onSelectionChange={keys=>{if(keys!=="all"){const key=[...keys][0];const entry=packets.find(packet=>packet.id===key);if(entry)setPinned(entry);}}}>
        <Table.Header><Table.Column id="time" isRowHeader>{t('monitor:traffic.time')}</Table.Column><Table.Column id="direction">{t('monitor:traffic.directionColumn')}</Table.Column><Table.Column id="message">{t('monitor:traffic.message')}</Table.Column><Table.Column id="status">{t('monitor:traffic.status')}</Table.Column></Table.Header>
        <Table.Body renderEmptyState={()=><Empty>{t('monitor:legacy.noPackets')}</Empty>}>
          {packets.slice(currentPage*30,currentPage*30+30).map(entry=><Table.Row key={entry.id} id={entry.id}>
            <Table.Cell className="mono monitor-time-cell"><time dateTime={entry.timestamp} title={formatDateTime(entry.timestamp)}>{formatDateTime(entry.timestamp)}</time></Table.Cell>
            <Table.Cell><span className={`monitor-direction ${entry.direction==="send"?"send":"receive"}`}>{entry.direction==="send"?<ArrowUpRight size={12}/>:<ArrowDownLeft size={12}/>} {entry.direction==="send"?t('monitor:traffic.send'):t('monitor:traffic.receive')}</span></Table.Cell>
            <Table.Cell><Link className="packet-select monitor-message" aria-label={t('monitor:traffic.view',{id:entry.id})} onPress={()=>setPinned(entry)}><span title={messageLabel(entry.messageId)}>{messageLabel(entry.messageId)}</span></Link></Table.Cell>
            <Table.Cell><Chip size="sm" variant="soft">{entry.status==="sent"?t('monitor:traffic.sent'):entry.status==="received"?t('monitor:traffic.received'):entry.status}</Chip></Table.Cell>
          </Table.Row>)}
        </Table.Body>
      </Table.Content></Table.ScrollContainer>
      <Table.Footer className="monitor-table-footer"><span className="hint">{t('monitor:legacy.retained',{mode:pinned?t('monitor:legacy.pinned'):t('monitor:legacy.following'),count:packets.length})}</span><PageNavigation label={t('monitor:legacy.pages')} compact page={currentPage} pageCount={Math.ceil(packets.length/30)} onPageChange={setPage} previousLabel={t('monitor:legacy.previous')} nextLabel={t('monitor:legacy.next')}/></Table.Footer>
    </Table>
    <PacketDetails adapter={adapter} entry={selected} version={terminal.version}/>
    <div className="monitor-retention">{t('monitor:legacy.retention')}</div>
  </section>;
}

export function TerminalMonitor({adapter,task,snapshot,onTerminalSelect,focusTerminalId,focusRevision}:{adapter:HostAdapter;task:TaskSummary;snapshot?:WorkspaceSnapshot;onTerminalSelect?:(id:string)=>void;focusTerminalId?:string;focusRevision?:number}) {
 const {language}=useWorkbenchTranslation();
  const [page,setPage]=useViewState('terminalPage',0);const [query,setQuery]=useViewState('terminalQuery',"");const [terminalId,setTerminalId]=useViewState<string>('tableTerminalId');
  const focusSeen=useViewRef('focusSeen','');
  useEffect(()=>{const key=`${focusTerminalId}:${focusRevision}`;if(focusTerminalId&&focusSeen.current!==key){focusSeen.current=key;setTerminalId(focusTerminalId);setQuery('');setPage(0);}},[focusTerminalId,focusRevision]);
  const value=object(task.snapshot);const traffic=object(object(object(value.metrics).total).traffic);
  const all:Record<string,any>[]=Array.isArray(value.terminals)?value.terminals:[];
  const terminals=useMemo(()=>{const search=query.toLowerCase();return all.filter(terminal=>`${terminal.id} ${terminal.phoneNumber} ${terminal.version} ${terminal.state} ${terminalStates[terminal.state]??""}`.toLowerCase().includes(search));},[all,query,language]);
  const chooseTerminal=useCallback((id:string)=>{setTerminalId(id);onTerminalSelect?.(id);},[onTerminalSelect]);
  const changeQuery=useCallback((text:string)=>{setQuery(text);setPage(0);},[]);
  const selected=terminals.find(terminal=>terminal.id===terminalId)??terminals[0];
  useEffect(()=>{if(selected?.id)onTerminalSelect?.(selected.id);},[selected?.id,onTerminalSelect]);
  const currentPage=Math.min(page,Math.max(0,Math.ceil(terminals.length/pageSize)-1));
  const online=all.filter(terminal=>terminal.state==='online').length;
  const metrics=[
    {label:t('monitor:run.online'),count:online,unit:t('monitor:legacy.terminalsUnit'),tag:task.state==='running'?t('monitor:run.live'):t('monitor:legacy.snapshot'),danger:false,description:t('monitor:legacy.created',{created:formatNumber(all.length),online:formatNumber(online)})},
    {label:t('monitor:run.successful'),count:traffic.successfulOperations,unit:t('monitor:legacy.operationsUnit'),tag:t('monitor:run.cumulative'),danger:false,description:t('monitor:legacy.success')},
    {label:t('monitor:metrics.confirmed'),count:traffic.confirmedPositionPoints,unit:t('monitor:legacy.pointsUnit'),tag:t('monitor:run.cumulative'),danger:false,description:t('monitor:legacy.positions')},
    {label:t('monitor:run.failed'),count:traffic.failedOperations,unit:t('monitor:legacy.operationsUnit'),tag:t('monitor:run.cumulative'),danger:Number(traffic.failedOperations)>0,description:t('monitor:legacy.failures')},
  ];
  return <div className="terminal-monitor">
    <div className="run-metrics" role="group" aria-label={t('monitor:run.metrics')}>{metrics.map(({label,count,unit,tag,danger,description})=>{const formatted=formatCount(count)??'—';return <Card className="run-metric-card" key={label} role="group" aria-label={label} title={description}>
      <Card.Header><span className="run-metric-label">{label}</span></Card.Header>
      <Card.Content className="run-metric-content"><div className="run-metric-number"><strong className={`run-metric-value ${formatted.length>10?'run-metric-value-long':''} ${danger?'failure':''}`}>{formatted}</strong><span className="run-metric-unit">{unit}</span></div><Chip size="sm" variant="soft" color={danger?'danger':tag===t('monitor:run.live')?'success':'default'}>{tag}</Chip></Card.Content>
    </Card>;})}</div>
    <div className="terminal-monitor-panes"><TerminalStatePane allCount={all.length} terminalCount={task.terminalCount} taskState={task.state} {...{terminals,query,currentPage}} selectedId={selected?.id} onQuery={changeQuery} onSelect={chooseTerminal} onPage={setPage}/>{selected?<ViewStateScope key={`${task.id}:${selected.id}`} name={`terminal:${selected.id}`}><TerminalPackets key={`${task.id}:${selected.id}`} adapter={adapter} taskId={task.id} terminal={selected} events={snapshot?.events??[]} dropped={snapshot?.droppedEvents??0}/></ViewStateScope>:<div className="terminal-packets"><Empty>{t('monitor:legacy.choose')}</Empty></div>}</div>
  </div>;
}


// Packet polling and detail loading must not rebuild the terminal collection.
// Only a terminal snapshot, selection, filter or terminal page affects this pane.
export const TerminalStatePane=memo(function TerminalStatePane({allCount,terminalCount,taskState,terminals,query,currentPage,selectedId,onQuery,onSelect,onPage,compact=false,filteredCount,isLoading=false}:{allCount:number;terminalCount:number;taskState:TaskSummary['state'];terminals:Record<string,any>[];query:string;currentPage:number;selectedId?:string;onQuery:(text:string)=>void;onSelect:(id:string)=>void;onPage:(page:number)=>void;compact?:boolean;filteredCount?:number;isLoading?:boolean}) {
 useWorkbenchTranslation();
 const total=filteredCount??terminals.length;
 const rows=filteredCount===undefined?terminals.slice(currentPage*pageSize,currentPage*pageSize+pageSize):terminals;
  const selection=useMemo(()=>new Set(selectedId?[selectedId]:[]),[selectedId]);
  return <section className="terminal-state-pane" aria-label={t('monitor:terminal.state')}>
      <header className="monitor-section-heading monitor-pane-heading"><div><h2>{t('monitor:terminals.simulated')}</h2><p>{t('monitor:terminal.created',{created:formatNumber(allCount),total:formatNumber(terminalCount)})}</p></div></header>
      <div className="filters monitor-pane-toolbar"><SearchField fullWidth aria-label={t('monitor:terminal.filter')} value={query} onChange={onQuery}><SearchField.Group><SearchField.SearchIcon aria-hidden="true"/><SearchField.Input placeholder={t('monitor:terminal.placeholder')}/><SearchField.ClearButton aria-label={t('monitor:terminal.clear')}/></SearchField.Group></SearchField></div>
      <Table variant="primary" aria-busy={isLoading} className={`wb-table monitor-table terminal-state-table${compact?' is-compact':''}`}>
        <Table.ScrollContainer className="monitor-table-scroll"><Table.Content aria-label={t('monitor:terminal.state')} selectionMode="single" selectionBehavior="replace" selectedKeys={selection} onSelectionChange={keys=>{if(keys!=="all"){const key=[...keys][0];if(key!==undefined)onSelect(String(key));}}}>
          <Table.Header><Table.Column id="terminal" isRowHeader>{t('monitor:terminal.identity')}</Table.Column><Table.Column id="state">{t('monitor:traffic.status')}</Table.Column>{!compact&&<><Table.Column id="pending" className="monitor-count-cell">{t('monitor:terminal.pending')}</Table.Column><Table.Column id="reconnects" className="monitor-count-cell">{t('monitor:terminal.reconnects')}</Table.Column><Table.Column id="error">{t('monitor:terminal.error')}</Table.Column></>}</Table.Header>
          <Table.Body renderEmptyState={()=><Empty>{query?t('monitor:terminal.noMatch'):taskState==="running"?t('monitor:terminal.preparing'):t('monitor:terminal.noState')}</Empty>}>
            {rows.map(terminal=>{const error=object(terminal.error).message??(typeof terminal.error==="string"?terminal.error:"");return <Table.Row key={terminal.id} id={terminal.id}>
              <Table.Cell><div className="terminal-identity" title={terminal.phoneNumber}><Link className="terminal-select mono" aria-label={t('monitor:terminal.view',{number:terminal.phoneNumber})} onPress={()=>onSelect(terminal.id)}>{terminal.phoneNumber}</Link><span className="terminal-edition"><Chip size="sm" variant="soft" color="accent" title={t('monitor:terminal.version',{version:terminal.version})}>{terminal.version}</Chip>{compact&&<>{terminal.pendingRequests>0&&<span>{t('monitor:terminal.pendingCount',{count:terminal.pendingRequests})}</span>}{terminal.reconnectAttempts>0&&<span>{t('monitor:terminal.reconnectCount',{count:terminal.reconnectAttempts})}</span>}{error&&<span className="monitor-error failure" title={error}>{error}</span>}</>}</span></div></Table.Cell>
              <Table.Cell><Chip size="sm" variant="soft" color={terminal.state==="online"?"success":terminal.state==="failed"?"danger":"default"}>{terminalStates[terminal.state]??terminal.state}</Chip></Table.Cell>
              {!compact&&<><Table.Cell className="monitor-count-cell">{formatNumber(terminal.pendingRequests??0)}</Table.Cell><Table.Cell className="monitor-count-cell">{formatNumber(terminal.reconnectAttempts??0)}</Table.Cell><Table.Cell><span className={`monitor-error ${error?"failure":"muted"}`} title={error||t('monitor:terminal.noError')}>{error||"—"}</span></Table.Cell></>}
            </Table.Row>;})}
          </Table.Body>
        </Table.Content></Table.ScrollContainer>
        <Table.Footer className="monitor-table-footer"><span className="hint">{t(total>pageSize?'monitor:terminal.page':'monitor:terminal.count',{count:total,page:formatNumber(currentPage+1)})}</span>{(!compact||total>pageSize)&&<PageNavigation label={t('monitor:terminal.pages')} compact page={currentPage} pageCount={Math.ceil(total/pageSize)} onPageChange={onPage} previousLabel={t('monitor:terminal.previous')} nextLabel={t('monitor:terminal.next')}/>}</Table.Footer>
      </Table>
    </section>;
});
