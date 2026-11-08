import {useViewState} from './view-state';
import {Chip} from '@heroui/react/chip';
import {useEffect,useRef,useState} from 'react';
import type {Json,ProjectRunMonitor} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button} from './ui';
import {Empty,type Perform} from './components';
import {MonitorFact,StatusChip,ToolDataView,ToolTable,ValueDetails} from './project-data-view';
import {count,record,scenarioPresentation,sessionPresentation,stepDuration,stepIdentity,word} from './monitor-presenters';
import {recordingCount,recordingTime} from './recording-status';
import {useProjectPoll} from './project-poll';
import {PageNavigation} from './page-navigation';

export function ScenarioTool({adapter,runId,terminalId,monitor,onError,perform}:{adapter:ProjectAdapter;runId:string;terminalId:string;monitor?:ProjectRunMonitor;onError:(error:unknown)=>void;perform:Perform}){
 const [stepPage,setStepPage]=useViewState(`stepPage:${terminalId}`,0);
 const [detail,setDetail]=useViewState<string>(`detail:${terminalId}`);
 const page=useProjectPoll(()=>terminalId?adapter.call('runScenario',{runId,terminalId,offset:stepPage*50,limit:50}):Promise.resolve(null),[adapter,runId,terminalId,stepPage],onError);
 const [reference,setReference]=useViewState<Json|undefined>(`reference:${terminalId}`,undefined,'data');
 const [referenceKind,setReferenceKind]=useViewState<'sessions'|'observe'>(`referenceKind:${terminalId}`);
 const [pending,setPending]=useState(false);
 const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const referenceCall=(kind:'sessions'|'observe',enabled=true)=>void perform(async()=>{
  setPending(true);
  try{const response=kind==='sessions'?await adapter.call('referenceSessions',{runId,terminalId,page:0,limit:20}):await adapter.call('referenceObserve',{runId,terminalId,enabled});if(alive.current){setReference(response);setReferenceKind(kind);}}
  finally{if(alive.current)setPending(false);}
 });
 const overview=page?scenarioPresentation(page):null;
 const steps=page?.steps.map(record)??[];
 const selected=steps.find(step=>stepIdentity(step)===detail);
 const observations=record(record(monitor?.snapshot).referenceObservations);
 const observation=record(observations[terminalId]??(referenceKind==='observe'?record(reference)[terminalId]:undefined));
 const sessions=referenceKind==='sessions'?sessionPresentation(reference):null;
 const active=monitor?.run.lifecycle==='running';
 const stepDetail=selected&&<div className="monitor-step-detail"><h3>步骤详情 · {word(selected.stepPath,word(selected.stepId))}</h3><div className="monitor-data-columns"><section><h4>预期</h4><ValueDetails value={selected.expected}/></section><section><h4>实际</h4><ValueDetails value={selected.actual}/></section><section><h4>错误与关联</h4><ValueDetails value={{error:selected.error,requestId:selected.requestId,responseId:selected.responseId}}/></section></div></div>;
 return <ToolDataView name="场景与参考" value={{scenario:page,reference,lastObservation:observation}}>
  {!terminalId?<Empty>选择终端后查看场景和可选参考观察。</Empty>:<>
  <section className="monitor-data-section"><div className="monitor-data-heading"><h3>{overview?.name??'正在读取场景…'}</h3>{overview&&<StatusChip value={overview.state}/>}</div>
   {overview&&<><dl className="monitor-fact-grid">
    <MonitorFact title="累计完成步骤" tone={overview.completed===undefined?'default':'success'}>{recordingCount(overview.completed)}</MonitorFact><MonitorFact title="累计失败步骤" tone={overview.failed===undefined?'default':overview.failed>0?'danger':'success'}>{recordingCount(overview.failed)}</MonitorFact>
    <MonitorFact title="当前可查询明细" tone="accent">{recordingCount(overview.available)} 条</MonitorFact><MonitorFact title="运行时淘汰的步骤明细" tone="default" hint="正常明细预算，不代表步骤执行失败。">{recordingCount(overview.dropped)} 条</MonitorFact>
   </dl><p className="hint">{overview.waiting?`等待手动推进：${overview.waiting}`:overview.active.length?`正在执行：${overview.active.join('、')}`:'当前没有报告活动步骤。'} · 时间为本地时间，精确到毫秒。</p>
   {overview.detailMissing&&<p className="monitor-data-notice">执行端仅保留了部分场景信息，历史步骤明细可能不可回看；累计完成和失败数仍按运行摘要展示。</p>}
   <div className="project-toolbar"><PageNavigation label="场景步骤分页" page={stepPage} pageCount={Math.ceil((page?.total??0)/50)} summary={`${page?.total??0} 条可查询明细 · 每页 50 条`} onPageChange={page=>{setStepPage(page);setDetail(undefined);}} previousLabel="上一页步骤" nextLabel="下一页步骤"/></div>
   {steps.length?<ToolTable label="场景执行步骤" columns={['步骤','执行结果','开始 / 结束（本地）','耗时','说明']} rows={steps.map((step,i)=>({key:`${stepIdentity(step)}-${i}`,detail:stepIdentity(step)===detail?stepDetail:undefined,onToggle:()=>setDetail(value=>value===stepIdentity(step)?undefined:stepIdentity(step)),cells:[<Button variant="ghost" aria-expanded={stepIdentity(step)===detail} onPress={()=>setDetail(value=>value===stepIdentity(step)?undefined:stepIdentity(step))}>{word(step.stepPath,word(step.stepId))}</Button>,<StatusChip value={step.outcome}/>,<><time>{recordingTime(step.startedAt)}</time><small>{recordingTime(step.endedAt)}</small></>,stepDuration(step),word(record(step.error).message,'—')]}))}/>:<Empty>{page?.historyGap?'此快照未提供可查询的步骤明细，不代表场景没有执行。':'当前页暂无步骤明细。'}</Empty>}

   </>}
  </section>
  <section className="monitor-data-section"><div className="monitor-data-heading"><h3>可选参考服务</h3><Chip size="sm" variant="soft" color="default">独立于 808 协议连接</Chip>{observation.state!==undefined&&<StatusChip value={observation.state}/>}</div>
   <p className="hint">查询参考服务的会话或接收服务端观察事件，需要项目已配置并启用相应参考适配器。不会自动开启，也不参与终端应答判定。{!active?' 当前运行已停止，参考操作不可用。':''}</p>
   <div className="project-toolbar"><Button isDisabled={!active||pending} onPress={()=>referenceCall('sessions')}>查询参考会话</Button><Button variant="primary" tone="success" isDisabled={!active||pending} onPress={()=>referenceCall('observe')}>启用该终端参考观察</Button><Button variant="danger" tone="danger" isDisabled={!active||pending} onPress={()=>referenceCall('observe',false)}>停止参考观察</Button></div>
   {Object.keys(observation).length>0&&<dl className="monitor-fact-grid"><MonitorFact title="连接尝试" tone="accent">{recordingCount(observation.connectionAttempts)}</MonitorFact><MonitorFact title="收到观察事件" tone="success">{recordingCount(observation.received)}</MonitorFact><MonitorFact title="观察记录丢弃" tone={count(observation.dropped)===undefined?'default':count(observation.dropped)===0?'success':'warning'}>{recordingCount(observation.dropped)}</MonitorFact><MonitorFact title="观察中断次数" tone={count(observation.gaps)===undefined?'default':count(observation.gaps)===0?'success':'warning'}>{recordingCount(observation.gaps)}</MonitorFact></dl>}
   {observation.lastError!=null&&<p className="warning">最近参考观察错误：{word(record(observation.lastError).message,'参考服务返回错误，详情见原始 JSON。')}</p>}
   {sessions&&<><p className="hint">本次查询最多 20 条 · {recordingTime(sessions.queriedAt)}{sessions.total===undefined?'':` · 服务端报告共 ${recordingCount(sessions.total)} 条`}</p>{!sessions.recognized?<p className="monitor-data-notice">参考服务返回了未识别的会话结构，请切换原始 JSON 查看原始响应。</p>:sessions.rows.length?<ToolTable label="参考服务会话" columns={['终端','协议版本','服务端会话信息']} rows={sessions.rows.map((session,i)=>({key:String(i),cells:[word(session.terminalId),word(session.protocolVersion??session.version),<ValueDetails value={session}/>]}))}/>:<Empty>参考服务本次查询未返回会话。</Empty>}</>}
   {!reference&&!Object.keys(observation).length&&<p className="hint">尚未查询参考会话或启用参考观察。</p>}
  </section></>}
 </ToolDataView>;
}
