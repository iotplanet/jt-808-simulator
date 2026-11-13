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

export const terminalStates:Record<string,string>={prepared:"已准备",connecting:"连接中",endpointReady:"端点就绪",registering:"注册中",registered:"已注册",authenticating:"鉴权中",online:"在线",reconnecting:"等待重连",waitingReconnect:"等待重连",stopping:"停止中",stopped:"已停止",failed:"失败",connected:"已连接",ready:"端点就绪"};
const pageSize=20;
const metricNumber=new Intl.NumberFormat('zh-CN');
type Packet=ReturnType<typeof packetContent>;
type PacketResult={id:string;packet?:Packet;error?:string};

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
            if(full.id!==selected.id||full.taskId!==selected.taskId||full.terminalId!==selected.terminalId||full.source!=="terminal")throw new Error("报文不属于当前终端，请重新选择。");
            const packet=packetContent(full);
            if(alive&&desired.current?.id===selected.id&&full.direction==="send"&&packet.frames.length&&!packet.omitted) {
              try {
                const decoded=await adapter.call("codecDecode",{hex:packet.frames.join("\n"),version});
                packet.header=decoded.header;packet.body=decoded.body;packet.error=decoded.error?.message;
              }catch(error){packet.error=error instanceof Error?error.message:String(error);}
            }
            next={id:selected.id,packet};
          }catch(error){next={id:selected.id,error:`无法读取报文详情（可能已淘汰）：${error instanceof Error?error.message:String(error)}`};}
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

export function PacketDetails({adapter,entry,version}:{adapter:HostAdapter;entry?:TimelineEntry;version:Edition}) {
  const result=usePacket(adapter,entry,version);
  const [view,setView]=useViewState<'body'|'hex'|'header'>('packetDetailView','body');
  return <section className="terminal-packet-detail" aria-label="当前报文详情">
    <header className="monitor-section-heading"><h3>报文详情</h3>{entry&&<span className="mono">{messageLabel(entry.messageId)}</span>}</header>
    <div className="packet-detail-content">
      {!entry?<Empty>等待该终端的收发报文。</Empty>:!result?<p className="hint" role="status">正在读取报文详情…</p>:result.error?<p className="warning" role="status">{result.error}</p>:result.packet&&<Tabs className="packet-detail-tabs" selectedKey={view} onSelectionChange={key=>setView(key as typeof view)}>
        <div className="packet-detail-toolbar"><Tabs.ListContainer><Tabs.List aria-label="报文详情内容"><Tabs.Tab id="body"><Tabs.Indicator/>消息体</Tabs.Tab><Tabs.Tab id="hex"><Tabs.Separator/><Tabs.Indicator/>原始 Hex</Tabs.Tab><Tabs.Tab id="header"><Tabs.Separator/><Tabs.Indicator/>消息头</Tabs.Tab></Tabs.List></Tabs.ListContainer>
         <div className="packet-context"><span className={entry.direction==="send"?"send":"receive"}>{entry.direction==="send"?"终端 → 平台":"平台 → 终端"}</span><time dateTime={entry.timestamp} title={formatDateTime(entry.timestamp)}>{formatDateTime(entry.timestamp)}</time>{result.packet.serial!==undefined&&<span>流水号 {result.packet.serial}</span>}{!result.packet.omitted&&<span>{result.packet.frames.length} 帧</span>}</div>
        </div>
        {result.packet.error&&<p className="warning packet-detail-notice">解析失败：{result.packet.error}</p>}
        <Tabs.Panel id="body" className="packet-detail-panel">{view==='body'&&(result.packet.body!==null?<JsonView label="报文消息体" value={result.packet.body} fill/>:<p className="hint">{result.packet.omitted?'该报文超过详情保留上限，原文已省略。':'没有可用的结构化消息体，可切换到原始 Hex 检查保留的字节。'}</p>)}</Tabs.Panel>
        <Tabs.Panel id="hex" className="packet-detail-panel">{view==='hex'&&(result.packet.omitted?<p className="warning">该报文超过详情保留上限，原文已省略。</p>:result.packet.frames.length?<CodeEditor label="报文原始 Hex" language="hex" value={result.packet.frames.join("\n")} readOnly fill/>:<p className="hint">该事件未保留原始字节。</p>)}</Tabs.Panel>
        <Tabs.Panel id="header" className="packet-detail-panel">{view==='header'&&(result.packet.header!==null?<JsonView label="报文消息头" value={result.packet.header} fill/>:<p className="hint">没有可用的结构化消息头。</p>)}</Tabs.Panel>
      </Tabs>}
    </div>
  </section>;
}

function TerminalPackets({adapter,taskId,terminal,events,dropped}:{adapter:HostAdapter;taskId:string;terminal:Record<string,any>;events:TimelineEntry[];dropped:number}) {
  const [paused,setPaused]=useViewState<TimelineEntry[]>('packets.paused');const [direction,setDirection]=useViewState('packets.direction',"all");const [page,setPage]=useViewState('page',0);const [pinned,setPinned]=useViewState<TimelineEntry>('packets.pinned');
  const retained=terminalTraffic(paused??events,taskId,terminal.id);
  const packets=direction==="all"?retained:retained.filter(entry=>entry.direction===direction);
  const currentPage=Math.min(page,Math.max(0,Math.ceil(packets.length/30)-1));
  const selected=pinned??packets[0];
  return <section className="terminal-packets" aria-label="所选终端实时收发">
    <header className="selected-terminal-heading monitor-pane-heading"><div><h2 className="mono">{terminal.phoneNumber}</h2><span>JT/T 808 · {terminal.version}<Chip size="sm" variant="soft" color={terminal.state==="online"?"success":"default"}>{terminalStates[terminal.state]??terminal.state}</Chip></span></div><span className={`live-indicator ${paused?"warning":"success"}`}>{paused?"显示已暂停":"实时收发"}</span></header>
    <div className="packet-toolbar monitor-pane-toolbar"><Select aria-label="报文方向" value={direction} onValueChange={value=>{setDirection(value);setPage(0);setPinned(undefined);}}><SelectOption value="all">全部收发</SelectOption><SelectOption value="send">仅发送</SelectOption><SelectOption value="receive">仅接收</SelectOption></Select><Button size="sm" variant="ghost" tone={paused?"success":"warning"} onPress={()=>{setPaused(paused?undefined:events);setPage(0);}}>{paused?<Play size={12}/>:<Pause size={12}/>} {paused?"继续实时":"暂停显示"}</Button><Button size="sm" variant="ghost" isDisabled={!pinned&&currentPage===0&&!paused} onPress={()=>{setPinned(undefined);setPage(0);setPaused(undefined);}}>跟随最新</Button></div>
    <Table variant="primary" className="wb-table monitor-table terminal-packet-list" role="region" aria-label="终端收发列表">
      <Table.ScrollContainer className="monitor-table-scroll"><Table.Content aria-label="终端收发报文" selectionMode="single" selectionBehavior="replace" selectedKeys={selected?new Set([selected.id]):new Set()} onSelectionChange={keys=>{if(keys!=="all"){const key=[...keys][0];const entry=packets.find(packet=>packet.id===key);if(entry)setPinned(entry);}}}>
        <Table.Header><Table.Column id="time" isRowHeader>时间</Table.Column><Table.Column id="direction">方向</Table.Column><Table.Column id="message">消息</Table.Column><Table.Column id="status">状态</Table.Column></Table.Header>
        <Table.Body renderEmptyState={()=><Empty>当前保留记录中没有该终端的{direction==="send"?"发送":direction==="receive"?"接收":"收发"}报文。</Empty>}>
          {packets.slice(currentPage*30,currentPage*30+30).map(entry=><Table.Row key={entry.id} id={entry.id}>
            <Table.Cell className="mono monitor-time-cell"><time dateTime={entry.timestamp} title={formatDateTime(entry.timestamp)}>{formatDateTime(entry.timestamp)}</time></Table.Cell>
            <Table.Cell><span className={`monitor-direction ${entry.direction==="send"?"send":"receive"}`}>{entry.direction==="send"?<ArrowUpRight size={12}/>:<ArrowDownLeft size={12}/>} {entry.direction==="send"?"发送":"接收"}</span></Table.Cell>
            <Table.Cell><Link className="packet-select monitor-message" aria-label={`查看报文 ${entry.id}`} onPress={()=>setPinned(entry)}><span title={messageLabel(entry.messageId)}>{messageLabel(entry.messageId)}</span></Link></Table.Cell>
            <Table.Cell><Chip size="sm" variant="soft">{entry.status==="sent"?"已发送":entry.status==="received"?"已接收":entry.status}</Chip></Table.Cell>
          </Table.Row>)}
        </Table.Body>
      </Table.Content></Table.ScrollContainer>
      <Table.Footer className="monitor-table-footer"><span className="hint">{pinned?"已固定所选报文":"跟随最新报文"} · 保留 {packets.length} 条</span><PageNavigation label="终端收发报文分页" compact page={currentPage} pageCount={Math.ceil(packets.length/30)} onPageChange={setPage} previousLabel="上一页报文" nextLabel="下一页报文"/></Table.Footer>
    </Table>
    <PacketDetails adapter={adapter} entry={selected} version={terminal.version}/>
    <div className="monitor-retention">仅显示执行端当前保留的终端收发；{dropped>0?"早期记录已有淘汰。":"历史按上限淘汰。"}{paused?"暂停只冻结此处显示，模拟仍在运行。":"累计指标不受详情淘汰影响。"}</div>
  </section>;
}

export function TerminalMonitor({adapter,task,snapshot,onTerminalSelect,focusTerminalId,focusRevision}:{adapter:HostAdapter;task:TaskSummary;snapshot?:WorkspaceSnapshot;onTerminalSelect?:(id:string)=>void;focusTerminalId?:string;focusRevision?:number}) {
  const [page,setPage]=useViewState('terminalPage',0);const [query,setQuery]=useViewState('terminalQuery',"");const [terminalId,setTerminalId]=useViewState<string>('tableTerminalId');
  const focusSeen=useViewRef('focusSeen','');
  useEffect(()=>{const key=`${focusTerminalId}:${focusRevision}`;if(focusTerminalId&&focusSeen.current!==key){focusSeen.current=key;setTerminalId(focusTerminalId);setQuery('');setPage(0);}},[focusTerminalId,focusRevision]);
  const value=object(task.snapshot);const traffic=object(object(object(value.metrics).total).traffic);
  const all:Record<string,any>[]=Array.isArray(value.terminals)?value.terminals:[];
  const terminals=useMemo(()=>{const search=query.toLowerCase();return all.filter(terminal=>`${terminal.id} ${terminal.phoneNumber} ${terminal.version} ${terminal.state} ${terminalStates[terminal.state]??""}`.toLowerCase().includes(search));},[all,query]);
  const chooseTerminal=useCallback((id:string)=>{setTerminalId(id);onTerminalSelect?.(id);},[onTerminalSelect]);
  const changeQuery=useCallback((text:string)=>{setQuery(text);setPage(0);},[]);
  const selected=terminals.find(terminal=>terminal.id===terminalId)??terminals[0];
  useEffect(()=>{if(selected?.id)onTerminalSelect?.(selected.id);},[selected?.id,onTerminalSelect]);
  const currentPage=Math.min(page,Math.max(0,Math.ceil(terminals.length/pageSize)-1));
  const online=all.filter(terminal=>terminal.state==='online').length;
  const metrics=[
    {label:'在线终端',count:online,unit:'台',tag:task.state==='running'?'实时':'快照',danger:false,description:`已创建 ${metricNumber.format(all.length)} 台，当前在线 ${online} 台。`},
    {label:'成功交互',count:traffic.successfulOperations,unit:'次',tag:'累计',danger:false,description:'本次运行累计已成功完成的交互。'},
    {label:'确认位置点',count:traffic.confirmedPositionPoints,unit:'点',tag:'累计',danger:false,description:'本次运行累计已获平台确认的位置点。'},
    {label:'失败操作',count:traffic.failedOperations,unit:'次',tag:'累计',danger:Number(traffic.failedOperations)>0,description:'本次运行累计失败操作，恢复后仍保留。'},
  ];
  return <div className="terminal-monitor">
    <div className="run-metrics" role="group" aria-label="本次运行指标">{metrics.map(({label,count,unit,tag,danger,description})=>{const formatted=typeof count==='number'?metricNumber.format(count):'—';return <Card className="run-metric-card" key={label} role="group" aria-label={label} title={description}>
      <Card.Header><span className="run-metric-label">{label}</span></Card.Header>
      <Card.Content className="run-metric-content"><div className="run-metric-number"><strong className={`run-metric-value ${formatted.length>10?'run-metric-value-long':''} ${danger?'failure':''}`}>{formatted}</strong><span className="run-metric-unit">{unit}</span></div><Chip size="sm" variant="soft" color={danger?'danger':tag==='实时'?'success':'default'}>{tag}</Chip></Card.Content>
    </Card>;})}</div>
    <div className="terminal-monitor-panes"><TerminalStatePane allCount={all.length} terminalCount={task.terminalCount} taskState={task.state} {...{terminals,query,currentPage}} selectedId={selected?.id} onQuery={changeQuery} onSelect={chooseTerminal} onPage={setPage}/>{selected?<ViewStateScope key={`${task.id}:${selected.id}`} name={`terminal:${selected.id}`}><TerminalPackets key={`${task.id}:${selected.id}`} adapter={adapter} taskId={task.id} terminal={selected} events={snapshot?.events??[]} dropped={snapshot?.droppedEvents??0}/></ViewStateScope>:<div className="terminal-packets"><Empty>终端创建后，点击左侧终端即可查看实时收发。</Empty></div>}</div>
  </div>;
}


// Packet polling and detail loading must not rebuild the terminal collection.
// Only a terminal snapshot, selection, filter or terminal page affects this pane.
export const TerminalStatePane=memo(function TerminalStatePane({allCount,terminalCount,taskState,terminals,query,currentPage,selectedId,onQuery,onSelect,onPage,compact=false}:{allCount:number;terminalCount:number;taskState:TaskSummary['state'];terminals:Record<string,any>[];query:string;currentPage:number;selectedId?:string;onQuery:(text:string)=>void;onSelect:(id:string)=>void;onPage:(page:number)=>void;compact?:boolean}) {
  const selection=useMemo(()=>new Set(selectedId?[selectedId]:[]),[selectedId]);
  return <section className="terminal-state-pane" aria-label="模拟终端状态">
      <header className="monitor-section-heading monitor-pane-heading"><div><h2>模拟终端</h2><p>{allCount} / {terminalCount} 个已创建 · 选择终端查看收发</p></div></header>
      <div className="filters monitor-pane-toolbar"><SearchField fullWidth aria-label="筛选实际终端" value={query} onChange={onQuery}><SearchField.Group><SearchField.SearchIcon aria-hidden="true"/><SearchField.Input placeholder="号码、版本、状态"/><SearchField.ClearButton aria-label="清空终端筛选"/></SearchField.Group></SearchField></div>
      <Table variant="primary" className={`wb-table monitor-table terminal-state-table${compact?' is-compact':''}`}>
        <Table.ScrollContainer className="monitor-table-scroll"><Table.Content aria-label="模拟终端状态" selectionMode="single" selectionBehavior="replace" selectedKeys={selection} onSelectionChange={keys=>{if(keys!=="all"){const key=[...keys][0];if(key!==undefined)onSelect(String(key));}}}>
          <Table.Header><Table.Column id="terminal" isRowHeader>终端号码 / 版本</Table.Column><Table.Column id="state">状态</Table.Column>{!compact&&<><Table.Column id="pending" className="monitor-count-cell">待应答</Table.Column><Table.Column id="reconnects" className="monitor-count-cell">重连</Table.Column><Table.Column id="error">错误</Table.Column></>}</Table.Header>
          <Table.Body renderEmptyState={()=><Empty>{query?"当前筛选没有匹配的终端。":taskState==="running"?"终端正在准备，稍后会显示连接状态。":"此任务没有保留的终端状态。"}</Empty>}>
            {terminals.slice(currentPage*pageSize,currentPage*pageSize+pageSize).map(terminal=>{const error=object(terminal.error).message??(typeof terminal.error==="string"?terminal.error:"");return <Table.Row key={terminal.id} id={terminal.id}>
              <Table.Cell><div className="terminal-identity" title={terminal.phoneNumber}><Link className="terminal-select mono" aria-label={`查看终端 ${terminal.phoneNumber}`} onPress={()=>onSelect(terminal.id)}>{terminal.phoneNumber}</Link><span className="terminal-edition"><Chip size="sm" variant="soft" color="accent" title={`协议版本：JT/T 808-${terminal.version}`}>{terminal.version}</Chip>{compact&&<>{terminal.pendingRequests>0&&<span>待应答 {terminal.pendingRequests}</span>}{terminal.reconnectAttempts>0&&<span>重连 {terminal.reconnectAttempts}</span>}{error&&<span className="monitor-error failure" title={error}>{error}</span>}</>}</span></div></Table.Cell>
              <Table.Cell><Chip size="sm" variant="soft" color={terminal.state==="online"?"success":terminal.state==="failed"?"danger":"default"}>{terminalStates[terminal.state]??terminal.state}</Chip></Table.Cell>
              {!compact&&<><Table.Cell className="monitor-count-cell">{terminal.pendingRequests??0}</Table.Cell><Table.Cell className="monitor-count-cell">{terminal.reconnectAttempts??0}</Table.Cell><Table.Cell><span className={`monitor-error ${error?"failure":"muted"}`} title={error||"无错误"}>{error||"—"}</span></Table.Cell></>}
            </Table.Row>;})}
          </Table.Body>
        </Table.Content></Table.ScrollContainer>
        <Table.Footer className="monitor-table-footer"><span className="hint">{terminals.length} 个终端{terminals.length>pageSize&&` · 第 ${currentPage+1} 页`}</span>{(!compact||terminals.length>pageSize)&&<PageNavigation label="模拟终端分页" compact page={currentPage} pageCount={Math.ceil(terminals.length/pageSize)} onPageChange={onPage} previousLabel="上一页终端" nextLabel="下一页终端"/>}</Table.Footer>
      </Table>
    </section>;
});
