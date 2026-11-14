import {useEffect,useState} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Drawer} from '@heroui/react/drawer';
import {Table} from '@heroui/react/table';
import {ArrowUpRight,Check,Clock3,FileClock,FileText,GitBranch,History,LockKeyhole,Monitor,Square,X} from 'lucide-react';
import type {Json,ProjectRunSummary} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Link} from './ui';
import {JsonView,type Perform} from './components';
import {InlineAlert} from './inline-alert';
import {formatDateTime} from './display-time';
import {PageNavigation} from './page-navigation';
import {ProjectToolTabs} from './project-tool-tabs';
import {RunHealthBadge,RunHealthSummary} from './project-run-health';
import {useProjectPoll as usePoll} from './project-poll';
import {ViewStateScope,useViewState} from './view-state';
import './project-history.css';

const historyTools=[['summary','运行摘要'],['report','运行报告'],['frozen','冻结配置']] as const;
type HistoryTool=(typeof historyTools)[number][0];
export interface ProjectHistoryState {offset?:number;runId?:string;tool?:HistoryTool;detailsOpen?:boolean}
const runStates:Record<string,string>={accepted:'已接受',running:'运行中',stopping:'停止中',finished:'已结束',passed:'通过',failed:'失败',cancelled:'已取消',interrupted:'已中断'};

function RunResult({run}:{run:ProjectRunSummary}){
 const value=run.lifecycle==='finished'?run.outcome:run.lifecycle;
 const tone=value==='passed'||value==='running'?'success':value==='failed'?'danger':value==='interrupted'||value==='stopping'?'warning':value==='accepted'?'accent':'default';
 const Icon=value==='passed'?Check:value==='failed'||value==='interrupted'?X:value==='cancelled'?Square:Clock3;
 return <Chip size="sm" variant="soft" color={tone}><Icon size={12} aria-hidden="true"/>{value?runStates[value]??value:'结果未提供'}</Chip>;
}

export function ProjectHistory({adapter,projectId,state,setState,onRun,onError,perform}:{adapter:ProjectAdapter;projectId:string;state:ProjectHistoryState;setState:(state:ProjectHistoryState)=>void;onRun:(id:string)=>void;onError:(e:unknown)=>void;perform:Perform}){
 const offset=state.offset??0,active=state.tool??'summary';
 const history=usePoll(()=>adapter.call('runHistory',{projectId,offset,limit:20}),[adapter,projectId,offset],onError,3000);
 const rows=history?.entries,currentOffset=history?.offset??offset;
 useEffect(()=>{if(!history)return;const runId=state.runId??history.entries[0]?.id;if(history.offset!==offset||runId!==state.runId)setState({...state,offset:history.offset,runId});},[history,offset,state.runId]);
 const select=(runId:string,tool=active)=>setState({...state,runId,tool,detailsOpen:true});
 const summary=rows?.find(run=>run.id===state.runId);
 return <section className="project-history" aria-label="项目运行历史">
  <header className="history-heading"><div className="history-heading-icon"><History size={20}/></div><div><h2>运行历史</h2><p>每次启动或恢复都会创建独立运行段，点击记录查看详情。</p></div><Chip size="sm" variant="soft" color="accent">{history?`${history.total.toLocaleString('zh-CN')} 个运行段`:'读取中'}</Chip></header>
  <Table variant="primary" className="wb-table project-history-table"><Table.ScrollContainer><Table.Content aria-label="运行记录" selectionMode="none">
   <Table.Header><Table.Column id="identity" isRowHeader>运行时间 / 标识</Table.Column><Table.Column id="result">执行结果</Table.Column><Table.Column id="health">记录与告警</Table.Column><Table.Column id="config">配置 / 来源</Table.Column><Table.Column id="actions" aria-label="运行操作"/></Table.Header>
   <Table.Body renderEmptyState={()=><div className="history-empty"><InlineAlert status="accent" role="status" title={history?'暂无运行记录':'正在读取运行历史'}>{!history?'正在读取此项目的运行记录。':history.total===0?'启动项目后，可以在这里回看每次运行的配置、结果和报告。':'当前页没有记录，请选择其他页。'}</InlineAlert></div>}>
    {rows?.map(run=><Table.Row key={run.id} id={run.id} className={state.runId===run.id?'history-row-current':''} onAction={()=>select(run.id)}>
     <Table.Cell><div className="history-identity"><Link className="history-time-link" aria-current={state.runId===run.id?'true':undefined} aria-label={`查看运行 ${run.id}`} onPress={()=>select(run.id)}><time dateTime={run.createdAt}>{formatDateTime(run.createdAt)}</time></Link><code className="history-run-id" title={run.id}>{run.id}</code></div></Table.Cell>
     <Table.Cell><div className="history-cell-stack"><RunResult run={run}/><small>{runStates[run.lifecycle]}</small></div></Table.Cell>
     <Table.Cell><RunHealthBadge health={run.health}/></Table.Cell>
     <Table.Cell><div className="history-cell-stack"><Chip size="sm" variant="soft" color="accent">r{run.revision}</Chip>{run.resumedFromRunId?<Link className="history-recovery-link" aria-label={`查看恢复来源 ${run.resumedFromRunId}`} onPress={()=>select(run.resumedFromRunId!,'summary')}><GitBranch size={12}/>恢复运行<ArrowUpRight size={12}/></Link>:<small>独立启动</small>}</div></Table.Cell>
     <Table.Cell><Button variant="ghost" tone="accent" aria-label={`打开运行 ${run.id} 的终端监控`} onPress={()=>onRun(run.id)}><Monitor size={14}/>终端监控</Button></Table.Cell>
    </Table.Row>)}
   </Table.Body>
  </Table.Content></Table.ScrollContainer><Table.Footer className="history-pagination"><PageNavigation label="运行历史分页" page={Math.floor(currentOffset/(history?.limit??20))} pageCount={history?Math.ceil(history.total/history.limit):undefined} isDisabled={!history} onPageChange={page=>setState({...state,offset:page*(history?.limit??20)})} summary={history?`共 ${history.total.toLocaleString('zh-CN')} 条 · 第 ${Math.floor(currentOffset/history.limit)+1} / ${Math.max(1,Math.ceil(history.total/history.limit))} 页 · 每页 ${history.limit} 条`:'正在读取记录总数…'}/></Table.Footer></Table>
  <Drawer.Backdrop isOpen={Boolean(state.detailsOpen&&state.runId)} onOpenChange={detailsOpen=>setState({...state,detailsOpen})}><Drawer.Content placement="right"><Drawer.Dialog className="history-detail-drawer" aria-label="历史运行详情"><Drawer.Header><div><Drawer.Heading><FileClock size={18}/>历史运行详情</Drawer.Heading><p className="history-run-context mono">{state.runId}</p></div><Button variant="ghost" isIconOnly aria-label="关闭历史运行详情" onPress={()=>setState({...state,detailsOpen:false})}><X size={16}/></Button></Drawer.Header><Drawer.Body>{state.detailsOpen&&state.runId&&<ProjectToolTabs label="运行历史工具" tabs={historyTools} active={active} onSelect={tool=>setState({...state,tool})} className="history-tools" panelClassName="history-tools-panel">
   <ViewStateScope key={state.runId} name={`run:${state.runId}`}>
    {active==='summary'?<HistoryRunSummary key={state.runId} adapter={adapter} runId={state.runId} summary={summary} onSelect={id=>setState({...state,runId:id,tool:'summary'})} onError={onError} cards/>:<HistoryRunDocument key={`${state.runId}:${active}`} adapter={adapter} runId={state.runId} kind={active} lifecycle={summary?.lifecycle} onError={onError} perform={perform}/>}</ViewStateScope>
  </ProjectToolTabs>}</Drawer.Body><Drawer.Footer><span className="hint">配置快照与当前项目草稿独立。</span><Button tone="accent" onPress={()=>{setState({...state,detailsOpen:false});if(state.runId)onRun(state.runId);}}><Monitor size={14}/>打开终端监控</Button></Drawer.Footer></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </section>;
}

function HistorySummaryCards({run,onSelect}:{run:ProjectRunSummary;onSelect?:(id:string)=>void}){
 return <div className="history-summary-cards">
  <Card className="history-summary-card history-result-card"><Card.Header><Card.Title><Check size={15}/>执行结果</Card.Title><div className="history-result-badges"><RunResult run={run}/><RunHealthBadge health={run.health}/></div></Card.Header><Card.Content><p className="hint">{run.lifecycle==='finished'?'本运行段已结束。':'此运行段尚未结束，最终结果和报告待生成。'}</p><RunHealthSummary run={run}/></Card.Content></Card>
  <Card className="history-summary-card"><Card.Header><Card.Title><Clock3 size={15}/>时间信息</Card.Title></Card.Header><Card.Content><dl className="history-summary-facts"><dt>创建时间</dt><dd><time>{formatDateTime(run.createdAt)}</time></dd><dt>最近更新</dt><dd><time>{formatDateTime(run.updatedAt)}</time></dd><dt>截止时间</dt><dd>{run.deadlineAt?<time>{formatDateTime(run.deadlineAt)}</time>:'未设置截止时间'}</dd></dl></Card.Content></Card>
  <Card className="history-summary-card"><Card.Header><Card.Title><GitBranch size={15}/>配置与来源</Card.Title><Chip size="sm" variant="soft" color="accent"><LockKeyhole size={12}/>只读快照</Chip></Card.Header><Card.Content><dl className="history-summary-facts"><dt>配置修订</dt><dd><Chip size="sm" variant="soft" color="accent">r{run.revision}</Chip></dd><dt>恢复来源</dt><dd>{run.resumedFromRunId?onSelect?<Link className="mono" onPress={()=>onSelect(run.resumedFromRunId!)}>{run.resumedFromRunId}<ArrowUpRight size={12}/></Link>:<code>{run.resumedFromRunId}</code>:'独立启动，无恢复来源'}</dd></dl><p className="hint">接受启动时冻结，后续保存不会改变本次运行。</p></Card.Content></Card>
  <Card className="history-summary-card"><Card.Header><Card.Title><FileText size={15}/>运行与请求标识</Card.Title></Card.Header><Card.Content><dl className="history-summary-facts"><dt>运行段</dt><dd><code>{run.id}</code></dd><dt>控制请求</dt><dd><code>{run.requestId}</code></dd></dl></Card.Content></Card>
 </div>;
}

export function HistoryRunSummary({adapter,runId,summary,onSelect,onError,healthDetails=true,cards=false}:{adapter:ProjectAdapter;runId:string;summary?:ProjectRunSummary;healthDetails?:boolean;cards?:boolean;onSelect?:(id:string)=>void;onError:(e:unknown)=>void}){
 const [remote,setRemote]=useViewState<ProjectRunSummary>(`summary:${runId}`);
 useEffect(()=>{if(summary)return;let alive=true;void adapter.call('runGet',{runId}).then(run=>{if(alive)setRemote(run);}).catch(e=>{if(alive)onError(e);});return()=>{alive=false;};},[adapter,runId,summary,onError]);
 const run=summary??remote;if(!run)return <InlineAlert status="accent" role="status" title="正在读取运行摘要">仅加载此运行段的摘要信息。</InlineAlert>;
 if(cards)return <HistorySummaryCards run={run} onSelect={onSelect}/>;
 return <dl className="project-facts history-run-facts"><dt>运行段</dt><dd className="mono">{run.id}</dd><dt>状态与结果</dt><dd>{runStates[run.lifecycle]} · {run.outcome?runStates[run.outcome]:'尚无最终结果'} <RunHealthBadge health={run.health}/>{healthDetails&&<RunHealthSummary run={run}/>}</dd><dt>配置修订</dt><dd>r{run.revision} · 接受启动时冻结，后续保存不改变本次运行</dd><dt>创建 / 更新</dt><dd>{formatDateTime(run.createdAt)} / {formatDateTime(run.updatedAt)}</dd><dt>截止时间</dt><dd>{run.deadlineAt?formatDateTime(run.deadlineAt):'持续运行'}</dd><dt>恢复来源</dt><dd>{run.resumedFromRunId?onSelect?<Link className="mono history-run-link" onPress={()=>onSelect(run.resumedFromRunId!)}>{run.resumedFromRunId}</Link>:<code>{run.resumedFromRunId}</code>:'独立启动，无恢复来源'}</dd><dt>控制请求</dt><dd className="mono">{run.requestId}</dd></dl>;
}
function HistoryRunDocument({adapter,runId,kind,lifecycle,onError,perform}:{adapter:ProjectAdapter;runId:string;kind:'report'|'frozen';lifecycle?:ProjectRunSummary['lifecycle'];onError:(e:unknown)=>void;perform:Perform}){
 const [document,setDocument]=useViewState<{value:Json}|undefined>(`document:${runId}:${kind}`,undefined,'data');const [revision,setRevision]=useState(0);const [failed,setFailed]=useState(false);const [pending,setPending]=useState(false);
 useEffect(()=>{let alive=true;setFailed(false);setPending(false);async function load(){try{if(kind==='report'&&(lifecycle??(await adapter.call('runGet',{runId})).lifecycle)!=='finished'){if(alive)setPending(true);return;}const value=await adapter.call(kind==='report'?'runReport':'runFrozen',{runId});if(alive)setDocument({value});}catch(e){if(alive){setFailed(true);onError(e);}}}void load();return()=>{alive=false;};},[adapter,runId,kind,kind==='report'?lifecycle:undefined,revision,onError]);
 return <><div className="project-toolbar"><span className="hint">{kind==='report'?'运行结束后生成最终报告，打开时读取。':'接受启动时的配置快照，与当前项目草稿独立。'}</span><Button onPress={()=>setRevision(value=>value+1)}>刷新{kind==='report'?'报告':'配置'}</Button><Button isDisabled={!document} onPress={()=>void perform(()=>adapter.saveFile(`${kind}-${runId}.json`,JSON.stringify(document!.value,null,2)))}>下载{kind==='report'?'报告':'冻结配置'}</Button></div>{document?<JsonView value={document.value}/>:<InlineAlert status={failed?'warning':'accent'} role="status" title={pending?'最终报告待生成':failed?'暂时无法读取':'正在读取'}>{pending?'此运行尚未结束，可切换到运行摘要或打开终端监控。':failed?'可点击刷新重试。':'仅加载当前运行段的所选内容。'}</InlineAlert>}</>;
}
