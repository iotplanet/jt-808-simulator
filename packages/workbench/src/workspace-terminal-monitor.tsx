import {useEffect,useRef,useState} from "react";
import {Button} from "@heroui/react/button";
import {ArrowDownLeft,ArrowUpRight,ChevronLeft,ChevronRight,Pause,Play,Search} from "lucide-react";
import type {Edition,HostAdapter,TaskSummary,TimelineEntry,WorkspaceSnapshot} from "./contracts";
import {Empty,JsonView,LazyDetails} from "./components";
import {messageLabel,object,packetContent,terminalTraffic} from "./terminal-traffic";

export const terminalStates:Record<string,string>={prepared:"已准备",connecting:"连接中",endpointReady:"端点就绪",registering:"注册中",registered:"已注册",authenticating:"鉴权中",online:"在线",reconnecting:"等待重连",waitingReconnect:"等待重连",stopping:"停止中",stopped:"已停止",failed:"失败",connected:"已连接",ready:"端点就绪"};
const pageSize=20;
type Packet=ReturnType<typeof packetContent>;
type PacketResult={id:string;packet?:Packet;error?:string};

// One request sequence at a time. A burst of updates coalesces into the newest selection.
function usePacket(adapter:HostAdapter,entry:TimelineEntry|undefined,version:Edition) {
  const desired=useRef(entry);desired.current=entry;
  const [result,setResult]=useState<PacketResult>();const pump=useRef<()=>void>(()=>{});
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

function PacketDetails({adapter,entry,version}:{adapter:HostAdapter;entry?:TimelineEntry;version:Edition}) {
  const result=usePacket(adapter,entry,version);
  return <section className="terminal-packet-detail" aria-label="当前报文详情">
    <header className="monitor-section-heading"><h3>报文详情</h3>{entry&&<span className="mono">{messageLabel(entry.messageId)}</span>}</header>
    <div className="packet-detail-content">
      {!entry?<Empty>等待该终端的收发报文。</Empty>:!result?<p className="hint" role="status">正在读取报文详情…</p>:result.error?<p className="warning" role="status">{result.error}</p>:result.packet&&<>
        <div className="packet-context"><span className={entry.direction==="send"?"send":"receive"}>{entry.direction==="send"?"终端 → 平台":"平台 → 终端"}</span><time>{new Date(entry.timestamp).toLocaleTimeString("zh-CN",{hour12:false})}</time>{result.packet.serial!==undefined&&<span>流水号 {result.packet.serial}</span>}{!result.packet.omitted&&<span>{result.packet.frames.length} 帧</span>}</div>
        <h4>原始 Hex</h4>
        {result.packet.omitted?<p className="warning">该报文超过详情保留上限，原文已省略。</p>:result.packet.frames.length?<pre className="packet-wire mono" aria-label="报文原始 Hex">{result.packet.frames.join("\n")}</pre>:<p className="hint">该事件未保留原始字节。</p>}
        {result.packet.error&&<p className="warning">解析失败：{result.packet.error}</p>}
        <h4>消息体</h4>{result.packet.body!==null?<div aria-label="报文解析内容"><JsonView value={result.packet.body}/></div>:<p className="hint">没有可用的结构化消息体。</p>}
        {result.packet.header!==null&&<LazyDetails summary="查看消息头"><JsonView value={result.packet.header}/></LazyDetails>}
      </>}
    </div>
  </section>;
}

function TerminalPackets({adapter,taskId,terminal,events,dropped}:{adapter:HostAdapter;taskId:string;terminal:Record<string,any>;events:TimelineEntry[];dropped:number}) {
  const [paused,setPaused]=useState<TimelineEntry[]>();const [direction,setDirection]=useState("all");const [page,setPage]=useState(0);const [pinned,setPinned]=useState<TimelineEntry>();
  const retained=terminalTraffic(paused??events,taskId,terminal.id);
  const packets=direction==="all"?retained:retained.filter(entry=>entry.direction===direction);
  const currentPage=Math.min(page,Math.max(0,Math.ceil(packets.length/30)-1));
  const selected=pinned??packets[0];
  return <section className="terminal-packets" aria-label="所选终端实时收发">
    <header className="selected-terminal-heading"><div><h2 className="mono">{terminal.phoneNumber}</h2><span>JT/T 808 · {terminal.version}<span className={`tag ${terminal.state==="online"?"success":""}`}>{terminalStates[terminal.state]??terminal.state}</span></span></div><span className={`live-indicator ${paused?"warning":"success"}`}>{paused?"显示已暂停":"实时收发"}</span></header>
    <div className="packet-toolbar"><select aria-label="报文方向" value={direction} onChange={event=>{setDirection(event.target.value);setPage(0);setPinned(undefined);}}><option value="all">全部收发</option><option value="send">仅发送</option><option value="receive">仅接收</option></select><Button size="sm" variant="ghost" onPress={()=>{setPaused(paused?undefined:events);setPage(0);}}>{paused?<Play size={12}/>:<Pause size={12}/>} {paused?"继续实时":"暂停显示"}</Button><Button size="sm" variant="ghost" isDisabled={!pinned&&currentPage===0&&!paused} onPress={()=>{setPinned(undefined);setPage(0);setPaused(undefined);}}>跟随最新</Button></div>
    <div className="terminal-packet-list" role="region" aria-label="终端收发列表"><table><thead><tr><th>时间</th><th>方向</th><th>消息</th><th>状态</th></tr></thead><tbody>{packets.slice(currentPage*30,currentPage*30+30).map(entry=><tr key={entry.id} aria-selected={selected?.id===entry.id} className={selected?.id===entry.id?"selected":""} onClick={()=>setPinned(entry)}><td className="mono">{new Date(entry.timestamp).toLocaleTimeString("zh-CN",{hour12:false})}</td><td className={entry.direction==="send"?"send":"receive"}>{entry.direction==="send"?<ArrowUpRight size={12}/>:<ArrowDownLeft size={12}/>} {entry.direction==="send"?"发送":"接收"}</td><td><button className="packet-select" aria-label={`查看报文 ${entry.id}`} onClick={()=>setPinned(entry)}>{messageLabel(entry.messageId)}</button></td><td>{entry.status==="sent"?"已发送":entry.status==="received"?"已接收":entry.status}</td></tr>)}</tbody></table>{!packets.length&&<Empty>当前保留记录中没有该终端的{direction==="send"?"发送":direction==="receive"?"接收":"收发"}报文。</Empty>}</div>
    <div className="packet-list-footer"><span>{pinned?"已固定所选报文":"跟随最新报文"} · 保留 {packets.length} 条</span><div><Button size="sm" variant="ghost" isIconOnly aria-label="上一页报文" isDisabled={currentPage===0} onPress={()=>setPage(currentPage-1)}><ChevronLeft size={13}/></Button><span>{currentPage+1} / {Math.max(1,Math.ceil(packets.length/30))}</span><Button size="sm" variant="ghost" isIconOnly aria-label="下一页报文" isDisabled={(currentPage+1)*30>=packets.length} onPress={()=>setPage(currentPage+1)}><ChevronRight size={13}/></Button></div></div>
    <PacketDetails adapter={adapter} entry={selected} version={terminal.version}/>
    <div className="monitor-retention">仅显示执行端当前保留的终端收发；{dropped>0?"早期记录已有淘汰。":"历史按上限淘汰。"}{paused?"暂停只冻结此处显示，模拟仍在运行。":"累计指标不受详情淘汰影响。"}</div>
  </section>;
}

export function TerminalMonitor({adapter,task,snapshot}:{adapter:HostAdapter;task:TaskSummary;snapshot?:WorkspaceSnapshot}) {
  const [page,setPage]=useState(0);const [query,setQuery]=useState("");const [terminalId,setTerminalId]=useState<string>();
  const value=object(task.snapshot);const traffic=object(object(object(value.metrics).total).traffic);
  const all:Record<string,any>[]=Array.isArray(value.terminals)?value.terminals:[];
  const terminals=all.filter(terminal=>`${terminal.id} ${terminal.phoneNumber} ${terminal.version} ${terminal.state} ${terminalStates[terminal.state]??""}`.toLowerCase().includes(query.toLowerCase()));
  const selected=terminals.find(terminal=>terminal.id===terminalId)??terminals[0];
  const currentPage=Math.min(page,Math.max(0,Math.ceil(terminals.length/pageSize)-1));
  return <div className="terminal-monitor">
    <div className="metrics-grid run-metrics">{[["在线终端",all.filter(terminal=>terminal.state==="online").length],["成功交互",traffic.successfulOperations],["确认位置点",traffic.confirmedPositionPoints],["失败操作",traffic.failedOperations]].map(([label,count])=><div className="metric-card" key={label}><span className="metric-label">{label}</span><strong className={`metric-value ${label==="失败操作"&&Number(count)>0?"failure":""}`}>{count??"—"}</strong></div>)}</div>
    <div className="terminal-monitor-panes"><section className="terminal-state-pane" aria-label="模拟终端状态">
      <header className="monitor-section-heading"><h2>模拟终端</h2><span>{all.length} / {task.terminalCount} 个已创建</span></header>
      <div className="filters"><Search size={14}/><input aria-label="筛选实际终端" placeholder="号码、版本、状态" value={query} onChange={event=>{setQuery(event.target.value);setPage(0);}}/></div>
      <div className="terminal-state-table table-scroll"><table><thead><tr><th>终端号码 / 版本</th><th>状态</th><th>待应答</th><th>重连</th><th>错误</th></tr></thead><tbody>{terminals.slice(currentPage*pageSize,currentPage*pageSize+pageSize).map(terminal=><tr key={terminal.id} aria-selected={selected?.id===terminal.id} className={selected?.id===terminal.id?"selected":""} onClick={()=>setTerminalId(terminal.id)}><td><button className="terminal-select mono" aria-label={`查看终端 ${terminal.phoneNumber}`} title={terminal.id} onClick={()=>setTerminalId(terminal.id)}>{terminal.phoneNumber}</button><small className="cell-secondary">{terminal.version}</small></td><td><span className={`tag ${terminal.state==="online"?"success":terminal.state==="failed"?"failure":""}`}>{terminalStates[terminal.state]??terminal.state}</span></td><td>{terminal.pendingRequests??0}</td><td>{terminal.reconnectAttempts??0}</td><td className="failure" title={object(terminal.error).message??String(terminal.error??"")}>{object(terminal.error).message??(typeof terminal.error==="string"?terminal.error:"—")}</td></tr>)}</tbody></table>{!terminals.length&&<Empty>{query?"当前筛选没有匹配的终端。":task.state==="running"?"终端正在准备，稍后会显示连接状态。":"此任务没有保留的终端状态。"}</Empty>}</div>
      <div className="table-footer"><span>{terminals.length} 个已创建端点 · 第 {currentPage+1} 页</span><div><Button size="sm" variant="ghost" isDisabled={currentPage===0} onPress={()=>setPage(currentPage-1)}>上一页</Button><Button size="sm" variant="ghost" isDisabled={(currentPage+1)*pageSize>=terminals.length} onPress={()=>setPage(currentPage+1)}>下一页</Button></div></div>
    </section>{selected?<TerminalPackets key={`${task.id}:${selected.id}`} adapter={adapter} taskId={task.id} terminal={selected} events={snapshot?.events??[]} dropped={snapshot?.droppedEvents??0}/>:<div className="terminal-packets"><Empty>终端创建后，点击左侧终端即可查看实时收发。</Empty></div>}</div>
  </div>;
}
