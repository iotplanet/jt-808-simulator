import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {Chip} from '@heroui/react/chip';
import {Popover} from '@heroui/react/popover';
import {Database,HardDrive,ShieldCheck} from 'lucide-react';
import {useState} from 'react';
import type {PacketGap,ProjectRunMonitor} from './contracts';
import {Button} from './ui';
import {Empty,JsonView} from './components';
import {object} from './terminal-traffic';
import {ProjectToolTabs} from './project-tool-tabs';
import {MonitorFact as Fact,type FactTone} from './project-data-view';
import {packetPersistenceHealth,recordingBytes,recordingCount,recordingGapNotice,recordingRange,recordingTime} from './recording-status';

export function RecordingGaps({gaps,persistence,onShowRecording}:{gaps:PacketGap[];persistence:unknown;onShowRecording:()=>void}){
 useWorkbenchTranslation();
 const [open,setOpen]=useState(false);
 if(!gaps.length)return null;
 const health=packetPersistenceHealth(persistence);
 const notices=gaps.map(gap=>({gap,...recordingGapNotice(gap,health)}));
 const incomplete=notices.some(notice=>!notice.normal);
 return <Popover isOpen={open} onOpenChange={setOpen}><Button variant="ghost" tone={incomplete?'warning':undefined} aria-label={t('monitor:recording.explanation')} title={t('monitor:recording.explanationHint')}><Database size={14}/>{incomplete?t('monitor:recording.incomplete'):t('monitor:recording.cleaned')}</Button><Popover.Content placement="bottom end" className="recording-gap-popover"><Popover.Dialog><Popover.Heading>{t('monitor:recording.trafficExplanation')}</Popover.Heading>
  <div className="recording-status-heading"><Chip size="sm" variant="soft" color={incomplete?'warning':'default'}>{incomplete?t('monitor:recording.trafficIncomplete'):t('monitor:recording.earlyCleaned')}</Chip><span className="hint">{t('monitor:recording.scope')}</span></div>
  <p className="hint">{t('monitor:recording.summaryHint')}</p>
  <dl className="recording-gap-list">{notices.map(({gap,title,description,count},index)=><div key={`${gap.reason}-${index}`}><dt>{title}<span>{count}</span></dt><dd>{description}</dd><dd>{t('monitor:recording.range')}<time title={recordingRange(gap.firstAt,gap.lastAt)}>{recordingRange(gap.firstAt,gap.lastAt)}</time></dd></div>)}</dl>
  <Button variant="ghost" onPress={()=>{setOpen(false);onShowRecording();}}>{t('monitor:recording.view')}</Button>
 </Popover.Dialog></Popover.Content></Popover>;
}

const lossTone=(count:number|undefined):FactTone=>count===undefined?'default':count>0?'warning':'success';
export function RecordingStatus({monitor}:{monitor:ProjectRunMonitor|undefined}){
 useWorkbenchTranslation();
 const recordingViews=[['visual',t('monitor:data.visual')],['json',t('monitor:data.json')]] as const;
 const [view,setView]=useState<'visual'|'json'>('visual');
 if(!monitor)return <Empty>{t('monitor:recording.loading')}</Empty>;
 const observation=monitor.observation;
 const persistence=packetPersistenceHealth(object(monitor.snapshot).packetPersistence);
 const dropped=monitor.run.health.droppedObservations;
 const incomplete=dropped>0||!!persistence?.lastError||observation.oversizedEvents>0||monitor.run.health.reasons.includes('packet persistence failure');
 const pending=persistence?.pendingEvents;
 const range=observation.oldestAt||observation.newestAt?recordingRange(observation.oldestAt,observation.newestAt):t('monitor:recording.empty');
 return <section className="recording-status" aria-label={t('monitor:recording.status')}>
 <ProjectToolTabs stateId="recording" label={t('monitor:recording.display')} regionLabel={t('monitor:recording.viewLabel')} tabs={recordingViews} active={view} onSelect={setView} className="recording-views">
 {view==='json'?<JsonView stateId="project-recording:jsonview:1" label={t('monitor:recording.raw')} value={{observation,packetPersistence:persistence,health:monitor.run.health}}/>:<>
  <div className="recording-status-heading"><Chip size="sm" variant="soft" color={incomplete?'warning':'success'}>{incomplete?t('monitor:recording.trafficIncomplete'):t('monitor:recording.noDrops')}</Chip><span className="hint">{t('monitor:recording.localTime')}</span></div>
  <p className="hint">{t('monitor:recording.hint')}</p>
  <div className="recording-status-sections">
   <section><h3><Chip size="sm" variant="soft" color={incomplete?'warning':'success'}><ShieldCheck size={14} aria-hidden="true"/></Chip>{t('monitor:recording.integrity')}</h3><dl className="recording-facts">
    <Fact title={t('monitor:recording.collectionDropped')} tone={lossTone(observation.queueDroppedEvents)} hint={t('monitor:recording.collectionHint')}>{t('monitor:scenario.records',{count:recordingCount(observation.queueDroppedEvents)})}</Fact>
    <Fact title={t('monitor:recording.persistenceDropped')} tone={lossTone(persistence?.droppedEvents)} hint={t('monitor:recording.persistenceHint')}>{persistence?t('monitor:scenario.records',{count:recordingCount(persistence.droppedEvents)}):t('monitor:recording.unavailable')}</Fact>
    <Fact title={t('monitor:recording.oversized')} tone={lossTone(observation.oversizedEvents)} hint={t('monitor:recording.oversizedHint')}>{t('monitor:scenario.records',{count:recordingCount(observation.oversizedEvents)})}</Fact>
    {(persistence?.firstLostAt||persistence?.lastLostAt)&&<Fact title={t('monitor:recording.lostRange')} tone="time">{recordingRange(persistence.firstLostAt,persistence.lastLostAt)}</Fact>}
   </dl></section>
   <section><h3><Chip size="sm" variant="soft" color="accent"><Database size={14} aria-hidden="true"/></Chip>{t('monitor:recording.cache')}</h3><dl className="recording-facts">
    <Fact title={t('monitor:recording.current')} tone="accent">{t('monitor:recording.capacity',{current:recordingCount(observation.retainedEvents),capacity:recordingCount(observation.capacityEvents)})}</Fact>
    <Fact title={t('monitor:recording.bytes')} tone="accent">{recordingBytes(observation.retainedBytes)} / {recordingBytes(observation.capacityBytes)}</Fact>
    <Fact title={t('monitor:recording.maxAge')} tone="time">{t('monitor:metrics.seconds',{count:recordingCount(observation.maxAgeSeconds)})}</Fact>
    <Fact title={t('monitor:recording.evicted')} tone="accent" hint={t('monitor:recording.evictedHint',{count:recordingCount(observation.expiredEvents)})}>{t('monitor:scenario.records',{count:recordingCount(observation.evictedEvents)})}</Fact>
    <Fact title={t('monitor:recording.cacheRange')} tone={observation.oldestAt||observation.newestAt?'time':'default'} hint={t('monitor:recording.emptyHint')}>{range}</Fact>
   </dl></section>
   <section><h3><Chip size="sm" variant="soft" color={persistence?.lastError?'danger':'accent'}><HardDrive size={14} aria-hidden="true"/></Chip>{t('monitor:recording.background')}</h3><dl className="recording-facts">
    <Fact title={t('monitor:recording.pending')} tone={pending===undefined?'default':pending===0?'success':'accent'}>{pending===undefined?t('monitor:recording.unavailable'):pending===0?t('monitor:recording.noBacklog'):t('monitor:scenario.records',{count:recordingCount(pending)})}</Fact>
    <Fact title={t('monitor:recording.latest')} tone="time">{recordingTime(persistence?.lastPersistedAt??monitor.run.health.lastPersistedAt)}</Fact>
    <Fact title={t('monitor:recording.error')} tone={persistence?.lastError?'danger':persistence?.lastError===null?'success':'default'} hint={persistence?.lastError??undefined}>{persistence?.lastError?t('monitor:recording.hadError'):persistence?.lastError===null?t('monitor:recording.noError'):t('monitor:recording.unavailable')}</Fact>
   </dl></section>
  </div>
 </>}
 </ProjectToolTabs>
 </section>;
}
