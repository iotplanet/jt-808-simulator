import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {ProgressBar} from '@heroui/react/progress-bar';
import {ArrowLeftRight,Monitor,Server} from 'lucide-react';
import type {AccountConnection} from './project-contracts';
import {useWorkbenchTranslation} from './localization-react';
import './workbench-startup.css';

/** Shared launch view; the host's actual initialization controls its lifetime. */
export function WorkbenchStartup({kind}:{kind:AccountConnection['kind']}){
 const {t}=useWorkbenchTranslation();
 const ExecutionIcon=kind==='web'?Server:Monitor;
 return <Card className="workbench-startup" role="region" aria-labelledby="workbench-startup-brand">
  <Card.Header className="workbench-startup-brand">
   <div className="workbench-startup-mark" aria-hidden="true"><img src="/app.svg" width="36" height="36" alt=""/></div>
   <div><h1 id="workbench-startup-brand">JT808 Simulator</h1><Card.Description>{t('shell:manager')}</Card.Description></div>
  </Card.Header>
  <Card.Content className="workbench-startup-loading">
   <div className="workbench-startup-status">
    <span role="status">{t('auth:startupTitle')}</span>
    <Chip size="sm" variant="soft" color="accent"><ExecutionIcon size={13} aria-hidden="true"/><Chip.Label>{kind==='web'?t('auth:serverExecution'):t('auth:localExecution')}</Chip.Label></Chip>
   </div>
   <Card.Description>{t('auth:startupDescription')}</Card.Description>
   <ProgressBar isIndeterminate size="sm" color="accent" aria-label={t('auth:startupTitle')}><ProgressBar.Track><ProgressBar.Fill/></ProgressBar.Track></ProgressBar>
  </Card.Content>
  <Card.Footer className="workbench-startup-footer">
   <span><ArrowLeftRight size={14} aria-hidden="true"/>TCP / UDP</span>
   <span>JT/T 808<span className="workbench-startup-editions">2011 · 2013 · 2019</span></span>
  </Card.Footer>
 </Card>;
}
