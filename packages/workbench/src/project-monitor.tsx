import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Disclosure} from '@heroui/react/disclosure';
import {CalendarDays} from 'lucide-react';
import {Button,Checkbox,Link} from './ui';
import {lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {HostAdapter,Json,Operations,PacketBody,PacketCursor,ProjectRunMonitor,ProjectRunSummary,ProjectSummary,TaskSummary,TimelineEntry,WorkspaceSnapshot} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {HostError} from './contracts';
import {TerminalMonitor} from './workspace-terminal-monitor';
import {Empty,JsonEditor,JsonView,type Perform} from './components';
import {object} from './terminal-traffic';
import {ProjectToolTabs} from './project-tool-tabs';
import {ProjectControlBar} from './project-control-result';
import {runLifecycleLabels} from './project-health';
import {RunHealthBadge,RunHealthSummary} from './project-run-health';
import type {ProjectControlReceipt} from './project-state';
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
// Serial polling: one in-flight read per selected view, no overlap or hidden
// histories. The component key and cleanup fence every project/run switch.
function usePoll<T>(load:()=>Promise<T>,deps:unknown[],onError:(e:unknown)=>void,period=1000){
 const scope=useMemo(()=>({}),deps);const [value,setValue]=useState<{scope:object;result:T}>();const read=useRef(load);read.current=load;const error=useRef(onError);error.current=onError;
 useEffect(()=>{let alive=true;let timer:ReturnType<typeof setTimeout>;async function poll(){try{const result=await read.current();if(alive)setValue({scope,result});}catch(e){if(alive)error.current(e);}finally{if(alive)timer=setTimeout(poll,period);}}void poll();return()=>{alive=false;clearTimeout(timer);};},[scope]);
 return value?.scope===scope?value.result:undefined;
}
export function useProjectTask(adapter:ProjectAdapter,project:ProjectSummary,runId:string|undefined,onError:(e:unknown)=>void):TaskSummary|undefined {
 const monitor=usePoll(()=>runId?adapter.call('runMonitor',{runId}):Promise.resolve(null),[adapter,runId],onError,1500);
 if(!monitor||!runId)return undefined;
 const run=monitor.run;const snapshot=object(monitor.snapshot);
 return {id:runId,requestId:run.requestId,kind:'batch',state:run.lifecycle==='finished'?run.outcome??'interrupted':'running',createdAt:run.createdAt,updatedAt:run.updatedAt,target:project.name,terminalCount:Array.isArray(snapshot.terminals)?snapshot.terminals.length:0,snapshot:monitor.snapshot,historyGap:false};
}
const monitorTools=[['send','手动交互'],['scenario','场景与参考'],['anomalies','异常上下文'],['persistence','保留与落盘'],['metrics','指标历史'],['frozen','冻结配置']] as const;
type MonitorTool=(typeof monitorTools)[number][0];
export function ProjectMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId?:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 if(!runId)return <div className="project-monitor"><ProjectControlBar project={project} receipt={controlResult}/><Empty>此项目没有活动运行。启动后直接在这里查看终端；历史运行可从“运行历史”打开。</Empty></div>;
 return <RunningMonitor key={runId} {...{adapter,runId,project,controlResult,perform,onError}}/>;
}
function RunningMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 const monitor=usePoll(()=>adapter.call('runMonitor',{runId}),[adapter,runId],onError);
 const monitorElement=useRef<HTMLDivElement>(null);
 const showAnomalies=()=>{setActiveTool('anomalies');requestAnimationFrame(()=>{const tools=monitorElement.current?.querySelector<HTMLElement>('.monitor-tools');tools?.scrollIntoView({block:'nearest'});tools?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({preventScroll:true});});};
 const [terminalId,setTerminalId]=useState('');const [before,setBefore]=useState<PacketCursor|null>(null);const [beforeStack,setBeforeStack]=useState<(PacketCursor|null)[]>([]);const [from,setFrom]=useState('');const [until,setUntil]=useState('');
 const [filtersOpen,setFiltersOpen]=useState(false);
 const [send,setSend]=useState('{"type":"heartbeat"}');const [isRaw,setIsRaw]=useState(false);const [stepPage,setStepPage]=useState(0);const [observation,setObservation]=useState<Json>();const [focus,setFocus]=useState('');const [focusRevision,setFocusRevision]=useState(0);
 const selectedTerminal=useRef('');
 const selectTerminal=useCallback((id:string)=>{if(selectedTerminal.current===id)return;selectedTerminal.current=id;setTerminalId(id);setBefore(null);setBeforeStack([]);setStepPage(0);},[]);
 // The poll value is already fenced by terminal/query scope. Copying it to
 // state in an effect added another render and briefly exposed the old page.
 const page=usePoll(async()=>terminalId?adapter.call('runPackets',{runId,query:{...query(terminalId,before),from:from||null,until:until||null}}):{entries:[],next:null,gaps:[]},[adapter,runId,terminalId,before,from,until],onError);
 const legacy=useMemo(()=>projectCodecAdapter(adapter,project.id,runId),[adapter,project.id,runId]);
 const run=monitor?.run;const state=object(monitor?.snapshot);const terminals=Array.isArray(state.terminals)?state.terminals:[];
 const task:TaskSummary={id:runId,requestId:run?.requestId??'',kind:'batch',state:run?.lifecycle==='finished'?run.outcome??'interrupted':'running',createdAt:run?.createdAt??'',updatedAt:run?.updatedAt??'',target:project.name,terminalCount:terminals.length,snapshot:monitor?.snapshot??null,historyGap:false};
 const events=page?.entries??[];
 const snapshot:WorkspaceSnapshot={formatVersion:1,cursor:'',tasks:[task],events,droppedEvents:monitor?.observation.evictedEvents??0,updatedAt:run?.updatedAt??''};
 const [activeTool,setActiveTool]=useState<MonitorTool>('send');
 const terminal=object(terminals.find(t=>object(t).id===terminalId));
 const [anomalyCursor,setAnomalyCursor]=useState<PacketCursor|null>(null);const anomalies=usePoll(()=>activeTool==='anomalies'?adapter.call('runAnomalies',{runId,query:query(null,anomalyCursor)}):Promise.resolve(null),[adapter,runId,anomalyCursor,activeTool==='anomalies'],onError,3000);
 const [anomaly,setAnomaly]=useState<import('./contracts').AnomalyBody>();
 const [contextPacket,setContextPacket]=useState<PacketBody>();
 return <div className="project-monitor" ref={monitorElement}><ProjectControlBar project={project} receipt={controlResult} reportAction={<Button onPress={()=>void perform(async()=>adapter.saveFile(`report-${runId}.json`,JSON.stringify(await adapter.call('runReport',{runId}),null,2)))}>下载报告</Button>}><span className="run-identity" title={`运行段 ${runId}`}>运行段 <code>{runId}</code></span><span>配置 r{run?.revision??'—'}{run&&run.revision!==project.revision?' · 与最新修订不同':''}</span><Chip size="sm" variant="soft" color={run?.lifecycle==='running'?'success':'default'}>{run?runLifecycleLabels[run.lifecycle]:'正在读取运行状态'}</Chip>{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={showAnomalies} compact/>}</ProjectControlBar>
 {run?.resumedFromRunId&&<p className="hint">恢复链：上一个中断段 <code>{run.resumedFromRunId}</code> → 当前段。截止时间 {run.deadlineAt??'持续运行'}。</p>}
 <Disclosure className="monitor-query" isExpanded={filtersOpen} onExpandedChange={setFiltersOpen}>
 <div className="monitor-query-toolbar"><Disclosure.Heading><Button slot="trigger" variant="ghost"><CalendarDays size={14}/>时间筛选{(from||until)&&<span className="monitor-filter-active">已启用</span>}<Disclosure.Indicator/></Button></Disclosure.Heading><div className="monitor-packet-navigation"><Button isDisabled={!beforeStack.length} onPress={()=>{setBefore(beforeStack.at(-1)??null);setBeforeStack(s=>s.slice(0,-1));}}>较新报文</Button><Button isDisabled={!page?.next} onPress={()=>{setBeforeStack(s=>[...s,before]);setBefore(page?.next??null);}}>更早报文</Button><Button onPress={()=>{setBefore(null);setBeforeStack([]);setFrom('');setUntil('');}}>跟随最新页</Button></div><span className="hint">每页最多 30 条 · {before?'历史分页':'实时最新'}</span></div>
 <Disclosure.Content><Disclosure.Body>{filtersOpen&&<Suspense fallback={<span className="hint">正在载入时间筛选…</span>}><div className="monitor-time-filters">
  <DateTimePicker label="开始时间" accessibleLabel="报文开始时间" value={from} onChange={value=>{setFrom(value);setBefore(null);setBeforeStack([]);}}/>
  <DateTimePicker label="结束时间" accessibleLabel="报文结束时间" value={until} onChange={value=>{setUntil(value);setBefore(null);setBeforeStack([]);}}/>
 </div></Suspense>}</Disclosure.Body></Disclosure.Content></Disclosure>
 <TerminalMonitor {...{task,snapshot}} adapter={legacy} onTerminalSelect={selectTerminal} focusTerminalId={focus} focusRevision={focusRevision}/>
 {page?.gaps.map((gap,index)=><p className="warning" key={index}>报文缺口：{gap.reason} · {gap.firstAt} — {gap.lastAt} · {gap.affectedEvents} 条</p>)}
 <ProjectToolTabs label="终端监控工具" tabs={monitorTools} active={activeTool} onSelect={setActiveTool} regionLabel="终端工具区" className="monitor-tools" panelClassName="monitor-tools-panel" context={<span className="monitor-tools-terminal" title={terminalId}>当前终端 <code>{terminal.phoneNumber??(terminalId||'未选择')}</code></span>}>
   {activeTool==='send'&&<><div className="project-toolbar"><Checkbox label="原始 Hex（保持输入字节）" checked={isRaw} onChange={selected=>{setIsRaw(selected);setSend(selected?'7E':'{"type":"heartbeat"}');}}>原始 Hex（保持输入字节）</Checkbox><Button isDisabled={!terminalId||run?.lifecycle==='finished'} onPress={()=>void perform(()=>adapter.call('runSend',{runId,terminalId,...(isRaw?{rawHex:send}:{body:JSON.parse(send)})}),'发送已提交，收发结果在当前终端中查看。')}>发送到所选终端</Button></div><JsonEditor label="手动报文" value={send} onChange={setSend} language={isRaw?'hex':'json'} rows={5}/></>}
   {activeTool==='scenario'&&<><ScenarioDetail {...{adapter,runId,terminalId,onError,stepPage,setStepPage,perform}}/><div className="project-toolbar"><Button isDisabled={!terminalId} onPress={()=>void perform(async()=>setObservation(await adapter.call('referenceSessions',{runId,terminalId,page:1,limit:20})))}>查询参考会话</Button><Button isDisabled={!terminalId} onPress={()=>void perform(async()=>setObservation(await adapter.call('referenceObserve',{runId,terminalId,enabled:true})))}>启用该终端参考观察</Button><Button isDisabled={!terminalId} onPress={()=>void perform(()=>adapter.call('referenceObserve',{runId,terminalId,enabled:false}))}>停止参考观察</Button></div>{observation&&<JsonView value={observation}/>}</>}
   {activeTool==='anomalies'&&<><p className="hint">当前页 {anomalies?`${anomalies.entries.length} 项`:'加载中…'}</p><div className="table-scroll"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="异常上下文"><Table.Header><Table.Column id="column-0" isRowHeader>终端</Table.Column><Table.Column id="column-1">异常</Table.Column><Table.Column id="column-2">发生 / 最近</Table.Column><Table.Column id="column-3">次数</Table.Column><Table.Column id="column-4">上下文</Table.Column></Table.Header><Table.Body>{anomalies?.entries.map(a=><Table.Row key={a.id}><Table.Cell><Button onPress={()=>{if(a.terminalId){selectTerminal(a.terminalId);setFocus(a.terminalId);setFocusRevision(n=>n+1);setFrom(a.firstAt);setUntil(a.lastAt);setFiltersOpen(true);}}}>{a.terminalId??'项目'}</Button></Table.Cell><Table.Cell>{a.kind}</Table.Cell><Table.Cell>{a.firstAt}<small>{a.lastAt}</small></Table.Cell><Table.Cell>{a.occurrences}</Table.Cell><Table.Cell><Button onPress={()=>void perform(async()=>setAnomaly(await adapter.call('runAnomaly',{runId,anomalyId:a.id})))}>查看前后文</Button>{a.truncated?' · 已截断':''}</Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table>{anomalies?.entries.length===0&&<Empty>当前页没有异常上下文。</Empty>}</div><div className="project-toolbar"><Button isDisabled={!anomalies?.next} onPress={()=>setAnomalyCursor(anomalies?.next??null)}>更早异常</Button><Button onPress={()=>setAnomalyCursor(null)}>最新异常</Button></div>{focus&&<p>已定位异常终端 {focus}，报文可按异常时间筛选。</p>}{anomaly?.state==='gap'?<p className="warning">异常上下文不可用：{anomaly.reason}</p>:anomaly?.state==='available'&&<><p>{anomaly.context.summary.truncated?'上下文不完整；部分证据未保留。':'已保留上下文'}</p><ul>{anomaly.context.events.map(event=><li key={event.id}><Button onPress={()=>void perform(async()=>setContextPacket(await adapter.call('runPacket',{runId,eventId:event.id})))}>{event.timestamp} · {event.terminalId} · {event.direction} · 0x{event.messageId?.toString(16)}</Button></li>)}</ul><JsonView value={anomaly.context}/></>}{contextPacket&&<JsonView value={contextPacket}/>}</>}
   {activeTool==='persistence'&&<><p className="hint">本次运行的保留、落盘与丢弃状态</p><JsonView value={{observation:monitor?.observation,packetPersistence:state.packetPersistence,health:run?.health}}/></>}
   {activeTool==='metrics'&&<MetricDetails key={terminalId} {...{adapter,runId,terminalId,from,until,onError}}/>}
   {activeTool==='frozen'&&<FrozenDetails adapter={adapter} runId={runId} onError={onError}/>}
 </ProjectToolTabs>
 </div>;
}
function MetricDetails({adapter,runId,terminalId,from,until,onError}:{adapter:ProjectAdapter;runId:string;terminalId:string;from:string;until:string;onError:(e:unknown)=>void}){
 const [before,setBefore]=useState<PacketCursor|null>(null);
 useEffect(()=>setBefore(null),[from,until]);
 const history=usePoll(()=>terminalId?adapter.call('runMetrics',{runId,query:{terminalId,from:from||null,until:until||null,before,limit:50}}):Promise.resolve(null),[adapter,runId,terminalId,from,until,before],onError,5000);
 return <><p className="hint">仅加载所选终端，每页最多 50 个时间桶。累计值不受历史清理影响。</p><div className="project-toolbar"><Button isDisabled={!history?.next} onPress={()=>setBefore(history?.next??null)}>更早指标</Button><Button isDisabled={!before} onPress={()=>setBefore(null)}>最新指标</Button></div>{history?.gaps.map(gap=><p className="warning" key={gap.reason}>指标缺口：{gap.reason} · {gap.firstAt} — {gap.lastAt}</p>)}<JsonView value={history}/></>;
}
function FrozenDetails({adapter,runId,onError}:{adapter:ProjectAdapter;runId:string;onError:(e:unknown)=>void}){const [frozen,setFrozen]=useState<Json>();useEffect(()=>{let alive=true;void adapter.call('runFrozen',{runId}).then(v=>{if(alive)setFrozen(v);}).catch(onError);return()=>{alive=false;};},[adapter,runId,onError]);return <JsonView value={frozen}/>;}
function ScenarioDetail({adapter,runId,terminalId,onError,stepPage,setStepPage,perform}:{adapter:ProjectAdapter;runId:string;terminalId:string;onError:(e:unknown)=>void;stepPage:number;setStepPage:(n:number)=>void;perform:Perform}){
 const page=usePoll(()=>terminalId?adapter.call('runScenario',{runId,terminalId,offset:stepPage*50,limit:50}):Promise.resolve(null),[adapter,runId,terminalId,stepPage],onError);
 return <><div className="project-toolbar"><Button isDisabled={stepPage===0} onPress={()=>setStepPage(stepPage-1)}>上一页步骤</Button><span>第 {stepPage+1} 页 · 共 {page?.total??0} 条</span><Button isDisabled={(stepPage+1)*50>=(page?.total??0)} onPress={()=>setStepPage(stepPage+1)}>下一页步骤</Button></div><JsonView value={page}/></>;
}
const historyTools=[['summary','运行摘要'],['report','运行报告'],['frozen','冻结配置']] as const;
type HistoryTool=(typeof historyTools)[number][0];
export interface ProjectHistoryState {offset?:number;runId?:string;tool?:HistoryTool}
const runStates:Record<string,string>={accepted:'已接受',running:'运行中',stopping:'停止中',finished:'已结束',passed:'通过',failed:'失败',cancelled:'已取消',interrupted:'已中断',healthy:'暂无异常记录',degraded:'有异常记录'};
export function ProjectHistory({adapter,projectId,state,setState,onRun,onError,perform}:{adapter:ProjectAdapter;projectId:string;state:ProjectHistoryState;setState:(state:ProjectHistoryState)=>void;onRun:(id:string)=>void;onError:(e:unknown)=>void;perform:Perform}){
 const offset=state.offset??0;const active=state.tool??'summary';
 const rows=usePoll(()=>adapter.call('runHistory',{projectId,offset,limit:20}),[adapter,projectId,offset],onError,3000);
 useEffect(()=>{if(!state.runId&&rows?.length)setState({...state,runId:rows[0].id});},[rows,state.runId]);
 const select=(runId:string)=>setState({...state,runId});
 return <section className="project-history"><div className="project-section-toolbar"><h3>运行记录</h3><span className="hint">每页 20 个运行段 · 选择记录查看下方详情</span></div><div className="table-scroll project-history-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="运行记录" selectionMode="single" selectionBehavior="replace" selectedKeys={state.runId?new Set([state.runId]):new Set()} onSelectionChange={keys=>{if(keys!=='all'){const key=[...keys][0];if(key!==undefined)select(String(key));}}}><Table.Header><Table.Column id="column-0" isRowHeader>运行 / 请求</Table.Column><Table.Column id="column-1">修订</Table.Column><Table.Column id="column-2">生命周期 / 结果</Table.Column><Table.Column id="column-3">异常记录</Table.Column><Table.Column id="column-4">创建时间</Table.Column><Table.Column id="column-5">恢复来源</Table.Column><Table.Column id="column-actions" aria-label="操作"/></Table.Header><Table.Body>{rows?.map(run=><Table.Row key={run.id} id={run.id}><Table.Cell><span className="history-run-identity" title={run.id}><Link className="mono history-run-link" aria-label={`查看运行 ${run.id}`} onPress={()=>select(run.id)}>{run.id}</Link></span><small className="history-request-id" title={run.requestId}>{run.requestId}</small></Table.Cell><Table.Cell>r{run.revision}</Table.Cell><Table.Cell>{runStates[run.lifecycle]} / {run.outcome?runStates[run.outcome]:'—'}</Table.Cell><Table.Cell><RunHealthBadge health={run.health}/></Table.Cell><Table.Cell>{new Date(run.createdAt).toLocaleString()}</Table.Cell><Table.Cell>{run.resumedFromRunId?<Link className="mono history-run-link" onPress={()=>{setState({...state,runId:run.resumedFromRunId!,tool:'summary'});}}>{run.resumedFromRunId}</Link>:'—'}</Table.Cell><Table.Cell><Button variant="ghost" aria-label={`打开运行 ${run.id} 的终端监控`} onPress={()=>onRun(run.id)}>终端监控</Button></Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table>{rows?.length===0&&<Empty>尚无运行历史。启动项目后会保留修订和结果。</Empty>}</div><div className="project-toolbar"><Button variant="ghost" isDisabled={offset===0} onPress={()=>setState({...state,offset:Math.max(0,offset-20)})}>上一页</Button><span>第 {offset/20+1} 页</span><Button variant="ghost" isDisabled={!rows||rows.length<20} onPress={()=>setState({...state,offset:offset+20})}>下一页</Button></div>
 <ProjectToolTabs label="运行历史工具" tabs={historyTools} active={active} onSelect={tool=>setState({...state,tool})} className="history-tools" panelClassName="history-tools-panel" context={state.runId?<span className="history-run-context"><code title={state.runId}>{state.runId}</code><Button variant="ghost" onPress={()=>onRun(state.runId!)}>打开终端监控</Button></span>:undefined}>
 {!state.runId?<Empty>选择上方的运行记录，查看摘要、报告或冻结配置。</Empty>:active==='summary'?<HistoryRunSummary key={state.runId} adapter={adapter} runId={state.runId} summary={rows?.find(run=>run.id===state.runId)} onSelect={id=>setState({...state,runId:id,tool:'summary'})} onError={onError}/>:<HistoryRunDocument key={`${state.runId}:${active}`} adapter={adapter} runId={state.runId} kind={active} lifecycle={rows?.find(run=>run.id===state.runId)?.lifecycle} onError={onError} perform={perform}/>}
 </ProjectToolTabs></section>;
}
function HistoryRunSummary({adapter,runId,summary,onSelect,onError}:{adapter:ProjectAdapter;runId:string;summary?:ProjectRunSummary;onSelect:(id:string)=>void;onError:(e:unknown)=>void}){
 const [remote,setRemote]=useState<ProjectRunSummary>();
 useEffect(()=>{if(summary)return;let alive=true;void adapter.call('runGet',{runId}).then(run=>{if(alive)setRemote(run);}).catch(e=>{if(alive)onError(e);});return()=>{alive=false;};},[adapter,runId,summary,onError]);
 const run=summary??remote;if(!run)return <Empty>正在读取运行摘要…</Empty>;
 return <dl className="project-facts history-run-facts"><dt>运行段</dt><dd className="mono">{run.id}</dd><dt>状态与结果</dt><dd>{runStates[run.lifecycle]} · {run.outcome?runStates[run.outcome]:'尚无最终结果'} <RunHealthBadge health={run.health}/><RunHealthSummary run={run}/></dd><dt>配置修订</dt><dd>r{run.revision} · 接受启动时冻结，后续保存不改变本次运行</dd><dt>创建 / 更新</dt><dd>{new Date(run.createdAt).toLocaleString()} / {new Date(run.updatedAt).toLocaleString()}</dd><dt>截止时间</dt><dd>{run.deadlineAt?new Date(run.deadlineAt).toLocaleString():'持续运行'}</dd><dt>恢复来源</dt><dd>{run.resumedFromRunId?<Link className="mono history-run-link" onPress={()=>onSelect(run.resumedFromRunId!)}>{run.resumedFromRunId}</Link>:'独立启动，无恢复来源'}</dd><dt>控制请求</dt><dd className="mono">{run.requestId}</dd></dl>;
}
function HistoryRunDocument({adapter,runId,kind,lifecycle,onError,perform}:{adapter:ProjectAdapter;runId:string;kind:'report'|'frozen';lifecycle?:ProjectRunSummary['lifecycle'];onError:(e:unknown)=>void;perform:Perform}){
 const [document,setDocument]=useState<{value:Json}>();const [revision,setRevision]=useState(0);const [failed,setFailed]=useState(false);const [pending,setPending]=useState(false);
 useEffect(()=>{let alive=true;setDocument(undefined);setFailed(false);setPending(false);async function load(){try{if(kind==='report'&&(lifecycle??(await adapter.call('runGet',{runId})).lifecycle)!=='finished'){if(alive)setPending(true);return;}const value=await adapter.call(kind==='report'?'runReport':'runFrozen',{runId});if(alive)setDocument({value});}catch(e){if(alive){setFailed(true);onError(e);}}}void load();return()=>{alive=false;};},[adapter,runId,kind,kind==='report'?lifecycle:undefined,revision,onError]);
 return <><div className="project-toolbar"><span className="hint">{kind==='report'?'运行结束后生成最终报告，打开时读取。':'接受启动时的配置快照，与当前项目草稿独立。'}</span><Button onPress={()=>setRevision(value=>value+1)}>刷新{kind==='report'?'报告':'配置'}</Button><Button isDisabled={!document} onPress={()=>void perform(()=>adapter.saveFile(`${kind}-${runId}.json`,JSON.stringify(document!.value,null,2)))}>下载{kind==='report'?'报告':'冻结配置'}</Button></div>{document?<JsonView value={document.value}/>:<Empty>{pending?'此运行尚未结束，最终报告待生成。可切换到运行摘要或打开终端监控。':failed?'读取失败，可点击刷新重试。':'正在读取…'}</Empty>}</>;
}
