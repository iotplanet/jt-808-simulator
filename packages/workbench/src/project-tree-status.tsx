import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {AlertTriangle} from 'lucide-react';
import type {ProjectSummary} from './contracts';
import {runHealthLabel,runHealthNotices} from './project-health';
import {RunHealthSummary} from './project-run-health';

export function ProjectTreeStatus({project,name}:{project:ProjectSummary;name:string}){
 useWorkbenchTranslation();
 const run=project.activeRun;
 const state=run?.lifecycle??'stopped';
 const label={accepted:t('shell:states.accepted'),running:t('shell:states.running'),stopping:t('shell:states.stopping'),finished:t('shell:states.finished'),stopped:t('shell:states.stopped')}[state];
 const warning=run?.health.state==='degraded';
 const categories=run?runHealthNotices(run.health).length:0;
 const interactionFailure=run?.health.reasons.some(reason=>['request timeout','scenario failure','failed','run failed'].includes(reason));
 const detail=`${name} · ${label} · ${t('projects:savedConfig',{revision:project.revision})}${run?` · ${t('projects:runConfig',{revision:run.revision})}${warning?` · ${runHealthLabel(run.health)}`:''}`:''}`;
 return <div className="project-tree-status" data-state={state}>
  <span className="project-tree-state" title={detail}><span className="project-tree-state-dot" aria-hidden="true"/><span className="project-tree-state-label">{label}</span></span>
  {warning&&<span className="project-tree-alert"><RunHealthSummary run={run} compact triggerIconOnly trigger={<span className={`project-tree-alert-trigger ${interactionFailure?'failure':'warning'}`}><AlertTriangle aria-hidden="true"/><span>{categories||''}</span></span>} triggerLabel={`${t('projects:healthDetail',{name,health:runHealthLabel(run.health)})}${categories?t('projects:healthCategories',{count:categories}):''}`}/></span>}
 </div>;
}
