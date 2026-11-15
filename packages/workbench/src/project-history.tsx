import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {formatNumber} from './localization.ts';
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

const historyTools=[['summary','summary'],['report','report'],['frozen','frozen']] as const;
type HistoryTool=(typeof historyTools)[number][0];
export interface ProjectHistoryState {offset?:number;runId?:string;tool?:HistoryTool;detailsOpen?:boolean}
const runStates:Record<string,string>={get accepted(){return t('monitor:history.accepted');},get running(){return t('monitor:history.running');},get stopping(){return t('monitor:history.stopping');},get finished(){return t('monitor:history.finished');},get passed(){return t('monitor:history.passed');},get failed(){return t('monitor:history.failed');},get cancelled(){return t('monitor:history.cancelled');},get interrupted(){return t('monitor:history.interrupted');}};

function RunResult({run}:{run:ProjectRunSummary}){
 useWorkbenchTranslation();
 const value=run.lifecycle==='finished'?run.outcome:run.lifecycle;
 const tone=value==='passed'||value==='running'?'success':value==='failed'?'danger':value==='interrupted'||value==='stopping'?'warning':value==='accepted'?'accent':'default';
 const Icon=value==='passed'?Check:value==='failed'||value==='interrupted'?X:value==='cancelled'?Square:Clock3;
 return <Chip size="sm" variant="soft" color={tone}><Icon size={12} aria-hidden="true"/>{value?runStates[value]??value:t('monitor:history.noResult')}</Chip>;
}

export function ProjectHistory({adapter,projectId,state,setState,onRun,onError,perform}:{adapter:ProjectAdapter;projectId:string;state:ProjectHistoryState;setState:(state:ProjectHistoryState)=>void;onRun:(id:string)=>void;onError:(e:unknown)=>void;perform:Perform}){
 useWorkbenchTranslation();
 const offset=state.offset??0,active=state.tool??'summary';
 const history=usePoll(()=>adapter.call('runHistory',{projectId,offset,limit:20}),[adapter,projectId,offset],onError,3000);
 const rows=history?.entries,currentOffset=history?.offset??offset;
 useEffect(()=>{if(!history)return;const runId=state.runId??history.entries[0]?.id;if(history.offset!==offset||runId!==state.runId)setState({...state,offset:history.offset,runId});},[history,offset,state.runId]);
 const select=(runId:string,tool=active)=>setState({...state,runId,tool,detailsOpen:true});
 const summary=rows?.find(run=>run.id===state.runId);
 return <section className="project-history" aria-label={t('monitor:history.project')}>
  <header className="history-heading"><div className="history-heading-icon"><History size={20}/></div><div><h2>{t('monitor:history.title')}</h2><p>{t('monitor:history.intro')}</p></div><Chip size="sm" variant="soft" color="accent">{history?t('monitor:history.count',{count:formatNumber(history.total)}):t('monitor:history.loading')}</Chip></header>
  <Table variant="primary" className="wb-table project-history-table"><Table.ScrollContainer><Table.Content aria-label={t('monitor:history.records')} selectionMode="none">
   <Table.Header><Table.Column id="identity" isRowHeader>{t('monitor:history.identity')}</Table.Column><Table.Column id="result">{t('monitor:history.result')}</Table.Column><Table.Column id="health">{t('monitor:history.health')}</Table.Column><Table.Column id="config">{t('monitor:history.config')}</Table.Column><Table.Column id="actions" aria-label={t('monitor:history.actions')}/></Table.Header>
   <Table.Body renderEmptyState={()=><div className="history-empty"><InlineAlert status="accent" role="status" title={history?t('monitor:history.empty'):t('monitor:history.loadingHistory')}>{!history?t('monitor:history.loadingRecords'):history.total===0?t('monitor:history.startHint'):t('monitor:history.emptyPage')}</InlineAlert></div>}>
    {rows?.map(run=><Table.Row key={run.id} id={run.id} className={state.runId===run.id?'history-row-current':''} onAction={()=>select(run.id)}>
     <Table.Cell><div className="history-identity"><Link className="history-time-link" aria-current={state.runId===run.id?'true':undefined} aria-label={t('monitor:history.viewRun',{id:run.id})} onPress={()=>select(run.id)}><time dateTime={run.createdAt}>{formatDateTime(run.createdAt)}</time></Link><code className="history-run-id" title={run.id}>{run.id}</code></div></Table.Cell>
     <Table.Cell><div className="history-cell-stack"><RunResult run={run}/><small>{runStates[run.lifecycle]}</small></div></Table.Cell>
     <Table.Cell><RunHealthBadge health={run.health}/></Table.Cell>
     <Table.Cell><div className="history-cell-stack"><Chip size="sm" variant="soft" color="accent">r{run.revision}</Chip>{run.resumedFromRunId?<Link className="history-recovery-link" aria-label={t('monitor:history.viewSource',{id:run.resumedFromRunId})} onPress={()=>select(run.resumedFromRunId!,'summary')}><GitBranch size={12}/>{t('monitor:history.resumed')}<ArrowUpRight size={12}/></Link>:<small>{t('monitor:history.independent')}</small>}</div></Table.Cell>
     <Table.Cell><Button variant="ghost" tone="accent" aria-label={t('monitor:history.openAccessible',{id:run.id})} onPress={()=>onRun(run.id)}><Monitor size={14}/>{t('monitor:history.monitor')}</Button></Table.Cell>
    </Table.Row>)}
   </Table.Body>
  </Table.Content></Table.ScrollContainer><Table.Footer className="history-pagination"><PageNavigation label={t('monitor:history.pages')} page={Math.floor(currentOffset/(history?.limit??20))} pageCount={history?Math.ceil(history.total/history.limit):undefined} isDisabled={!history} onPageChange={page=>setState({...state,offset:page*(history?.limit??20)})} summary={history?t('monitor:history.pageSummary',{total:formatNumber(history.total),page:Math.floor(currentOffset/history.limit)+1,pages:Math.max(1,Math.ceil(history.total/history.limit)),limit:history.limit}):t('monitor:history.loadingTotal')}/></Table.Footer></Table>
  <Drawer.Backdrop isOpen={Boolean(state.detailsOpen&&state.runId)} onOpenChange={detailsOpen=>setState({...state,detailsOpen})}><Drawer.Content placement="right"><Drawer.Dialog className="history-detail-drawer" aria-label={t('monitor:history.details')}><Drawer.Header><div><Drawer.Heading><FileClock size={18}/>{t('monitor:history.details')}</Drawer.Heading><p className="history-run-context mono">{state.runId}</p></div><Button variant="ghost" isIconOnly aria-label={t('monitor:history.close')} onPress={()=>setState({...state,detailsOpen:false})}><X size={16}/></Button></Drawer.Header><Drawer.Body>{state.detailsOpen&&state.runId&&<ProjectToolTabs stateId="history-tools" label={t('monitor:history.tools')} tabs={historyTools.map(([id,key])=>[id,t(`monitor:history.${key}`)] as const)} active={active} onSelect={tool=>setState({...state,tool})} className="history-tools" panelClassName="history-tools-panel">
   <ViewStateScope key={state.runId} name={`run:${state.runId}`}>
    {active==='summary'?<HistoryRunSummary key={state.runId} adapter={adapter} runId={state.runId} summary={summary} onSelect={id=>setState({...state,runId:id,tool:'summary'})} onError={onError} cards/>:<HistoryRunDocument key={`${state.runId}:${active}`} adapter={adapter} runId={state.runId} kind={active} lifecycle={summary?.lifecycle} onError={onError} perform={perform}/>}</ViewStateScope>
  </ProjectToolTabs>}</Drawer.Body><Drawer.Footer><span className="hint">{t('monitor:history.snapshotHint')}</span><Button tone="accent" onPress={()=>{setState({...state,detailsOpen:false});if(state.runId)onRun(state.runId);}}><Monitor size={14}/>{t('monitor:history.openMonitor')}</Button></Drawer.Footer></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </section>;
}

function HistorySummaryCards({run,onSelect}:{run:ProjectRunSummary;onSelect?:(id:string)=>void}){
 useWorkbenchTranslation();
 return <div className="history-summary-cards">
  <Card className="history-summary-card history-result-card"><Card.Header><Card.Title><Check size={15}/>{t('monitor:history.result')}</Card.Title><div className="history-result-badges"><RunResult run={run}/><RunHealthBadge health={run.health}/></div></Card.Header><Card.Content><p className="hint">{run.lifecycle==='finished'?t('monitor:history.ended'):t('monitor:history.pending')}</p><RunHealthSummary run={run}/></Card.Content></Card>
  <Card className="history-summary-card"><Card.Header><Card.Title><Clock3 size={15}/>{t('monitor:history.times')}</Card.Title></Card.Header><Card.Content><dl className="history-summary-facts"><dt>{t('monitor:history.created')}</dt><dd><time>{formatDateTime(run.createdAt)}</time></dd><dt>{t('monitor:history.updated')}</dt><dd><time>{formatDateTime(run.updatedAt)}</time></dd><dt>{t('monitor:history.deadline')}</dt><dd>{run.deadlineAt?<time>{formatDateTime(run.deadlineAt)}</time>:t('monitor:history.noDeadline')}</dd></dl></Card.Content></Card>
  <Card className="history-summary-card"><Card.Header><Card.Title><GitBranch size={15}/>{t('monitor:history.source')}</Card.Title><Chip size="sm" variant="soft" color="accent"><LockKeyhole size={12}/>{t('monitor:history.readonly')}</Chip></Card.Header><Card.Content><dl className="history-summary-facts"><dt>{t('monitor:history.revision')}</dt><dd><Chip size="sm" variant="soft" color="accent">r{run.revision}</Chip></dd><dt>{t('monitor:history.recovery')}</dt><dd>{run.resumedFromRunId?onSelect?<Link className="mono" onPress={()=>onSelect(run.resumedFromRunId!)}>{run.resumedFromRunId}<ArrowUpRight size={12}/></Link>:<code>{run.resumedFromRunId}</code>:t('monitor:history.noSource')}</dd></dl><p className="hint">{t('monitor:history.immutable')}</p></Card.Content></Card>
  <Card className="history-summary-card"><Card.Header><Card.Title><FileText size={15}/>{t('monitor:history.ids')}</Card.Title></Card.Header><Card.Content><dl className="history-summary-facts"><dt>{t('monitor:history.run')}</dt><dd><code>{run.id}</code></dd><dt>{t('monitor:history.request')}</dt><dd><code>{run.requestId}</code></dd></dl></Card.Content></Card>
 </div>;
}

export function HistoryRunSummary({adapter,runId,summary,onSelect,onError,healthDetails=true,cards=false}:{adapter:ProjectAdapter;runId:string;summary?:ProjectRunSummary;healthDetails?:boolean;cards?:boolean;onSelect?:(id:string)=>void;onError:(e:unknown)=>void}){
 useWorkbenchTranslation();
 const [remote,setRemote]=useViewState<ProjectRunSummary>(`summary:${runId}`);
 useEffect(()=>{if(summary)return;let alive=true;void adapter.call('runGet',{runId}).then(run=>{if(alive)setRemote(run);}).catch(e=>{if(alive)onError(e);});return()=>{alive=false;};},[adapter,runId,summary,onError]);
 const run=summary??remote;if(!run)return <InlineAlert status="accent" role="status" title={t('monitor:history.loadingSummary')}>{t('monitor:history.summaryHint')}</InlineAlert>;
 if(cards)return <HistorySummaryCards run={run} onSelect={onSelect}/>;
 return <dl className="project-facts history-run-facts"><dt>{t('monitor:history.run')}</dt><dd className="mono">{run.id}</dd><dt>{t('monitor:history.stateResult')}</dt><dd>{runStates[run.lifecycle]} · {run.outcome?runStates[run.outcome]:t('monitor:history.noFinalResult')} <RunHealthBadge health={run.health}/>{healthDetails&&<RunHealthSummary run={run}/>}</dd><dt>{t('monitor:history.revision')}</dt><dd>{t('monitor:history.revisionHint',{revision:run.revision})}</dd><dt>{t('monitor:history.createdUpdated')}</dt><dd>{formatDateTime(run.createdAt)} / {formatDateTime(run.updatedAt)}</dd><dt>{t('monitor:history.deadline')}</dt><dd>{run.deadlineAt?formatDateTime(run.deadlineAt):t('monitor:history.continuous')}</dd><dt>{t('monitor:history.recovery')}</dt><dd>{run.resumedFromRunId?onSelect?<Link className="mono history-run-link" onPress={()=>onSelect(run.resumedFromRunId!)}>{run.resumedFromRunId}</Link>:<code>{run.resumedFromRunId}</code>:t('monitor:history.noSource')}</dd><dt>{t('monitor:history.request')}</dt><dd className="mono">{run.requestId}</dd></dl>;
}
function HistoryRunDocument({adapter,runId,kind,lifecycle,onError,perform}:{adapter:ProjectAdapter;runId:string;kind:'report'|'frozen';lifecycle?:ProjectRunSummary['lifecycle'];onError:(e:unknown)=>void;perform:Perform}){
 useWorkbenchTranslation();
 const [document,setDocument]=useViewState<{value:Json}|undefined>(`document:${runId}:${kind}`,undefined,'data');const [revision,setRevision]=useState(0);const [failed,setFailed]=useState(false);const [pending,setPending]=useState(false);
 useEffect(()=>{let alive=true;setFailed(false);setPending(false);async function load(){try{if(kind==='report'&&(lifecycle??(await adapter.call('runGet',{runId})).lifecycle)!=='finished'){if(alive)setPending(true);return;}const value=await adapter.call(kind==='report'?'runReport':'runFrozen',{runId});if(alive)setDocument({value});}catch(e){if(alive){setFailed(true);onError(e);}}}void load();return()=>{alive=false;};},[adapter,runId,kind,kind==='report'?lifecycle:undefined,revision,onError]);
 return <><div className="project-toolbar"><span className="hint">{kind==='report'?t('monitor:history.reportHint'):t('monitor:history.frozenHint')}</span><Button onPress={()=>setRevision(value=>value+1)}>{t(kind==='report'?'monitor:history.refreshReport':'monitor:history.refreshFrozen')}</Button><Button isDisabled={!document} onPress={()=>void perform(()=>adapter.saveFile(`${kind}-${runId}.json`,JSON.stringify(document!.value,null,2)))}>{t(kind==='report'?'monitor:history.downloadReport':'monitor:history.downloadFrozen')}</Button></div>{document?<JsonView stateId="project-history:jsonview:1" value={document.value}/>:<InlineAlert status={failed?'warning':'accent'} role="status" title={pending?t('monitor:history.reportPending'):failed?t('monitor:history.unavailable'):t('monitor:history.reading')}>{pending?t('monitor:history.pendingHint'):failed?t('monitor:history.retryHint'):t('monitor:history.documentHint')}</InlineAlert>}</>;
}
