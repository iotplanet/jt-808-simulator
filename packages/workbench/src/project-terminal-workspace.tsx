import {lazy,Suspense,useEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {Tabs} from '@heroui/react/tabs';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Skeleton} from '@heroui/react/skeleton';
import {ToggleButton} from '@heroui/react/toggle-button';
import {ToggleButtonGroup} from '@heroui/react/toggle-button-group';
import {Drawer} from '@heroui/react/drawer';
import {ArrowDownLeft,ArrowUpRight,CalendarDays,ChevronsDown,FileCode2,Maximize2,Minimize2,PanelLeft,Pause,Play,Send,X} from 'lucide-react';
import type {Edition,HostAdapter,PacketCursor,ProjectRunMonitor,TimelineEntry} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Link} from './ui';
import {Empty,type Perform} from './components';
import {useViewState,useViewRef,ViewStateScope,ViewScrollBoundary} from './view-state';
import {PacketDetails,TerminalStatePane,terminalStates} from './workspace-terminal-monitor';
import {EditorPaneResize} from './editor-pane-resize';
import {object,messageLabel} from './terminal-traffic';
import {formatDateTime} from './display-time';
import {PageNavigation} from './page-navigation';
import {useCursorPagination} from './use-cursor-pagination';
import {useProjectPoll} from './project-poll';
import {ManualTool} from './project-manual-tool';
import {ScenarioTool} from './project-scenario-tool';
import {MetricTool} from './project-metric-tool';
import {RecordingGaps} from './project-recording';
import type {DataViewMode} from './project-data-view';
import './project-terminal-workspace.css';

const DateTimePicker=lazy(()=>import('./date-time-picker').then(module=>({default:module.DateTimePicker})));
type Terminal=Record<string,any>;
export type MonitorFocus={id:string;from:string;until:string;revision:number};
const mainViews=[['traffic','收发报文'],['scenario','场景执行'],['metrics','指标历史']] as const;
type MainView=(typeof mainViews)[number][0];
type Dock='packet'|'send';
const packetPageSize=30;
const loadingPacketIds=Array.from({length:packetPageSize},(_,index)=>`loading:${index}`);

export function ProjectTerminalWorkspace({adapter,codecAdapter,runId,monitor,focus,perform,onError,onShowRecording}:{adapter:ProjectAdapter;codecAdapter:HostAdapter;runId:string;monitor?:ProjectRunMonitor;focus?:MonitorFocus;perform:Perform;onError:(error:unknown)=>void;onShowRecording:()=>void}){
 const root=useRef<HTMLDivElement>(null),toggle=useRef<HTMLButtonElement>(null);
 const [narrow,setNarrow]=useState(false),[drawer,setDrawer]=useState(false);
 const [navigation,setNavigation]=useViewState('navigation',true),[width,setWidth]=useViewState('navigationWidth',280);
 const [query,setQuery]=useViewState('terminalQuery',''),[page,setPage]=useViewState('terminalPage',0),[terminalId,setTerminalId]=useViewState('terminalId','');
 const focusSeen=useViewRef('focusSeen',0);
 const state=object(monitor?.snapshot),all:Terminal[]=Array.isArray(state.terminals)?state.terminals:[];
 const terminals=useMemo(()=>all.filter(terminal=>`${terminal.id} ${terminal.phoneNumber} ${terminal.version} ${terminal.state} ${terminalStates[terminal.state]??''}`.toLowerCase().includes(query.toLowerCase())),[all,query]);
 const terminal=terminals.find(item=>item.id===terminalId)??terminals[0];
 const currentPage=Math.min(page,Math.max(0,Math.ceil(terminals.length/20)-1));
 useEffect(()=>{const element=root.current;if(!element)return;const observer=new ResizeObserver(()=>setNarrow(element.clientWidth<720));setNarrow(element.clientWidth<720);observer.observe(element);return()=>observer.disconnect();},[]);
 useEffect(()=>{if(!focus||focusSeen.current===focus.revision)return;focusSeen.current=focus.revision;setQuery('');setTerminalId(focus.id);const index=all.findIndex(item=>item.id===focus.id);setPage(Math.max(0,Math.floor(index/20)));},[focus?.revision]);
 const choose=(id:string)=>{setTerminalId(id);if(narrow)setDrawer(false);};
 const nav=<TerminalStatePane compact allCount={all.length} terminalCount={all.length} taskState={monitor?.run.lifecycle==='finished'?'cancelled':'running'} {...{terminals,query,currentPage}} selectedId={terminal?.id} onQuery={text=>{setQuery(text);setPage(0);}} onSelect={choose} onPage={setPage}/>;
 const visible=navigation&&!narrow;
 return <div ref={root} className={`monitor-terminal-workspace${visible?' has-terminal-navigation':''}`} style={{'--terminal-navigation-width':`${width}px`} as CSSProperties}>
  {visible&&<><aside className="monitor-terminal-navigation" aria-label="终端导航"><Button variant="ghost" isIconOnly className="monitor-hide-navigation" aria-label="收起终端列表" onPress={()=>{setNavigation(false);toggle.current?.focus();}}><PanelLeft size={14}/></Button>{nav}</aside><EditorPaneResize label="终端列表宽度" value={width} onChange={setWidth} min={230} max={420} initial={280}/></>}
  <div className="monitor-terminal-main">
   <header className="monitor-terminal-context"><Button ref={toggle} variant={visible?'secondary':'ghost'} isIconOnly aria-label="终端列表" aria-expanded={visible||drawer} title="展开或收起终端列表" onPress={()=>narrow?setDrawer(true):setNavigation(!navigation)}><PanelLeft size={16}/></Button>{terminal?<><h2 className="mono">{terminal.phoneNumber}</h2><span className="hint">JT/T 808 · {terminal.version}</span><Chip size="sm" variant="soft" color={terminal.state==='online'?'success':terminal.state==='failed'?'danger':'default'}>{terminalStates[terminal.state]??terminal.state}</Chip></>:<span className="hint">选择终端查看收发与执行状态</span>}</header>
   {terminal?<ViewStateScope name={`terminal:${terminal.id}`}><TerminalSession {...{adapter,codecAdapter,runId,terminal,perform,onError,onShowRecording}} focus={focus?.id===terminal.id?focus:undefined} canSend={monitor?.run.lifecycle==='running'} persistence={state.packetPersistence}/></ViewStateScope>:<Empty>{query?'当前筛选没有匹配终端。':'终端创建后即可在这里查看实时收发。'}</Empty>}
  </div>
  <Drawer.Backdrop isOpen={narrow&&drawer} onOpenChange={setDrawer}><Drawer.Content placement="left"><Drawer.Dialog className="monitor-navigation-drawer" aria-label="选择模拟终端"><Drawer.Header><Drawer.Heading>模拟终端</Drawer.Heading><Button variant="ghost" isIconOnly aria-label="关闭终端列表" onPress={()=>setDrawer(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>{narrow&&drawer&&nav}</Drawer.Body></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </div>;
}

function TerminalSession({adapter,codecAdapter,runId,terminal,canSend,focus,persistence,perform,onError,onShowRecording}:{adapter:ProjectAdapter;codecAdapter:HostAdapter;runId:string;terminal:Terminal;canSend:boolean;focus?:MonitorFocus;persistence:unknown;perform:Perform;onError:(error:unknown)=>void;onShowRecording:()=>void}){
 const root=useRef<HTMLDivElement>(null),sendButton=useRef<HTMLButtonElement>(null);
 const [active,setActive]=useViewState<MainView>('mainView','traffic');
 const [dock,setDock]=useViewState<Dock|null>('dock',null),[height,setHeight]=useViewState('dockHeight',300),[maximized,setMaximized]=useViewState('dockMaximized',false);
 const [selected,setSelected]=useViewState<TimelineEntry>('selectedPacket');
 const [from,setFrom]=useViewState('from',''),[until,setUntil]=useViewState('until',''),[filters,setFilters]=useViewState('filters',false);
 const [paused,setPaused]=useViewState('paused',false),[direction,setDirection]=useViewState('direction','all');
 const [send,setSend]=useViewState('send','{"type":"heartbeat"}'),[isRaw,setIsRaw]=useViewState('isRaw',false),[sendView,setSendView]=useViewState<DataViewMode>('sendView','visual');
 const pagination=useCursorPagination<PacketCursor>();
 const focusSeen=useViewRef('focusSeen',0);
 useEffect(()=>{if(!focus||focusSeen.current===focus.revision)return;focusSeen.current=focus.revision;setActive('traffic');setDock(null);setMaximized(false);setFrom(focus.from);setUntil(focus.until);setFilters(true);setPaused(false);pagination.reset();},[focus?.revision]);
 const close=()=>{setDock(null);setMaximized(false);sendButton.current?.focus({preventScroll:true});};
 const choosePacket=(entry:TimelineEntry)=>{setSelected(entry);setDock('packet');};
 return <ViewScrollBoundary><div ref={root} className={`monitor-terminal-session${dock?' has-monitor-dock':''}${dock&&maximized?' monitor-dock-maximized':''}`}>
  <div className="monitor-session-actions"><span className="hint">所选终端</span>{selected&&<Button variant={dock==='packet'?'secondary':'ghost'} aria-expanded={dock==='packet'} onPress={()=>dock==='packet'?close():setDock('packet')}><FileCode2 size={14}/>报文详情</Button>}<Button ref={sendButton} tone="accent" variant={dock==='send'?'secondary':'ghost'} aria-expanded={dock==='send'} onPress={()=>dock==='send'?close():setDock('send')}><Send size={14}/>发送报文</Button></div>
  <Tabs className="monitor-main-tabs" variant="secondary" selectedKey={active} onSelectionChange={key=>setActive(key as MainView)}>
   <Tabs.ListContainer><Tabs.List aria-label="所选终端工作区">{mainViews.map(([id,title])=><Tabs.Tab key={id} id={id}><Tabs.Indicator/>{title}</Tabs.Tab>)}</Tabs.List></Tabs.ListContainer>
   <Tabs.Panel id="traffic" className="monitor-main-panel">{active==='traffic'&&!(dock&&maximized)&&<TrafficView {...{adapter,runId,terminal,selected,paused,setPaused,direction,setDirection,from,until,filters,setFilters,pagination,persistence,onError,onShowRecording}} onRange={(start,end)=>{setFrom(start);setUntil(end);pagination.reset();setPaused(false);}} onSelect={choosePacket}/>}</Tabs.Panel>
   <Tabs.Panel id="scenario" className="monitor-main-panel">{active==='scenario'&&!(dock&&maximized)&&<ViewStateScope name="scenario"><ScenarioTool key={terminal.id} {...{adapter,runId,onError}} terminalId={terminal.id}/></ViewStateScope>}</Tabs.Panel>
   <Tabs.Panel id="metrics" className="monitor-main-panel">{active==='metrics'&&!(dock&&maximized)&&<ViewStateScope name="metrics"><MetricTool key={terminal.id} {...{adapter,runId,from,until,onError}} terminalId={terminal.id}/></ViewStateScope>}</Tabs.Panel>
  </Tabs>
  {dock&&<><EditorPaneResize orientation="horizontal" label="终端工具窗高度" value={height} onChange={setHeight} min={180} max={650} initial={300}/><section className="monitor-bottom-dock" aria-label="终端工具窗" style={{height:maximized?'100%':`${height}px`}} onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented&&event.target instanceof HTMLElement&&!event.target.closest('input,textarea,[contenteditable=true]')){event.preventDefault();close();}}}>
   <header className="monitor-dock-heading"><div role="group" aria-label="终端工具选择"><Button variant={dock==='packet'?'secondary':'ghost'} aria-pressed={dock==='packet'} onPress={()=>setDock('packet')}><FileCode2 size={14}/>报文详情</Button><Button variant={dock==='send'?'secondary':'ghost'} aria-pressed={dock==='send'} onPress={()=>setDock('send')}><Send size={14}/>手动发送</Button></div><span className="mono" title={dock==='packet'&&selected?messageLabel(selected.messageId):terminal.phoneNumber}>{dock==='packet'&&selected?messageLabel(selected.messageId):terminal.phoneNumber}</span><Button variant="ghost" isIconOnly aria-label={maximized?'还原终端工具窗':'最大化终端工具窗'} onPress={()=>setMaximized(!maximized)}>{maximized?<Minimize2 size={14}/>:<Maximize2 size={14}/>}</Button><Button variant="ghost" isIconOnly aria-label="关闭终端工具窗" onPress={close}><X size={14}/></Button></header>
   <div className={`monitor-dock-content${dock==='packet'?' is-packet-detail':' is-manual-send'}`}>{dock==='packet'?selected?<PacketDetails key={terminal.id} adapter={codecAdapter} entry={selected} version={terminal.version as Edition}/>:<Empty>点击收发列表中的报文查看原始字节与解析内容。</Empty>:<ViewStateScope name="manual"><ManualTool key={terminal.id} {...{adapter,runId,send,setSend,isRaw,setIsRaw,perform,canSend}} terminalId={terminal.id} version={terminal.version} view={sendView} setView={setSendView}/></ViewStateScope>}</div>
  </section></>}
 </div></ViewScrollBoundary>;
}

function TrafficView({adapter,runId,terminal,selected,paused,setPaused,direction,setDirection,from,until,filters,setFilters,pagination,persistence,onRange,onSelect,onError,onShowRecording}:{adapter:ProjectAdapter;runId:string;terminal:Terminal;selected?:TimelineEntry;paused:boolean;setPaused:(value:boolean)=>void;direction:string;setDirection:(value:string)=>void;from:string;until:string;filters:boolean;setFilters:(value:boolean)=>void;pagination:ReturnType<typeof useCursorPagination<PacketCursor>>;persistence:unknown;onRange:(from:string,until:string)=>void;onSelect:(entry:TimelineEntry)=>void;onError:(error:unknown)=>void;onShowRecording:()=>void}){
 const before=pagination.before;
 const page=useProjectPoll(()=>adapter.call('runPackets',{runId,query:{terminalId:terminal.id,from:from||null,until:until||null,before,limit:packetPageSize}}),[adapter,runId,terminal.id,before,from,until],onError,1000,'packets',!paused);
 const packets=(page?.entries??[]).filter(entry=>entry.source==='terminal'&&entry.terminalId===terminal.id&&entry.taskId===runId&&(entry.status==='sent'||entry.status==='received')&&(direction==='all'||entry.direction===direction));
 return <section className="monitor-traffic-view" aria-label="所选终端实时收发" aria-busy={page===undefined}>
  <div className="monitor-traffic-toolbar">
   <ToggleButtonGroup aria-label="报文方向" selectionMode="single" disallowEmptySelection selectedKeys={new Set([direction])} onSelectionChange={keys=>{const value=[...keys][0];if(value!==undefined)setDirection(String(value));}} size="sm"><ToggleButton id="all">全部收发</ToggleButton><ToggleButton id="send"><ArrowUpRight size={12}/>仅发送</ToggleButton><ToggleButton id="receive"><ArrowDownLeft size={12}/>仅接收</ToggleButton></ToggleButtonGroup>
   <Button variant={filters?'secondary':'ghost'} aria-expanded={filters} onPress={()=>setFilters(!filters)}><CalendarDays size={14}/>时间筛选{(from||until)&&<span className="monitor-filter-active">已启用</span>}</Button><span className="monitor-toolbar-spacer"/>
   <RecordingGaps gaps={page?.gaps??[]} {...{persistence,onShowRecording}}/>
   <Button variant="ghost" tone={paused?'success':'warning'} onPress={()=>setPaused(!paused)}>{paused?<Play size={14}/>:<Pause size={14}/>} {paused?'继续实时':'暂停显示'}</Button><Button variant="ghost" title="恢复最新报文列表；所选报文详情保持固定" isDisabled={!paused&&!before&&!from&&!until} onPress={()=>{pagination.reset();onRange('','');setPaused(false);}}><ChevronsDown size={14}/>跟随最新</Button>
  </div>
  {filters&&<Suspense fallback={<span className="hint">正在载入时间筛选…</span>}><div className="monitor-time-filters"><DateTimePicker label="开始时间" accessibleLabel="报文开始时间" value={from} onChange={value=>onRange(value,until)}/><DateTimePicker label="结束时间" accessibleLabel="报文结束时间" value={until} onChange={value=>onRange(from,value)}/><span className="hint">筛选当前终端的收发报文；指标页沿用此时间范围。</span></div></Suspense>}
  <Table variant="primary" className="wb-table monitor-table monitor-traffic-table" role="region" aria-label="终端收发列表"><Table.ScrollContainer className="monitor-table-scroll"><Table.Content aria-label="终端收发报文" selectionMode="single" selectionBehavior="replace" selectedKeys={selected?new Set([selected.id]):new Set()} onSelectionChange={keys=>{if(keys!=='all'){const entry=packets.find(item=>item.id===[...keys][0]);if(entry)onSelect(entry);}}}>
   <Table.Header><Table.Column id="time" isRowHeader>时间</Table.Column><Table.Column id="direction">方向</Table.Column><Table.Column id="message">消息</Table.Column><Table.Column id="status">状态</Table.Column></Table.Header>
   <Table.Body renderEmptyState={()=><Empty>当前页没有匹配的收发记录。</Empty>}>{page===undefined?loadingPacketIds.map(id=><Table.Row key={id} id={id} className="monitor-loading-row" textValue="正在读取报文" isDisabled><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell></Table.Row>):packets.map(entry=><Table.Row key={entry.id} id={entry.id} onAction={()=>onSelect(entry)}><Table.Cell className="mono monitor-time-cell"><time dateTime={entry.timestamp} title={formatDateTime(entry.timestamp)}>{formatDateTime(entry.timestamp)}</time></Table.Cell><Table.Cell><span className={`monitor-direction ${entry.direction==='send'?'send':'receive'}`}>{entry.direction==='send'?<ArrowUpRight size={12}/>:<ArrowDownLeft size={12}/>} {entry.direction==='send'?'发送':'接收'}</span></Table.Cell><Table.Cell><span className="monitor-message-cell"><Link className="monitor-message" aria-label={`查看报文 ${entry.id}`} onPress={()=>onSelect(entry)}>{messageLabel(entry.messageId)}</Link>{object(entry.detail).origin==='manual'&&<Chip size="sm" variant="soft" color="accent" className={`monitor-manual-tag${entry.direction==='receive'?' is-response':''}`} title={entry.direction==='send'?'由工作台手动发送；与自动场景流量区分':'通过请求关联匹配到手动发送的应答；标记不代表应答成功'}>{entry.direction==='send'?'手动发送':'手动应答'}</Chip>}</span></Table.Cell><Table.Cell><Chip size="sm" variant="soft" color={entry.status==='sent'?'accent':entry.status==='received'?'success':'warning'}>{entry.status==='sent'?'已发送':entry.status==='received'?'已接收':entry.status}</Chip></Table.Cell></Table.Row>)}</Table.Body>
  </Table.Content></Table.ScrollContainer><Table.Footer className="monitor-table-footer"><span className="hint">{page===undefined?'正在读取收发记录…':<>{paused?'显示已暂停 · 模拟继续运行':before||from||until?'历史筛选':'实时最新'} · 当前页 {packets.length} 条</>}</span><PageNavigation label="历史报文分页" compact page={pagination.page} hasNext={Boolean(page?.next)} isDisabled={paused} onPageChange={next=>pagination.change(next,page?.next)} previousLabel="较新报文" nextLabel="更早报文"/></Table.Footer></Table>
 </section>;
}
