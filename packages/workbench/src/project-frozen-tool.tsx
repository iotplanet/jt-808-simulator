import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {useViewState} from './view-state';
import {useEffect,useRef,useState} from 'react';
import {Chip} from '@heroui/react/chip';
import type {Json,ProjectConfig} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button} from './ui';
import {Empty} from './components';
import {MonitorFact,ToolDataView,ToolTable,ValueDetails} from './project-data-view';
import {frozenGroups,record,word} from './monitor-presenters';
import {recordingBytes,recordingCount} from './recording-status';

export function FrozenTool({adapter,runId,onError}:{adapter:ProjectAdapter;runId:string;onError:(error:unknown)=>void}){
 useWorkbenchTranslation();
 const [frozen,setFrozen]=useViewState<Json|undefined>('frozen',undefined,'data');const [failed,setFailed]=useState(false);const [revision,setRevision]=useState(0);
 const error=useRef(onError);error.current=onError;
 useEffect(()=>{let alive=true;setFailed(false);void adapter.call('runFrozen',{runId}).then(value=>{if(alive)setFrozen(value);}).catch(e=>{if(alive){setFailed(true);error.current(e);}});return()=>{alive=false;};},[adapter,runId,revision]);
 return <ToolDataView name={t('monitor:frozen.name')} value={frozen}>
  {failed?<Empty>{t('monitor:frozen.failed')}<Button onPress={()=>setRevision(value=>value+1)}>{t('monitor:frozen.retry')}</Button></Empty>:frozen===undefined?<Empty>{t('monitor:frozen.loading')}</Empty>:<FrozenConfig value={frozen}/>}
 </ToolDataView>;
}
function FrozenConfig({value}:{value:Json}){
 useWorkbenchTranslation();
 const profile=record(record(value).profile);
 if(!Array.isArray(profile.groups))return <Empty>{t('monitor:frozen.unsupported')}</Empty>;
 const config=value as unknown as ProjectConfig;
 const groups=frozenGroups(config);const execution=config.execution;const retention=config.retention;
 return <>
  <div className="monitor-data-heading"><Chip size="sm" variant="soft" color="accent">{t('monitor:frozen.readonly')}</Chip><span className="hint">{t('monitor:frozen.immutable')}</span></div>
  <section className="monitor-data-section"><h3>{t('monitor:frozen.targets')}</h3><dl className="monitor-fact-grid"><MonitorFact title={t('monitor:frozen.total')} tone="accent">{recordingCount(groups.reduce((total,group)=>total+group.count,0))}</MonitorFact><MonitorFact title={t('monitor:frozen.groups')} tone="accent">{recordingCount(groups.length)}</MonitorFact><MonitorFact title={t('monitor:frozen.ramp')} tone="time">{word(config.profile.rampUp,t('monitor:frozen.default'))}</MonitorFact></dl>
   <ToolTable label={t('monitor:frozen.groupTable')} columns={[t('monitor:frozen.protocol'),t('monitor:frozen.address'),t('monitor:frozen.count'),t('monitor:frozen.range'),t('monitor:frozen.scenario')]} rows={groups.map(group=>({key:group.key,cells:[<>{group.name}<small>JT/T 808-{group.version}</small></>,<><Chip size="sm" variant="soft" color={group.server.transport==='tcp'?'accent':'success'}>{group.server.transport.toUpperCase()}</Chip><small className="mono">{group.server.host}:{group.server.port}</small></>,recordingCount(group.count),<><code>{group.start}</code><small className="mono">～ {group.end}</small></>,<span className="monitor-value">{group.scenario}</span>]}))}/>
  </section>
  <div className="monitor-data-columns"><section className="monitor-data-section"><h3>{t('monitor:frozen.execution')}</h3><dl className="recording-facts">
   <MonitorFact title={t('monitor:frozen.duration')} tone="time">{execution.duration.mode==='continuous'?t('monitor:frozen.continuous'):execution.duration.duration}</MonitorFact>
   <MonitorFact title={t('monitor:frozen.reconnect')} tone="accent">{execution.reconnect.mode==='continuous'?t('monitor:frozen.continuousReconnect'):t('monitor:frozen.reconnectAttempts',{count:recordingCount(execution.reconnect.attempts)})}</MonitorFact>
   <MonitorFact title={t('monitor:frozen.failure')} tone={execution.failure==='stopProject'?'warning':'default'}>{execution.failure==='stopProject'?t('monitor:frozen.stop'):t('monitor:frozen.continue')}</MonitorFact>
   <MonitorFact title={t('monitor:frozen.recovery')} tone="accent">{execution.recovery.source==='disabled'?t('monitor:frozen.noRecovery'):execution.recovery.source==='builtin'?t('monitor:frozen.builtinRecovery'):execution.recovery.reference}</MonitorFact>
  </dl></section><section className="monitor-data-section"><h3>{t('monitor:frozen.retention')}</h3><dl className="recording-facts">
   <MonitorFact title={t('monitor:frozen.recent')} tone="accent">{t('monitor:frozen.recentSummary',{seconds:recordingCount(retention.recentSeconds),bytes:recordingBytes(retention.recentBytes)})}</MonitorFact>
   <MonitorFact title={t('monitor:frozen.window')} tone="time">{t('monitor:frozen.windowSummary',{before:recordingCount(retention.anomalyBeforeSeconds),after:recordingCount(retention.anomalyAfterSeconds)})}</MonitorFact>
   <MonitorFact title={t('monitor:frozen.evidence')} tone="accent">{recordingBytes(retention.anomalyBytes)}</MonitorFact>
   <MonitorFact title={t('monitor:frozen.metrics')} tone="time">{t('monitor:frozen.metricSummary',{width:recordingCount(retention.metricBucketSeconds),retention:recordingCount(retention.metricRetentionSeconds)})}</MonitorFact>
   <MonitorFact title={t('monitor:frozen.history')}>{t('monitor:frozen.historyCount',{count:recordingCount(retention.historyRuns)})}</MonitorFact>
  </dl><p className="hint">{t('monitor:frozen.limitsHint')}</p></section></div>
  <div className="monitor-data-columns"><section className="monitor-data-section"><h3>{t('monitor:frozen.limits')}</h3>{config.profile.limits?<ValueDetails value={config.profile.limits}/>:<p className="hint">{t('monitor:frozen.defaultLimits')}</p>}</section><section className="monitor-data-section"><h3>{t('monitor:frozen.generation')}</h3>{config.profile.generation?<ValueDetails value={config.profile.generation}/>:<p className="hint">{t('monitor:frozen.defaultGeneration')}</p>}</section></div>
  <section className="monitor-data-section"><h3>{t('monitor:frozen.resources')}</h3><p className="hint">{t('monitor:frozen.resourcesHint')}</p>
   {Object.keys(config.resources).length?<ToolTable label={t('monitor:frozen.resourceTable')} columns={[t('monitor:frozen.resourceName'),t('monitor:frozen.textLength')]} rows={Object.entries(config.resources).map(([name,source])=>({key:name,cells:[<code>{name}</code>,t('monitor:frozen.characters',{count:recordingCount(source.length)})]}))}/>:<p className="hint">{t('monitor:frozen.noResources')}</p>}
  </section>
 </>;
}
