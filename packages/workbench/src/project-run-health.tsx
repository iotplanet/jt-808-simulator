import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
import {formatDateTime} from './display-time';
import {Chip} from '@heroui/react/chip';
import {Popover} from '@heroui/react/popover';
import {useState,type ReactNode} from 'react';
import type {ProjectRunSummary,RunHealth} from './contracts';
import {Button,Details} from './ui';
import {recordingOnlyHealth,runHealthLabel,runHealthNotices,terminalConnectionSummary} from './project-health';

export function RunHealthBadge({health}:{health:RunHealth}){
 useWorkbenchTranslation();
 return <Chip size="sm" variant="soft" color={health.state==='degraded'?'warning':'default'} title={t('monitor:health.badgeHint')}>{runHealthLabel(health)}</Chip>;
}

export function RunHealthSummary({run,snapshot,onShowAnomalies,onShowRecording,compact=false,trigger,triggerLabel,triggerIconOnly=false}:{run:ProjectRunSummary;snapshot?:unknown;onShowAnomalies?:()=>void;onShowRecording?:()=>void;compact?:boolean;trigger?:ReactNode;triggerLabel?:string;triggerIconOnly?:boolean}){
 useWorkbenchTranslation();
 const [open,setOpen]=useState(false);
 const connections=terminalConnectionSummary(snapshot);
 const notices=runHealthNotices(run.health,snapshot);
 const recordingOnly=recordingOnlyHealth(run.health);
 const received=run.health.lastReceivedAt;
 const receivedDate=received?new Date(received):undefined;
 if(!connections&&!notices.length&&run.health.state==='healthy')return null;
 const current=connections&&<div className="run-health-current"><span>{run.lifecycle==='finished'?t('monitor:health.atEnd'):t('monitor:health.current')}</span><strong>{t('monitor:health.online',{online:formatNumber(connections.online),total:formatNumber(connections.total)})}</strong><span className={connections.reconnecting?'warning':undefined}>{t('monitor:health.reconnecting',{count:connections.reconnecting})}</span><span className={connections.failed?'failure':undefined}>{t('monitor:health.failed',{count:connections.failed})}</span>{connections.other>0&&<span>{t('monitor:health.other',{count:connections.other})}</span>}</div>;
 const evidence=<>
   <p className="hint">{t('monitor:health.hint')}</p>
   <dl className="run-health-reasons">{notices.map(notice=><div key={notice.key}><dt>{notice.title}</dt><dd>{notice.description}</dd></div>)}</dl>
   <div className="run-health-footer">{receivedDate&&!Number.isNaN(receivedDate.getTime())&&<span className="hint">{t('monitor:health.latestReceived')}<time dateTime={received!}>{formatDateTime(received)}</time></span>}{onShowRecording&&notices.some(notice=>notice.key==='observation queue overflow'||notice.key==='packet persistence failure')&&<Button variant="ghost" onPress={()=>{setOpen(false);onShowRecording();}}>{t('monitor:recording.view')}</Button>}{onShowAnomalies&&!recordingOnly&&<Button variant="ghost" onPress={()=>{setOpen(false);onShowAnomalies();}}>{t('monitor:health.anomalies')}</Button>}</div>
 </>;
 if(compact)return <Popover isOpen={open} onOpenChange={setOpen}><Button variant="ghost" className={run.health.state==='degraded'?'warning':''} isIconOnly={triggerIconOnly} aria-label={triggerLabel??t('monitor:health.view')} title={notices.map(notice=>notice.title).join('；')||runHealthLabel(run.health)}>{trigger??(run.health.state==='degraded'?notices.length?t('monitor:health.kinds',{label:runHealthLabel(run.health),count:notices.length}):runHealthLabel(run.health):t('monitor:health.details'))}</Button><Popover.Content placement="bottom start" className="run-health-popover"><Popover.Dialog><Popover.Heading>{t('monitor:health.title')}</Popover.Heading>{current}{notices.length?evidence:<p className="hint">{runHealthLabel(run.health)}</p>}</Popover.Dialog></Popover.Content></Popover>;
 return <section className="run-health-summary" aria-label={t('monitor:health.region')}>
  {current}
  {notices.length>0||run.health.state==='degraded'?<Details stateId="project-run-health:details:1" className="run-health-notices" summary={<span className="run-health-notice-heading"><span className="warning">{recordingOnly?t('monitor:health.incomplete'):t('monitor:health.run')}</span><span className="run-health-notice-preview">{notices.length?notices.map(notice=>notice.title).join(' · '):t('monitor:health.unavailable')}</span></span>}>
   {evidence}
  </Details>:null}
 </section>;
}
