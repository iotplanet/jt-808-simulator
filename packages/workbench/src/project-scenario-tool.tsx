import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {useViewState} from './view-state';
import type {ProjectAdapter} from './project-contracts';
import {Button} from './ui';
import {Empty} from './components';
import {MonitorFact,StatusChip,ToolDataView,ToolTable,ValueDetails} from './project-data-view';
import {record,scenarioPresentation,stepDuration,stepIdentity,word} from './monitor-presenters';
import {recordingCount,recordingTime} from './recording-status';
import {useProjectPoll} from './project-poll';
import {PageNavigation} from './page-navigation';

export function ScenarioTool({adapter,runId,terminalId,onError}:{adapter:ProjectAdapter;runId:string;terminalId:string;onError:(error:unknown)=>void}){
 useWorkbenchTranslation();
 const [stepPage,setStepPage]=useViewState(`stepPage:${terminalId}`,0);
 const [detail,setDetail]=useViewState<string>(`detail:${terminalId}`);
 const page=useProjectPoll(()=>terminalId?adapter.call('runScenario',{runId,terminalId,offset:stepPage*50,limit:50}):Promise.resolve(null),[adapter,runId,terminalId,stepPage],onError);
 const overview=page?scenarioPresentation(page):null;
 const steps=page?.steps.map(record)??[];
 const selected=steps.find(step=>stepIdentity(step)===detail);
 const stepDetail=selected&&<div className="monitor-step-detail"><h3>{t('monitor:scenario.detail',{path:word(selected.stepPath,word(selected.stepId))})}</h3><div className="monitor-data-columns"><section><h4>{t('monitor:scenario.expected')}</h4><ValueDetails value={selected.expected}/></section><section><h4>{t('monitor:scenario.actual')}</h4><ValueDetails value={selected.actual}/></section><section><h4>{t('monitor:scenario.error')}</h4><ValueDetails value={{error:selected.error,requestId:selected.requestId,responseId:selected.responseId}}/></section></div></div>;
 return <ToolDataView name={t('monitor:session.scenario')} value={page}>
  {!terminalId?<Empty>{t('monitor:scenario.choose')}</Empty>:<>
  <section className="monitor-data-section"><div className="monitor-data-heading"><h3>{overview?.name??t('monitor:scenario.loading')}</h3>{overview&&<StatusChip value={overview.state}/>}</div>
   {overview&&<><dl className="monitor-fact-grid">
    <MonitorFact title={t('monitor:scenario.completed')} tone={overview.completed===undefined?'default':'success'}>{recordingCount(overview.completed)}</MonitorFact><MonitorFact title={t('monitor:scenario.failed')} tone={overview.failed===undefined?'default':overview.failed>0?'danger':'success'}>{recordingCount(overview.failed)}</MonitorFact>
    <MonitorFact title={t('monitor:scenario.available')} tone="accent">{t('monitor:scenario.records',{count:recordingCount(overview.available)})}</MonitorFact><MonitorFact title={t('monitor:scenario.dropped')} tone="default" hint={t('monitor:scenario.droppedHint')}>{t('monitor:scenario.records',{count:recordingCount(overview.dropped)})}</MonitorFact>
   </dl><p className="hint">{t('monitor:scenario.progress',{status:overview.waiting?t('monitor:scenario.waiting',{step:overview.waiting}):overview.active.length?t('monitor:scenario.active',{steps:overview.active.join('、')}):t('monitor:scenario.idle')})}</p>
   {overview.detailMissing&&<InlineAlert status="warning" className="monitor-data-notice" title={t('monitor:scenario.missing')}>{t('monitor:scenario.missingHint')}</InlineAlert>}
   <div className="project-toolbar"><PageNavigation label={t('monitor:scenario.pagination')} page={stepPage} pageCount={Math.ceil((page?.total??0)/50)} summary={t('monitor:scenario.pageSummary',{count:page?.total??0})} onPageChange={page=>{setStepPage(page);setDetail(undefined);}} previousLabel={t('monitor:scenario.previous')} nextLabel={t('monitor:scenario.next')}/></div>
   {steps.length?<ToolTable label={t('monitor:scenario.table')} columns={[t('monitor:scenario.step'),t('monitor:scenario.result'),t('monitor:scenario.range'),t('monitor:scenario.duration'),t('monitor:scenario.description')]} rows={steps.map((step,i)=>({key:`${stepIdentity(step)}-${i}`,detail:stepIdentity(step)===detail?stepDetail:undefined,onToggle:()=>setDetail(value=>value===stepIdentity(step)?undefined:stepIdentity(step)),cells:[<Button variant="ghost" aria-expanded={stepIdentity(step)===detail} onPress={()=>setDetail(value=>value===stepIdentity(step)?undefined:stepIdentity(step))}>{word(step.stepPath,word(step.stepId))}</Button>,<StatusChip value={step.outcome}/>,<><time>{recordingTime(step.startedAt)}</time><small>{recordingTime(step.endedAt)}</small></>,stepDuration(step),word(record(step.error).message,'—')]}))}/>:<Empty>{page?.historyGap?t('monitor:scenario.gap'):t('monitor:scenario.empty')}</Empty>}

   </>}
  </section>
  </>}
 </ToolDataView>;
}
