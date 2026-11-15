import {diagnosticPresentation} from './diagnostic-presentation';
import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {formatDateTime} from './display-time';
import {Chip} from '@heroui/react/chip';
import {Disclosure} from '@heroui/react/disclosure';
import {useState,type ReactNode} from 'react';
import {Button,Details} from './ui';
import {JsonView} from './components';
import {InlineAlert} from './inline-alert';
import type {ProjectSummary} from './contracts';
import type {ProjectControlReceipt} from './project-state';

/** Project actions share one strip; the terminal tool tabs keep their own scope. */
export function ProjectControlBar({project,receipt,children,reportAction}:{project:Pick<ProjectSummary,'id'|'name'>;receipt?:ProjectControlReceipt;children?:ReactNode;reportAction?:ReactNode}){
 useWorkbenchTranslation();
 const [expanded,setExpanded]=useState(false);
 return <Disclosure className="project-control" isExpanded={expanded} onExpandedChange={setExpanded}>
  <div className="project-run-strip">{children??<span>{t('monitor:control.current',{name:project.name})}</span>}<div className="project-run-actions">{reportAction}<Disclosure.Heading><Button slot="trigger" title={t('monitor:control.hint')}>{t('monitor:control.title')}<Disclosure.Indicator/></Button></Disclosure.Heading></div></div>
  <Disclosure.Content className="project-control-panel"><Disclosure.Body>{expanded&&<ProjectControlResult project={project} receipt={receipt}/>}</Disclosure.Body></Disclosure.Content>
 </Disclosure>;
}

/** A command receipt explains acceptance; live connection state stays in the monitor. */
export function ProjectControlResult({project,receipt}:{project:Pick<ProjectSummary,'id'|'name'>;receipt?:ProjectControlReceipt}){
 useWorkbenchTranslation();
 const group=receipt?.group;const member=group?.members.find(item=>item.projectId===project.id);
 if(!receipt||!group||!member)return <InlineAlert status="accent" role="status" title={t('monitor:control.empty')}>{t('monitor:control.emptyHint')}</InlineAlert>;
 const operation=receipt.operation==='start'?t('monitor:control.start'):t('monitor:control.stop');
 const explanation=member.error?t('monitor:control.rejected',{operation:operation,error:diagnosticPresentation(member.error).message}):receipt.operation==='start'?t('monitor:control.startAccepted'):member.runId?t('monitor:control.stopAccepted'):t('monitor:control.noActive');
 return <section className="project-control-result" aria-label={t('monitor:control.project')}>
  <p className="hint">{t('monitor:control.description')}</p>
  <dl className="project-facts">
   <dt>{t('monitor:control.projectName')}</dt><dd>{project.name}</dd>
   <dt>{t('monitor:control.acceptance')}</dt><dd><Chip size="sm" variant="soft" color={member.error?'danger':'success'}>{operation} · {member.error?t('monitor:control.notAccepted'):t('monitor:control.accepted')}</Chip><p>{explanation}</p></dd>
   <dt>{t('monitor:control.time')}</dt><dd>{formatDateTime(group.createdAt)}</dd>
   <dt>{t('monitor:control.request')}</dt><dd><code>{group.requestId}</code></dd>
   <dt>{t('monitor:control.run')}</dt><dd>{member.runId?<code>{member.runId}</code>:t('monitor:control.noRun')}</dd>
   <dt>{t('monitor:control.group')}</dt><dd><code>{group.id}</code><small>{t('monitor:control.groupHint',{count:group.members.length})}</small></dd>
  </dl>
  <Details stateId="project-control-result:details:1" summary={<>{t('monitor:control.raw')}</>}><JsonView stateId="project-control-result:jsonview:2" value={{...group,members:[member]}}/></Details>
 </section>;
}
