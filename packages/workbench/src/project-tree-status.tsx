import {AlertTriangle} from 'lucide-react';
import type {ProjectSummary} from './contracts';
import {runHealthLabel,runHealthNotices} from './project-health';
import {RunHealthSummary} from './project-run-health';

export function ProjectTreeStatus({project,name}:{project:ProjectSummary;name:string}){
 const run=project.activeRun;
 const state=run?.lifecycle??'stopped';
 const label={accepted:'准备中',running:'运行中',stopping:'停止中',finished:'已结束',stopped:'已停止'}[state];
 const warning=run?.health.state==='degraded';
 const categories=run?runHealthNotices(run.health).length:0;
 const interactionFailure=run?.health.reasons.some(reason=>['request timeout','scenario failure','failed','run failed'].includes(reason));
 const detail=`${name} · ${label} · 已保存配置 r${project.revision}${run?` · 运行配置 r${run.revision}${warning?` · ${runHealthLabel(run.health)}`:''}`:''}`;
 return <div className="project-tree-status" data-state={state}>
  <span className="project-tree-state" title={detail}><span className="project-tree-state-dot" aria-hidden="true"/><span className="project-tree-state-label">{label}</span></span>
  {warning&&<span className="project-tree-alert"><RunHealthSummary run={run} compact triggerIconOnly trigger={<span className={`project-tree-alert-trigger ${interactionFailure?'failure':'warning'}`}><AlertTriangle aria-hidden="true"/><span>{categories||''}</span></span>} triggerLabel={`查看项目 ${name} 的${runHealthLabel(run.health)}${categories?`（${categories} 类）`:''}`}/></span>}
 </div>;
}
