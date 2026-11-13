import {useViewState,ViewStateScope} from './view-state';
import {formatDateTime} from './display-time';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Download,Info,X} from 'lucide-react';
import {Drawer} from '@heroui/react/drawer';
import {Button,Link} from './ui';
import {useEffect,useMemo,useState} from 'react';
import type {HostAdapter,Json,Operations,ProjectRunSummary,ProjectSummary} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {HostError} from './contracts';
import {ProjectTerminalWorkspace,type MonitorFocus} from './project-terminal-workspace';
import {Empty,JsonView,type Perform} from './components';
import {InlineAlert} from './inline-alert';
import {object} from './terminal-traffic';
import {ProjectToolTabs} from './project-tool-tabs';
import {ProjectControlBar,ProjectControlResult} from './project-control-result';
import {runLifecycleLabels} from './project-health';
import {RunHealthBadge,RunHealthSummary} from './project-run-health';
import type {ProjectControlReceipt} from './project-state';
import {RecordingStatus} from './project-recording';
import {useProjectPoll as usePoll} from './project-poll';
import {PageNavigation} from './page-navigation';
import {AnomalyTool} from './project-anomaly-tool';
import {FrozenTool} from './project-frozen-tool';
export function projectCodecAdapter(adapter:ProjectAdapter,runId?:string):HostAdapter {
 return {kind:adapter.kind,
  async call(operation,input){let result:unknown;const data=input as Record<string,unknown>;
   switch(operation){
    case 'codecEncode':result=await adapter.call('codecEncode',input as Operations['codecEncode']['input']);break;
    case 'codecDecode':result=await adapter.call('codecDecode',input as Operations['codecDecode']['input']);break;
    case 'event':{
     if(!runId)throw new Error('请先选择当前项目的运行。');
     const body=await adapter.call('runPacket',{runId,eventId:String(data.eventId)});
     if(body.state==='gap')throw new Error(`报文已清理或不可用：${body.reason}`);result=body.entry;break;
    }
    default:throw new HostError({category:'configuration',message:'此操作需要明确的项目上下文。'});
   }
   return result as never;
  },subscribe:()=>()=>{},openFile:()=>adapter.openFile(),saveFile:(name,content)=>adapter.saveFile(name,content),preference:async()=>null,setPreference:async()=>{},
 };
}
const runTools=[['summary','运行摘要'],['anomalies','异常上下文'],['persistence','保留与落盘'],['frozen','冻结配置'],['control','控制结果']] as const;
type RunTool=(typeof runTools)[number][0];
export function ProjectMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId?:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 if(!runId)return <div className="project-monitor"><ProjectControlBar project={project} receipt={controlResult}/><InlineAlert status="accent" role="status" className="monitor-empty-notice" title="当前没有活动运行">点击顶部“启动”开始模拟，终端状态与收发报文会显示在这里。已结束的运行可从“运行历史”查看。</InlineAlert></div>;
 return <ViewStateScope name={`run:${runId}`}><RunningMonitor key={runId} {...{adapter,runId,project,controlResult,perform,onError}}/></ViewStateScope>;
}
function RunningMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 const monitor=usePoll(()=>adapter.call('runMonitor',{runId}),[adapter,runId],onError,1000,'monitor');
 const [open,setOpen]=useState(false),[tool,setTool]=useViewState<RunTool>('runTool','summary');
 const [focus,setFocus]=useViewState<MonitorFocus>('anomalyFocus');
 const show=(value:RunTool)=>{setTool(value);setOpen(true);};
 const run=monitor?.run,state=object(monitor?.snapshot),all=Array.isArray(state.terminals)?state.terminals:[];
 const traffic=object(object(object(state.metrics).total).traffic);
 const codec=useMemo(()=>projectCodecAdapter(adapter,runId),[adapter,runId]);
 const metrics=[['在线终端',`${all.filter(t=>object(t).state==='online').length} / ${all.length}`,'实时','success'],['成功交互',traffic.successfulOperations,'累计','accent'],['确认位置点',traffic.confirmedPositionPoints,'累计','accent'],['失败操作',traffic.failedOperations,'累计',Number(traffic.failedOperations)>0?'danger':'default']] as const;
 return <div className="project-monitor monitor-workspace">
  <header className="monitor-run-toolbar" aria-label="本次运行摘要"><Chip size="sm" variant="soft" color={run?.lifecycle==='running'?'success':'default'}>{run?runLifecycleLabels[run.lifecycle]:'读取运行状态…'}</Chip><div className="monitor-summary-metrics" role="group" aria-label="本次运行指标">{metrics.map(([name,value,scope,tone])=><div key={name} className="monitor-summary-metric" role="group" aria-label={name} title={`${scope==='累计'?'本次运行累计，独立于详情保留':'当前连接状态'} · ${name}`}><span>{name}</span><strong data-tone={tone}>{value===undefined?'—':String(value)}</strong><small>{scope}</small></div>)}</div><div className="monitor-run-actions">{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={()=>show('anomalies')} onShowRecording={()=>show('persistence')} compact trigger={<Info size={14}/>} triggerIconOnly/>}<Button variant="ghost" onPress={()=>show('summary')}><Info size={14}/>运行详情</Button><Button variant="ghost" title="下载当前运行报告" onPress={()=>void perform(async()=>adapter.saveFile(`report-${runId}.json`,JSON.stringify(await adapter.call('runReport',{runId}),null,2)))}><Download size={14}/>下载报告</Button></div></header>
  <ProjectTerminalWorkspace {...{adapter,runId,monitor,focus,perform,onError}} codecAdapter={codec} onShowRecording={()=>show('persistence')}/>
  <Drawer.Backdrop isOpen={open} onOpenChange={setOpen}><Drawer.Content placement="right"><Drawer.Dialog className="monitor-run-drawer" aria-label="运行详情"><Drawer.Header><div><Drawer.Heading>运行详情</Drawer.Heading><p className="hint">{project.name} · 本次运行 · 所有终端</p></div><Button variant="ghost" isIconOnly aria-label="关闭运行详情" onPress={()=>setOpen(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>{open&&<ProjectToolTabs label="运行详情工具" tabs={runTools} active={tool} onSelect={setTool} className="monitor-run-tools" regionLabel="运行工具区">
   {tool==='summary'&&<><HistoryRunSummary {...{adapter,runId,onError}} summary={run} healthDetails={false}/>{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={()=>setTool('anomalies')} onShowRecording={()=>setTool('persistence')}/>}</>}
   {tool==='anomalies'&&<AnomalyTool {...{adapter,runId,onError}} onFocus={(id,from,until)=>{setFocus(previous=>({id,from,until,revision:(previous?.revision??0)+1}));setOpen(false);}}/>}
   {tool==='persistence'&&<RecordingStatus monitor={monitor}/>}
   {tool==='frozen'&&<FrozenTool {...{adapter,runId,onError}}/>}
   {tool==='control'&&<ProjectControlResult project={project} receipt={controlResult}/>}
  </ProjectToolTabs>}</Drawer.Body><Drawer.Footer><span className="hint">运行级信息，独立于当前选中的终端。</span><Button onPress={()=>setOpen(false)}>返回监控</Button></Drawer.Footer></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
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
function HistoryRunSummary({adapter,runId,summary,onSelect,onError,healthDetails=true}:{adapter:ProjectAdapter;runId:string;summary?:ProjectRunSummary;healthDetails?:boolean;onSelect?:(id:string)=>void;onError:(e:unknown)=>void}){
 const [remote,setRemote]=useViewState<ProjectRunSummary>(`summary:${runId}`);
 useEffect(()=>{if(summary)return;let alive=true;void adapter.call('runGet',{runId}).then(run=>{if(alive)setRemote(run);}).catch(e=>{if(alive)onError(e);});return()=>{alive=false;};},[adapter,runId,summary,onError]);
 const run=summary??remote;if(!run)return <Empty>正在读取运行摘要…</Empty>;
 return <dl className="project-facts history-run-facts"><dt>运行段</dt><dd className="mono">{run.id}</dd><dt>状态与结果</dt><dd>{runStates[run.lifecycle]} · {run.outcome?runStates[run.outcome]:'尚无最终结果'} <RunHealthBadge health={run.health}/>{healthDetails&&<RunHealthSummary run={run}/>}</dd><dt>配置修订</dt><dd>r{run.revision} · 接受启动时冻结，后续保存不改变本次运行</dd><dt>创建 / 更新</dt><dd>{formatDateTime(run.createdAt)} / {formatDateTime(run.updatedAt)}</dd><dt>截止时间</dt><dd>{run.deadlineAt?formatDateTime(run.deadlineAt):'持续运行'}</dd><dt>恢复来源</dt><dd>{run.resumedFromRunId?onSelect?<Link className="mono history-run-link" onPress={()=>onSelect(run.resumedFromRunId!)}>{run.resumedFromRunId}</Link>:<code>{run.resumedFromRunId}</code>:'独立启动，无恢复来源'}</dd><dt>控制请求</dt><dd className="mono">{run.requestId}</dd></dl>;
}
function HistoryRunDocument({adapter,runId,kind,lifecycle,onError,perform}:{adapter:ProjectAdapter;runId:string;kind:'report'|'frozen';lifecycle?:ProjectRunSummary['lifecycle'];onError:(e:unknown)=>void;perform:Perform}){
 const [document,setDocument]=useViewState<{value:Json}|undefined>(`document:${runId}:${kind}`,undefined,'data');const [revision,setRevision]=useState(0);const [failed,setFailed]=useState(false);const [pending,setPending]=useState(false);
 useEffect(()=>{let alive=true;setFailed(false);setPending(false);async function load(){try{if(kind==='report'&&(lifecycle??(await adapter.call('runGet',{runId})).lifecycle)!=='finished'){if(alive)setPending(true);return;}const value=await adapter.call(kind==='report'?'runReport':'runFrozen',{runId});if(alive)setDocument({value});}catch(e){if(alive){setFailed(true);onError(e);}}}void load();return()=>{alive=false;};},[adapter,runId,kind,kind==='report'?lifecycle:undefined,revision,onError]);
 return <><div className="project-toolbar"><span className="hint">{kind==='report'?'运行结束后生成最终报告，打开时读取。':'接受启动时的配置快照，与当前项目草稿独立。'}</span><Button onPress={()=>setRevision(value=>value+1)}>刷新{kind==='report'?'报告':'配置'}</Button><Button isDisabled={!document} onPress={()=>void perform(()=>adapter.saveFile(`${kind}-${runId}.json`,JSON.stringify(document!.value,null,2)))}>下载{kind==='report'?'报告':'冻结配置'}</Button></div>{document?<JsonView value={document.value}/>:<Empty>{pending?'此运行尚未结束，最终报告待生成。可切换到运行摘要或打开终端监控。':failed?'读取失败，可点击刷新重试。':'正在读取…'}</Empty>}</>;
}
