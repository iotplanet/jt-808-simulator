import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {lazy,Suspense,useEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {Tabs} from '@heroui/react/tabs';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Skeleton} from '@heroui/react/skeleton';
import {ToggleButton} from '@heroui/react/toggle-button';
import {ToggleButtonGroup} from '@heroui/react/toggle-button-group';
import {Drawer} from '@heroui/react/drawer';
import {ArrowDownLeft,ArrowUpRight,CalendarDays,ChevronsDown,FileCode2,Maximize2,Minimize2,PanelLeft,Pause,Play,Send,X} from 'lucide-react';
import type {Edition,HostAdapter,PacketCursor,ProjectRunMonitor,TimelineEntry,TerminalPage} from './contracts';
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
const mainViews=[['traffic','traffic'],['scenario','scenario'],['metrics','metrics']] as const;
type MainView=(typeof mainViews)[number][0];
type Dock='packet'|'send';
const packetPageSize=30;
const loadingPacketIds=Array.from({length:packetPageSize},(_,index)=>`loading:${index}`);

export function ProjectTerminalWorkspace({adapter,codecAdapter,runId,monitor,focus,perform,onError,onShowRecording}:{adapter:ProjectAdapter;codecAdapter:HostAdapter;runId:string;monitor?:ProjectRunMonitor;focus?:MonitorFocus;perform:Perform;onError:(error:unknown)=>void;onShowRecording:()=>void}){
 const {language}=useWorkbenchTranslation();
 const root=useRef<HTMLDivElement>(null),toggle=useRef<HTMLButtonElement>(null);
 const [narrow,setNarrow]=useState(false),[drawer,setDrawer]=useState(false);
 const [navigation,setNavigation]=useViewState('navigation',true),[width,setWidth]=useViewState('navigationWidth',280);
 const [query,setQuery]=useViewState('terminalQuery',''),[page,setPage]=useViewState('terminalPage',0),[terminalId,setTerminalId]=useViewState('terminalId','');
 const [reveal,setReveal]=useViewState('revealTerminal',false);
 const focusSeen=useViewRef('focusSeen',0);
 const state=object(monitor?.snapshot);
 const stateMatches=useMemo(()=>query?Object.keys(terminalStates).filter(key=>terminalStates[key].toLowerCase().includes(query.toLowerCase())):[],[query,language]);
 const terminalPage=useProjectPoll(()=>adapter.call('runTerminals',{runId,query:{offset:page*20,limit:20,search:query,stateMatches,selectedId:terminalId||null,revealSelected:reveal}}),[adapter,runId,page,query,terminalId,reveal,language],onError,1000,'terminalPageData');
 const previous=useViewRef<TerminalPage|undefined>('previousTerminalPage',undefined);
 if(terminalPage)previous.current=terminalPage;
 const data=terminalPage??previous.current,terminals=data?.entries??[];
 // 行选择立即生效；新页或筛选读取期间保留已挂载的终端工作区。
 const terminal:Terminal|undefined=terminals.find(item=>item.id===terminalId)??data?.selected??undefined;
 const currentPage=terminalPage?Math.floor(terminalPage.offset/20):page;
 useEffect(()=>{const element=root.current;if(!element)return;const observer=new ResizeObserver(()=>setNarrow(element.clientWidth<720));setNarrow(element.clientWidth<720);observer.observe(element);return()=>observer.disconnect();},[]);
 useEffect(()=>{if(!focus||focusSeen.current===focus.revision)return;focusSeen.current=focus.revision;setQuery('');setTerminalId(focus.id);setPage(0);setReveal(true);},[focus?.revision]);
 const choose=(id:string)=>{setTerminalId(id);if(narrow)setDrawer(false);};
 const nav=<TerminalStatePane compact allCount={data?.created??0} terminalCount={data?.prepared??Number(object(object(state.batch).terminalCounts).prepared??0)} filteredCount={data?.total??0} isLoading={!terminalPage} taskState={monitor?.run.lifecycle==='finished'?'cancelled':'running'} {...{terminals,query,currentPage}} selectedId={terminal?.id} onQuery={text=>{setQuery(text);setPage(0);setReveal(false);}} onSelect={choose} onPage={next=>{setPage(next);setReveal(false);}}/>;
 const visible=navigation&&!narrow;
 return <div ref={root} className={`monitor-terminal-workspace${visible?' has-terminal-navigation':''}`} style={{'--terminal-navigation-width':`${width}px`} as CSSProperties}>
  {visible&&<><aside className="monitor-terminal-navigation" aria-label={t('monitor:terminals.navigation')}><Button variant="ghost" isIconOnly className="monitor-hide-navigation" aria-label={t('monitor:terminals.hide')} onPress={()=>{setNavigation(false);toggle.current?.focus();}}><PanelLeft size={14}/></Button>{nav}</aside><EditorPaneResize label={t('monitor:terminals.width')} value={width} onChange={setWidth} min={230} max={420} initial={280}/></>}
  <div className="monitor-terminal-main">
   <header className="monitor-terminal-context"><Button ref={toggle} variant={visible?'secondary':'ghost'} isIconOnly aria-label={t('monitor:terminals.list')} aria-expanded={visible||drawer} title={t('monitor:terminals.toggle')} onPress={()=>narrow?setDrawer(true):setNavigation(!navigation)}><PanelLeft size={16}/></Button>{terminal?<><h2 className="mono">{terminal.phoneNumber}</h2><span className="hint">JT/T 808 · {terminal.version}</span><Chip size="sm" variant="soft" color={terminal.state==='online'?'success':terminal.state==='failed'?'danger':'default'}>{terminalStates[terminal.state]??terminal.state}</Chip></>:<span className="hint">{t('monitor:terminals.selectHint')}</span>}</header>
   {terminal?<ViewStateScope name={`terminal:${terminal.id}`}><TerminalSession {...{adapter,codecAdapter,runId,terminal,perform,onError,onShowRecording}} focus={focus?.id===terminal.id?focus:undefined} canSend={monitor?.run.lifecycle==='running'} persistence={state.packetPersistence}/></ViewStateScope>:<Empty>{query?t('monitor:terminals.noMatch'):t('monitor:terminals.notCreated')}</Empty>}
  </div>
  <Drawer.Backdrop isOpen={narrow&&drawer} onOpenChange={setDrawer}><Drawer.Content placement="left"><Drawer.Dialog className="monitor-navigation-drawer" aria-label={t('monitor:terminals.choose')}><Drawer.Header><Drawer.Heading>{t('monitor:terminals.simulated')}</Drawer.Heading><Button variant="ghost" isIconOnly aria-label={t('monitor:terminals.closeList')} onPress={()=>setDrawer(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>{narrow&&drawer&&nav}</Drawer.Body></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </div>;
}

function TerminalSession({adapter,codecAdapter,runId,terminal,canSend,focus,persistence,perform,onError,onShowRecording}:{adapter:ProjectAdapter;codecAdapter:HostAdapter;runId:string;terminal:Terminal;canSend:boolean;focus?:MonitorFocus;persistence:unknown;perform:Perform;onError:(error:unknown)=>void;onShowRecording:()=>void}){
 useWorkbenchTranslation();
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
  <div className="monitor-session-actions"><span className="hint">{t('monitor:session.selected')}</span>{selected&&<Button variant={dock==='packet'?'secondary':'ghost'} aria-expanded={dock==='packet'} onPress={()=>dock==='packet'?close():setDock('packet')}><FileCode2 size={14}/>{t('monitor:session.packet')}</Button>}<Button ref={sendButton} tone="accent" variant={dock==='send'?'secondary':'ghost'} aria-expanded={dock==='send'} onPress={()=>dock==='send'?close():setDock('send')}><Send size={14}/>{t('monitor:session.send')}</Button></div>
  <Tabs className="monitor-main-tabs" variant="secondary" selectedKey={active} onSelectionChange={key=>setActive(key as MainView)}>
   <Tabs.ListContainer><Tabs.List aria-label={t('monitor:session.workspace')}>{mainViews.map(([id,title])=><Tabs.Tab key={id} id={id}><Tabs.Indicator/>{t(`monitor:session.${title}`)}</Tabs.Tab>)}</Tabs.List></Tabs.ListContainer>
   <Tabs.Panel id="traffic" className="monitor-main-panel">{active==='traffic'&&!(dock&&maximized)&&<TrafficView {...{adapter,runId,terminal,selected,paused,setPaused,direction,setDirection,from,until,filters,setFilters,pagination,persistence,onError,onShowRecording}} onRange={(start,end)=>{setFrom(start);setUntil(end);pagination.reset();setPaused(false);}} onSelect={choosePacket}/>}</Tabs.Panel>
   <Tabs.Panel id="scenario" className="monitor-main-panel">{active==='scenario'&&!(dock&&maximized)&&<ViewStateScope name="scenario"><ScenarioTool key={terminal.id} {...{adapter,runId,onError}} terminalId={terminal.id}/></ViewStateScope>}</Tabs.Panel>
   <Tabs.Panel id="metrics" className="monitor-main-panel">{active==='metrics'&&!(dock&&maximized)&&<ViewStateScope name="metrics"><MetricTool key={terminal.id} {...{adapter,runId,from,until,onError}} terminalId={terminal.id}/></ViewStateScope>}</Tabs.Panel>
  </Tabs>
  {dock&&<><EditorPaneResize orientation="horizontal" label={t('monitor:session.height')} value={height} onChange={setHeight} min={180} max={650} initial={300}/><section className="monitor-bottom-dock" aria-label={t('monitor:session.tools')} style={{height:maximized?'100%':`${height}px`}} onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented&&event.target instanceof HTMLElement&&!event.target.closest('input,textarea,[contenteditable=true]')){event.preventDefault();close();}}}>
   <header className="monitor-dock-heading"><div role="group" aria-label={t('monitor:session.toolSelection')}><Button variant={dock==='packet'?'secondary':'ghost'} aria-pressed={dock==='packet'} onPress={()=>setDock('packet')}><FileCode2 size={14}/>{t('monitor:session.packet')}</Button><Button variant={dock==='send'?'secondary':'ghost'} aria-pressed={dock==='send'} onPress={()=>setDock('send')}><Send size={14}/>{t('monitor:session.manual')}</Button></div><span className="mono" title={dock==='packet'&&selected?messageLabel(selected.messageId):terminal.phoneNumber}>{dock==='packet'&&selected?messageLabel(selected.messageId):terminal.phoneNumber}</span><Button variant="ghost" isIconOnly aria-label={maximized?t('monitor:session.restore'):t('monitor:session.maximize')} onPress={()=>setMaximized(!maximized)}>{maximized?<Minimize2 size={14}/>:<Maximize2 size={14}/>}</Button><Button variant="ghost" isIconOnly aria-label={t('monitor:session.close')} onPress={close}><X size={14}/></Button></header>
   <div className={`monitor-dock-content${dock==='packet'?' is-packet-detail':' is-manual-send'}`}>{dock==='packet'?selected?<PacketDetails key={terminal.id} adapter={codecAdapter} entry={selected} version={terminal.version as Edition} phoneNumber={terminal.phoneNumber}/>:<Empty>{t('monitor:session.packetHint')}</Empty>:<ViewStateScope name="manual"><ManualTool key={terminal.id} {...{adapter,runId,send,setSend,isRaw,setIsRaw,perform,canSend}} terminalId={terminal.id} version={terminal.version} view={sendView} setView={setSendView}/></ViewStateScope>}</div>
  </section></>}
 </div></ViewScrollBoundary>;
}

function TrafficView({adapter,runId,terminal,selected,paused,setPaused,direction,setDirection,from,until,filters,setFilters,pagination,persistence,onRange,onSelect,onError,onShowRecording}:{adapter:ProjectAdapter;runId:string;terminal:Terminal;selected?:TimelineEntry;paused:boolean;setPaused:(value:boolean)=>void;direction:string;setDirection:(value:string)=>void;from:string;until:string;filters:boolean;setFilters:(value:boolean)=>void;pagination:ReturnType<typeof useCursorPagination<PacketCursor>>;persistence:unknown;onRange:(from:string,until:string)=>void;onSelect:(entry:TimelineEntry)=>void;onError:(error:unknown)=>void;onShowRecording:()=>void}){
 useWorkbenchTranslation();
 const before=pagination.before;
 const page=useProjectPoll(()=>adapter.call('runPackets',{runId,query:{terminalId:terminal.id,from:from||null,until:until||null,before,limit:packetPageSize}}),[adapter,runId,terminal.id,before,from,until],onError,1000,'packets',!paused);
 const packets=(page?.entries??[]).filter(entry=>entry.source==='terminal'&&entry.terminalId===terminal.id&&entry.taskId===runId&&(entry.status==='sent'||entry.status==='received')&&(direction==='all'||entry.direction===direction));
 return <section className="monitor-traffic-view" aria-label={t('monitor:traffic.realtime')} aria-busy={page===undefined}>
  <div className="monitor-traffic-toolbar">
   <ToggleButtonGroup aria-label={t('monitor:traffic.direction')} selectionMode="single" disallowEmptySelection selectedKeys={new Set([direction])} onSelectionChange={keys=>{const value=[...keys][0];if(value!==undefined)setDirection(String(value));}} size="sm"><ToggleButton id="all">{t('monitor:traffic.all')}</ToggleButton><ToggleButton id="send"><ArrowUpRight size={12}/>{t('monitor:traffic.onlySend')}</ToggleButton><ToggleButton id="receive"><ArrowDownLeft size={12}/>{t('monitor:traffic.onlyReceive')}</ToggleButton></ToggleButtonGroup>
   <Button variant={filters?'secondary':'ghost'} aria-expanded={filters} onPress={()=>setFilters(!filters)}><CalendarDays size={14}/>{t('monitor:traffic.timeFilter')}{(from||until)&&<span className="monitor-filter-active">{t('monitor:traffic.enabled')}</span>}</Button><span className="monitor-toolbar-spacer"/>
   <RecordingGaps gaps={page?.gaps??[]} {...{persistence,onShowRecording}}/>
   <Button variant="ghost" tone={paused?'success':'warning'} onPress={()=>setPaused(!paused)}>{paused?<Play size={14}/>:<Pause size={14}/>} {paused?t('monitor:traffic.resume'):t('monitor:traffic.pause')}</Button><Button variant="ghost" title={t('monitor:traffic.followHint')} isDisabled={!paused&&!before&&!from&&!until} onPress={()=>{pagination.reset();onRange('','');setPaused(false);}}><ChevronsDown size={14}/>{t('monitor:traffic.follow')}</Button>
  </div>
  {filters&&<Suspense fallback={<span className="hint">{t('monitor:traffic.loadingFilters')}</span>}><div className="monitor-time-filters"><DateTimePicker label={t('monitor:traffic.start')} accessibleLabel={t('monitor:traffic.startAccessible')} value={from} onChange={value=>onRange(value,until)}/><DateTimePicker label={t('monitor:traffic.end')} accessibleLabel={t('monitor:traffic.endAccessible')} value={until} onChange={value=>onRange(from,value)}/><span className="hint">{t('monitor:traffic.filterHint')}</span></div></Suspense>}
  <Table variant="primary" className="wb-table monitor-table monitor-traffic-table" role="region" aria-label={t('monitor:traffic.list')}><Table.ScrollContainer className="monitor-table-scroll"><Table.Content aria-label={t('monitor:traffic.packets')} selectionMode="single" selectionBehavior="replace" selectedKeys={selected?new Set([selected.id]):new Set()} onSelectionChange={keys=>{if(keys!=='all'){const entry=packets.find(item=>item.id===[...keys][0]);if(entry)onSelect(entry);}}}>
   <Table.Header><Table.Column id="time" isRowHeader>{t('monitor:traffic.time')}</Table.Column><Table.Column id="direction">{t('monitor:traffic.directionColumn')}</Table.Column><Table.Column id="message">{t('monitor:traffic.message')}</Table.Column><Table.Column id="status">{t('monitor:traffic.status')}</Table.Column></Table.Header>
   <Table.Body renderEmptyState={()=><Empty>{t('monitor:traffic.empty')}</Empty>}>{page===undefined?loadingPacketIds.map(id=><Table.Row key={id} id={id} className="monitor-loading-row" textValue={t('monitor:traffic.loadingPacket')} isDisabled><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell><Table.Cell><Skeleton animationType="none" aria-hidden="true"/></Table.Cell></Table.Row>):packets.map(entry=><Table.Row key={entry.id} id={entry.id} onAction={()=>onSelect(entry)}><Table.Cell className="mono monitor-time-cell"><time dateTime={entry.timestamp} title={formatDateTime(entry.timestamp)}>{formatDateTime(entry.timestamp)}</time></Table.Cell><Table.Cell><span className={`monitor-direction ${entry.direction==='send'?'send':'receive'}`}>{entry.direction==='send'?<ArrowUpRight size={12}/>:<ArrowDownLeft size={12}/>} {entry.direction==='send'?t('monitor:traffic.send'):t('monitor:traffic.receive')}</span></Table.Cell><Table.Cell><span className="monitor-message-cell"><Link className="monitor-message" aria-label={t('monitor:traffic.view',{id:entry.id})} onPress={()=>onSelect(entry)}>{messageLabel(entry.messageId)}</Link>{object(entry.detail).origin==='manual'&&<Chip size="sm" variant="soft" color="accent" className={`monitor-manual-tag${entry.direction==='receive'?' is-response':''}`} title={entry.direction==='send'?t('monitor:traffic.manualSendHint'):t('monitor:traffic.manualResponseHint')}>{entry.direction==='send'?t('monitor:session.manual'):t('monitor:traffic.manualResponse')}</Chip>}</span></Table.Cell><Table.Cell><Chip size="sm" variant="soft" color={entry.status==='sent'?'accent':entry.status==='received'?'success':'warning'}>{entry.status==='sent'?t('monitor:traffic.sent'):entry.status==='received'?t('monitor:traffic.received'):entry.status}</Chip></Table.Cell></Table.Row>)}</Table.Body>
  </Table.Content></Table.ScrollContainer><Table.Footer className="monitor-table-footer"><span className="hint">{page===undefined?t('monitor:traffic.loading'):<>{t('monitor:traffic.pageSummary',{mode:paused?t('monitor:traffic.paused'):before||from||until?t('monitor:traffic.history'):t('monitor:traffic.live'),count:packets.length})}</>}</span><PageNavigation label={t('monitor:traffic.pagination')} compact page={pagination.page} hasNext={Boolean(page?.next)} isDisabled={paused} onPageChange={next=>pagination.change(next,page?.next)} previousLabel={t('monitor:traffic.newer')} nextLabel={t('monitor:traffic.older')}/></Table.Footer></Table>
 </section>;
}
