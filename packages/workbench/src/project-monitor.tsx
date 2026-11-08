import {useViewState,ViewStateScope} from './view-state';
import {formatDateTime} from './display-time';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Disclosure} from '@heroui/react/disclosure';
import {CalendarDays} from 'lucide-react';
import {Button,Link} from './ui';
import {lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {HostAdapter,Json,Operations,PacketCursor,ProjectRunSummary,ProjectSummary,TaskSummary,WorkspaceSnapshot} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {HostError} from './contracts';
import {TerminalMonitor} from './workspace-terminal-monitor';
import {Empty,JsonView,type Perform} from './components';
import {object} from './terminal-traffic';
import {ProjectToolTabs} from './project-tool-tabs';
import {ProjectControlBar} from './project-control-result';
import {runLifecycleLabels} from './project-health';
import {RunHealthBadge,RunHealthSummary} from './project-run-health';
import type {ProjectControlReceipt} from './project-state';
import {RecordingGaps,RecordingStatus} from './project-recording';
import {useProjectPoll as usePoll} from './project-poll';
import {PageNavigation} from './page-navigation';
import {useCursorPagination} from './use-cursor-pagination';
import {ManualTool} from './project-manual-tool';
import {ScenarioTool} from './project-scenario-tool';
import {AnomalyTool} from './project-anomaly-tool';
import {MetricTool} from './project-metric-tool';
import {FrozenTool} from './project-frozen-tool';
import type {DataViewMode} from './project-data-view';
const DateTimePicker=lazy(()=>import('./date-time-picker').then(module=>({default:module.DateTimePicker})));
const query=(terminalId:string|null=null,before:PacketCursor|null=null)=>({terminalId,from:null,until:null,before,limit:30});
export function projectCodecAdapter(adapter:ProjectAdapter,projectId:string,runId?:string):HostAdapter {
 return {kind:adapter.kind,
  async call(operation,input){let result:unknown;const data=input as Record<string,unknown>;
   switch(operation){
    case 'codecEncode':result=await adapter.call('codecEncode',input as Operations['codecEncode']['input']);break;
    case 'codecDecode':result=await adapter.call('codecDecode',input as Operations['codecDecode']['input']);break;
    case 'compare':result=await adapter.call('compare',{projectId,request:input as Json});break;
    case 'event':{
     if(!runId)throw new Error('请先选择当前项目的运行。');
     const body=await adapter.call('runPacket',{runId,eventId:String(data.eventId)});
     if(body.state==='gap')throw new Error(`报文已清理或不可用：${body.reason}`);result=body.entry;break;
    }
    case 'send':if(!runId)throw new Error('当前没有运行。');result=await adapter.call('runSend',{runId,terminalId:String(data.terminalId),...(data.rawHex?{rawHex:String(data.rawHex)}:{body:data.body as Json})});break;
    default:throw new HostError({category:'configuration',message:'此操作需要明确的项目上下文。'});
   }
   return result as never;
  },subscribe:()=>()=>{},openFile:()=>adapter.openFile(),saveFile:(name,content)=>adapter.saveFile(name,content),preference:async()=>null,setPreference:async()=>{},
 };
}
export function useProjectTask(adapter:ProjectAdapter,project:ProjectSummary,runId:string|undefined,onError:(e:unknown)=>void):TaskSummary|undefined {
 const monitor=usePoll(()=>runId?adapter.call('runMonitor',{runId}):Promise.resolve(null),[adapter,runId],onError,1500,'task');
 if(!monitor||!runId)return undefined;
 const run=monitor.run;const snapshot=object(monitor.snapshot);
 return {id:runId,requestId:run.requestId,kind:'batch',state:run.lifecycle==='finished'?run.outcome??'interrupted':'running',createdAt:run.createdAt,updatedAt:run.updatedAt,target:project.name,terminalCount:Array.isArray(snapshot.terminals)?snapshot.terminals.length:0,snapshot:monitor.snapshot,historyGap:false};
}
const monitorTools=[['send','手动交互'],['scenario','场景与参考'],['anomalies','异常上下文'],['persistence','保留与落盘'],['metrics','指标历史'],['frozen','冻结配置']] as const;
type MonitorTool=(typeof monitorTools)[number][0];
export function ProjectMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId?:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 if(!runId)return <div className="project-monitor"><ProjectControlBar project={project} receipt={controlResult}/><Empty>此项目没有活动运行。启动后直接在这里查看终端；历史运行可从“运行历史”打开。</Empty></div>;
 return <ViewStateScope name={`run:${runId}`}><RunningMonitor key={runId} {...{adapter,runId,project,controlResult,perform,onError}}/></ViewStateScope>;
}
function RunningMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 const monitor=usePoll(()=>adapter.call('runMonitor',{runId}),[adapter,runId],onError,1000,'monitor');
 const monitorElement=useRef<HTMLDivElement>(null);
 const showTool=(tool:MonitorTool)=>{setActiveTool(tool);requestAnimationFrame(()=>{const tools=monitorElement.current?.querySelector<HTMLElement>('.monitor-tools');tools?.scrollIntoView({block:'nearest'});tools?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({preventScroll:true});});};
 const [terminalId,setTerminalId]=useViewState('terminalId','');const pagination=useCursorPagination<PacketCursor>();const before=pagination.before;const [from,setFrom]=useViewState('from','');const [until,setUntil]=useViewState('until','');
 const [filtersOpen,setFiltersOpen]=useViewState('filtersOpen',false);
 const [send,setSend]=useViewState('send','{"type":"heartbeat"}');const [isRaw,setIsRaw]=useViewState('isRaw',false);const [sendView,setSendView]=useViewState<DataViewMode>('sendView','visual');const [focus,setFocus]=useViewState('focus','');const [focusRevision,setFocusRevision]=useViewState('focusRevision',0);
 const selectedTerminal=useRef(terminalId);
 const selectTerminal=useCallback((id:string)=>{if(selectedTerminal.current===id)return;selectedTerminal.current=id;setTerminalId(id);pagination.reset();},[]);
 // The poll value is already fenced by terminal/query scope. Copying it to
 // state in an effect added another render and briefly exposed the old page.
 const page=usePoll(async()=>terminalId?adapter.call('runPackets',{runId,query:{...query(terminalId,before),from:from||null,until:until||null}}):{entries:[],next:null,gaps:[]},[adapter,runId,terminalId,before,from,until],onError,1000,'packets');
 const legacy=useMemo(()=>projectCodecAdapter(adapter,project.id,runId),[adapter,project.id,runId]);
 const run=monitor?.run;const state=object(monitor?.snapshot);const terminals=Array.isArray(state.terminals)?state.terminals:[];
 const task:TaskSummary={id:runId,requestId:run?.requestId??'',kind:'batch',state:run?.lifecycle==='finished'?run.outcome??'interrupted':'running',createdAt:run?.createdAt??'',updatedAt:run?.updatedAt??'',target:project.name,terminalCount:terminals.length,snapshot:monitor?.snapshot??null,historyGap:false};
 const events=page?.entries??[];
 const snapshot:WorkspaceSnapshot={formatVersion:1,cursor:'',tasks:[task],events,droppedEvents:monitor?.observation.evictedEvents??0,updatedAt:run?.updatedAt??''};
 const [activeTool,setActiveTool]=useViewState<MonitorTool>('tool','send');
 const terminal=object(terminals.find(t=>object(t).id===terminalId));
 return <div className="project-monitor" ref={monitorElement}><ProjectControlBar project={project} receipt={controlResult} reportAction={<Button onPress={()=>void perform(async()=>adapter.saveFile(`report-${runId}.json`,JSON.stringify(await adapter.call('runReport',{runId}),null,2)))}>下载报告</Button>}><span className="run-identity" title={`运行段 ${runId}`}>运行段 <code>{runId}</code></span><span>配置 r{run?.revision??'—'}{run&&run.revision!==project.revision?' · 与最新修订不同':''}</span><Chip size="sm" variant="soft" color={run?.lifecycle==='running'?'success':'default'}>{run?runLifecycleLabels[run.lifecycle]:'正在读取运行状态'}</Chip>{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={()=>showTool('anomalies')} onShowRecording={()=>showTool('persistence')} compact/>}</ProjectControlBar>
 {run?.resumedFromRunId&&<p className="hint">恢复链：上一个中断段 <code>{run.resumedFromRunId}</code> → 当前段。截止时间 {run.deadlineAt?formatDateTime(run.deadlineAt):'持续运行'}。</p>}
 <Disclosure className="monitor-query" isExpanded={filtersOpen} onExpandedChange={setFiltersOpen}>
 <div className="monitor-query-toolbar"><Disclosure.Heading><Button slot="trigger" variant="ghost"><CalendarDays size={14}/>时间筛选{(from||until)&&<span className="monitor-filter-active">已启用</span>}<Disclosure.Indicator/></Button></Disclosure.Heading><div className="monitor-packet-navigation"><PageNavigation label="历史报文分页" compact page={pagination.page} hasNext={Boolean(page?.next)} onPageChange={next=>pagination.change(next,page?.next)} previousLabel="较新报文" nextLabel="更早报文"/><Button onPress={()=>{pagination.reset();setFrom('');setUntil('');}}>跟随最新页</Button></div><span className="hint">每页最多 30 条 · {before?'历史分页':'实时最新'}</span></div>
 <Disclosure.Content><Disclosure.Body>{filtersOpen&&<Suspense fallback={<span className="hint">正在载入时间筛选…</span>}><div className="monitor-time-filters">
  <DateTimePicker label="开始时间" accessibleLabel="报文开始时间" value={from} onChange={value=>{setFrom(value);pagination.reset();}}/>
  <DateTimePicker label="结束时间" accessibleLabel="报文结束时间" value={until} onChange={value=>{setUntil(value);pagination.reset();}}/>
 </div></Suspense>}</Disclosure.Body></Disclosure.Content></Disclosure>
 <TerminalMonitor {...{task,snapshot}} adapter={legacy} onTerminalSelect={selectTerminal} focusTerminalId={focus} focusRevision={focusRevision}/>
 <RecordingGaps gaps={page?.gaps??[]} persistence={state.packetPersistence} onShowRecording={()=>showTool('persistence')}/>
 <ProjectToolTabs label="终端监控工具" tabs={monitorTools} active={activeTool} onSelect={setActiveTool} regionLabel="终端工具区" className="monitor-tools" panelClassName="monitor-tools-panel" context={activeTool==='persistence'||activeTool==='frozen'||activeTool==='anomalies'?<span className="monitor-tools-terminal">本次运行 · 所有终端</span>:<span className="monitor-tools-terminal" title={terminalId}>当前终端 <code>{terminal.phoneNumber??(terminalId||'未选择')}</code></span>}>
   {activeTool==='send'&&<ManualTool {...{adapter,runId,terminalId,send,setSend,isRaw,setIsRaw,perform}} version={terminal.version} canSend={run?.lifecycle==='running'} view={sendView} setView={setSendView}/>}
   {activeTool==='scenario'&&<ScenarioTool key={terminalId} {...{adapter,runId,terminalId,monitor,onError,perform}}/>}
   {activeTool==='anomalies'&&<AnomalyTool {...{adapter,runId,onError}} onFocus={(id,first,last)=>{selectTerminal(id);setFocus(id);setFocusRevision(n=>n+1);setFrom(first);setUntil(last);setFiltersOpen(true);}}/>}
   {activeTool==='persistence'&&<RecordingStatus monitor={monitor}/>}
   {activeTool==='metrics'&&<MetricTool key={`${terminalId}:${from}:${until}`} {...{adapter,runId,terminalId,from,until,onError}}/>}
   {activeTool==='frozen'&&<FrozenTool adapter={adapter} runId={runId} onError={onError}/>}
 </ProjectToolTabs>
 </div>;
}
const historyTools=[['summary','运行摘要'],['report','运行报告'],['frozen','冻结配置']] as const;
type HistoryTool=(typeof historyTools)[number][0];
export interface ProjectHistoryState {offset?:number;runId?:string;tool?:HistoryTool}
const runStates:Record<string,string>={accepted:'已接受',running:'运行中',stopping:'停止中',finished:'已结束',passed:'通过',failed:'失败',cancelled:'已取消',interrupted:'已中断',healthy:'暂无异常记录',degraded:'有异常记录'};
export function ProjectHistory({adapter,projectId,state,setState,onRun,onError,perform}:{adapter:ProjectAdapter;projectId:string;state:ProjectHistoryState;setState:(state:ProjectHistoryState)=>void;onRun:(id:string)=>void;onError:(e:unknown)=>void;perform:Perform}){
 const offset=state.offset??0;const active=state.tool??'summary';
 const history=usePoll(()=>adapter.call('runHistory',{projectId,offset,limit:20}),[adapter,projectId,offset],onError,3000);
 const rows=history?.entries;const currentOffset=history?.offset??offset;
 useEffect(()=>{if(!history)return;const runId=state.runId??history.entries[0]?.id;if(history.offset!==offset||runId!==state.runId)setState({...state,offset:history.offset,runId});},[history,offset,state.runId]);
 const select=(runId:string)=>setState({...state,runId});
 return <section className="project-history"><div className="project-section-toolbar"><h3>运行记录</h3><span className="hint">每页 20 个运行段 · 选择记录查看下方详情</span></div><div className="table-scroll project-history-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="运行记录" selectionMode="single" selectionBehavior="replace" selectedKeys={state.runId?new Set([state.runId]):new Set()} onSelectionChange={keys=>{if(keys!=='all'){const key=[...keys][0];if(key!==undefined)select(String(key));}}}><Table.Header><Table.Column id="column-0" isRowHeader>运行 / 请求</Table.Column><Table.Column id="column-1">修订</Table.Column><Table.Column id="column-2">生命周期 / 结果</Table.Column><Table.Column id="column-3">异常记录</Table.Column><Table.Column id="column-4">创建时间</Table.Column><Table.Column id="column-5">恢复来源</Table.Column><Table.Column id="column-actions" aria-label="操作"/></Table.Header><Table.Body>{rows?.map(run=><Table.Row key={run.id} id={run.id}><Table.Cell><span className="history-run-identity" title={run.id}><Link className="mono history-run-link" aria-label={`查看运行 ${run.id}`} onPress={()=>select(run.id)}>{run.id}</Link></span><small className="history-request-id" title={run.requestId}>{run.requestId}</small></Table.Cell><Table.Cell>r{run.revision}</Table.Cell><Table.Cell>{runStates[run.lifecycle]} / {run.outcome?runStates[run.outcome]:'—'}</Table.Cell><Table.Cell><RunHealthBadge health={run.health}/></Table.Cell><Table.Cell>{formatDateTime(run.createdAt)}</Table.Cell><Table.Cell>{run.resumedFromRunId?<Link className="mono history-run-link" onPress={()=>{setState({...state,runId:run.resumedFromRunId!,tool:'summary'});}}>{run.resumedFromRunId}</Link>:'—'}</Table.Cell><Table.Cell><Button variant="ghost" aria-label={`打开运行 ${run.id} 的终端监控`} onPress={()=>onRun(run.id)}>终端监控</Button></Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table>{!history?<Empty>正在读取运行历史…</Empty>:rows?.length===0&&<Empty>{history.total===0?'尚无运行历史。启动项目后会保留修订和结果。':'当前页没有运行记录，请选择其他页。'}</Empty>}</div><div className="project-toolbar"><PageNavigation label="运行历史分页" page={Math.floor(currentOffset/(history?.limit??20))} pageCount={history?Math.ceil(history.total/history.limit):undefined} isDisabled={!history} onPageChange={page=>setState({...state,offset:page*(history?.limit??20)})} summary={history?`共 ${history.total.toLocaleString('zh-CN')} 条 · 第 ${Math.floor(currentOffset/history.limit)+1} / ${Math.max(1,Math.ceil(history.total/history.limit))} 页 · 每页 ${history.limit} 条`:'正在读取记录总数…'}/></div>
 <ProjectToolTabs label="运行历史工具" tabs={historyTools} active={active} onSelect={tool=>setState({...state,tool})} className="history-tools" panelClassName="history-tools-panel" context={state.runId?<span className="history-run-context"><code title={state.runId}>{state.runId}</code><Button variant="ghost" onPress={()=>onRun(state.runId!)}>打开终端监控</Button></span>:undefined}>
 <ViewStateScope key={state.runId??''} name={`run:${state.runId??''}`}>{!state.runId?<Empty>选择上方的运行记录，查看摘要、报告或冻结配置。</Empty>:active==='summary'?<HistoryRunSummary key={state.runId} adapter={adapter} runId={state.runId} summary={rows?.find(run=>run.id===state.runId)} onSelect={id=>setState({...state,runId:id,tool:'summary'})} onError={onError}/>:<HistoryRunDocument key={`${state.runId}:${active}`} adapter={adapter} runId={state.runId} kind={active} lifecycle={rows?.find(run=>run.id===state.runId)?.lifecycle} onError={onError} perform={perform}/>}</ViewStateScope>
 </ProjectToolTabs></section>;
}
function HistoryRunSummary({adapter,runId,summary,onSelect,onError}:{adapter:ProjectAdapter;runId:string;summary?:ProjectRunSummary;onSelect:(id:string)=>void;onError:(e:unknown)=>void}){
 const [remote,setRemote]=useViewState<ProjectRunSummary>(`summary:${runId}`);
 useEffect(()=>{if(summary)return;let alive=true;void adapter.call('runGet',{runId}).then(run=>{if(alive)setRemote(run);}).catch(e=>{if(alive)onError(e);});return()=>{alive=false;};},[adapter,runId,summary,onError]);
 const run=summary??remote;if(!run)return <Empty>正在读取运行摘要…</Empty>;
 return <dl className="project-facts history-run-facts"><dt>运行段</dt><dd className="mono">{run.id}</dd><dt>状态与结果</dt><dd>{runStates[run.lifecycle]} · {run.outcome?runStates[run.outcome]:'尚无最终结果'} <RunHealthBadge health={run.health}/><RunHealthSummary run={run}/></dd><dt>配置修订</dt><dd>r{run.revision} · 接受启动时冻结，后续保存不改变本次运行</dd><dt>创建 / 更新</dt><dd>{formatDateTime(run.createdAt)} / {formatDateTime(run.updatedAt)}</dd><dt>截止时间</dt><dd>{run.deadlineAt?formatDateTime(run.deadlineAt):'持续运行'}</dd><dt>恢复来源</dt><dd>{run.resumedFromRunId?<Link className="mono history-run-link" onPress={()=>onSelect(run.resumedFromRunId!)}>{run.resumedFromRunId}</Link>:'独立启动，无恢复来源'}</dd><dt>控制请求</dt><dd className="mono">{run.requestId}</dd></dl>;
}
function HistoryRunDocument({adapter,runId,kind,lifecycle,onError,perform}:{adapter:ProjectAdapter;runId:string;kind:'report'|'frozen';lifecycle?:ProjectRunSummary['lifecycle'];onError:(e:unknown)=>void;perform:Perform}){
 const [document,setDocument]=useViewState<{value:Json}|undefined>(`document:${runId}:${kind}`,undefined,'data');const [revision,setRevision]=useState(0);const [failed,setFailed]=useState(false);const [pending,setPending]=useState(false);
 useEffect(()=>{let alive=true;setFailed(false);setPending(false);async function load(){try{if(kind==='report'&&(lifecycle??(await adapter.call('runGet',{runId})).lifecycle)!=='finished'){if(alive)setPending(true);return;}const value=await adapter.call(kind==='report'?'runReport':'runFrozen',{runId});if(alive)setDocument({value});}catch(e){if(alive){setFailed(true);onError(e);}}}void load();return()=>{alive=false;};},[adapter,runId,kind,kind==='report'?lifecycle:undefined,revision,onError]);
 return <><div className="project-toolbar"><span className="hint">{kind==='report'?'运行结束后生成最终报告，打开时读取。':'接受启动时的配置快照，与当前项目草稿独立。'}</span><Button onPress={()=>setRevision(value=>value+1)}>刷新{kind==='report'?'报告':'配置'}</Button><Button isDisabled={!document} onPress={()=>void perform(()=>adapter.saveFile(`${kind}-${runId}.json`,JSON.stringify(document!.value,null,2)))}>下载{kind==='report'?'报告':'冻结配置'}</Button></div>{document?<JsonView value={document.value}/>:<Empty>{pending?'此运行尚未结束，最终报告待生成。可切换到运行摘要或打开终端监控。':failed?'读取失败，可点击刷新重试。':'正在读取…'}</Empty>}</>;
}
