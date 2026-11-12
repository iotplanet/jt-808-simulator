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
 const [stepPage,setStepPage]=useViewState(`stepPage:${terminalId}`,0);
 const [detail,setDetail]=useViewState<string>(`detail:${terminalId}`);
 const page=useProjectPoll(()=>terminalId?adapter.call('runScenario',{runId,terminalId,offset:stepPage*50,limit:50}):Promise.resolve(null),[adapter,runId,terminalId,stepPage],onError);
 const overview=page?scenarioPresentation(page):null;
 const steps=page?.steps.map(record)??[];
 const selected=steps.find(step=>stepIdentity(step)===detail);
 const stepDetail=selected&&<div className="monitor-step-detail"><h3>步骤详情 · {word(selected.stepPath,word(selected.stepId))}</h3><div className="monitor-data-columns"><section><h4>预期</h4><ValueDetails value={selected.expected}/></section><section><h4>实际</h4><ValueDetails value={selected.actual}/></section><section><h4>错误与关联</h4><ValueDetails value={{error:selected.error,requestId:selected.requestId,responseId:selected.responseId}}/></section></div></div>;
 return <ToolDataView name="场景执行" value={page}>
  {!terminalId?<Empty>选择终端后查看场景执行进度和步骤结果。</Empty>:<>
  <section className="monitor-data-section"><div className="monitor-data-heading"><h3>{overview?.name??'正在读取场景…'}</h3>{overview&&<StatusChip value={overview.state}/>}</div>
   {overview&&<><dl className="monitor-fact-grid">
    <MonitorFact title="累计完成步骤" tone={overview.completed===undefined?'default':'success'}>{recordingCount(overview.completed)}</MonitorFact><MonitorFact title="累计失败步骤" tone={overview.failed===undefined?'default':overview.failed>0?'danger':'success'}>{recordingCount(overview.failed)}</MonitorFact>
    <MonitorFact title="当前可查询明细" tone="accent">{recordingCount(overview.available)} 条</MonitorFact><MonitorFact title="运行时淘汰的步骤明细" tone="default" hint="正常明细预算，不代表步骤执行失败。">{recordingCount(overview.dropped)} 条</MonitorFact>
   </dl><p className="hint">{overview.waiting?`等待手动推进：${overview.waiting}`:overview.active.length?`正在执行：${overview.active.join('、')}`:'当前没有报告活动步骤。'} · 时间为本地时间，精确到毫秒。</p>
   {overview.detailMissing&&<InlineAlert status="warning" className="monitor-data-notice" title="部分场景明细未保留">执行端仅保留了部分场景信息，历史步骤明细可能不可回看；累计完成和失败数仍按运行摘要展示。</InlineAlert>}
   <div className="project-toolbar"><PageNavigation label="场景步骤分页" page={stepPage} pageCount={Math.ceil((page?.total??0)/50)} summary={`${page?.total??0} 条可查询明细 · 每页 50 条`} onPageChange={page=>{setStepPage(page);setDetail(undefined);}} previousLabel="上一页步骤" nextLabel="下一页步骤"/></div>
   {steps.length?<ToolTable label="场景执行步骤" columns={['步骤','执行结果','开始 / 结束（本地）','耗时','说明']} rows={steps.map((step,i)=>({key:`${stepIdentity(step)}-${i}`,detail:stepIdentity(step)===detail?stepDetail:undefined,onToggle:()=>setDetail(value=>value===stepIdentity(step)?undefined:stepIdentity(step)),cells:[<Button variant="ghost" aria-expanded={stepIdentity(step)===detail} onPress={()=>setDetail(value=>value===stepIdentity(step)?undefined:stepIdentity(step))}>{word(step.stepPath,word(step.stepId))}</Button>,<StatusChip value={step.outcome}/>,<><time>{recordingTime(step.startedAt)}</time><small>{recordingTime(step.endedAt)}</small></>,stepDuration(step),word(record(step.error).message,'—')]}))}/>:<Empty>{page?.historyGap?'此快照未提供可查询的步骤明细，不代表场景没有执行。':'当前页暂无步骤明细。'}</Empty>}

   </>}
  </section>
  </>}
 </ToolDataView>;
}
