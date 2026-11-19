import {useWorkbenchTranslation} from './localization-react';
import {formatCount,formatNumber,translate as t} from './localization.ts';
import {useViewState,ViewStateScope} from './view-state';
import {Chip} from '@heroui/react/chip';
import {Download,Info,X} from 'lucide-react';
import {Drawer} from '@heroui/react/drawer';
import {Button} from './ui';
import {useMemo,useState} from 'react';
import type {HostAdapter,Operations,ProjectSummary} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {HostError} from './contracts';
import {ProjectTerminalWorkspace,type MonitorFocus} from './project-terminal-workspace';
import type {Perform} from './components';
import {InlineAlert} from './inline-alert';
import {object} from './terminal-traffic';
import {ProjectToolTabs} from './project-tool-tabs';
import {ProjectControlBar,ProjectControlResult} from './project-control-result';
import {runLifecycleLabels,terminalConnectionSummary} from './project-health';
import {RunHealthSummary} from './project-run-health';
import type {ProjectControlReceipt} from './project-state';
import {RecordingStatus} from './project-recording';
import {useProjectPoll as usePoll} from './project-poll';
import {AnomalyTool} from './project-anomaly-tool';
import {FrozenTool} from './project-frozen-tool';
import {HistoryRunSummary} from './project-history';
export function projectCodecAdapter(adapter:ProjectAdapter,runId?:string):HostAdapter {
 return {kind:adapter.kind,
  async call(operation,input){let result:unknown;const data=input as Record<string,unknown>;
   switch(operation){
    case 'codecEncode':result=await adapter.call('codecEncode',input as Operations['codecEncode']['input']);break;
    case 'codecDecode':result=await adapter.call('codecDecode',input as Operations['codecDecode']['input']);break;
    case 'event':{
     if(!runId)throw new HostError({category:'configuration',code:'project.runRequired',message:'Select a run for the current project first.'});
     const body=await adapter.call('runPacket',{runId,eventId:String(data.eventId)});
     if(body.state==='gap')throw new HostError({category:'configuration',code:'packet.unavailable',message:`Packet unavailable: ${body.reason}`});result=body.entry;break;
    }
    default:throw new HostError({category:'configuration',code:'project.contextRequired',message:'This operation requires a project context.'});
   }
   return result as never;
  },subscribe:()=>()=>{},openFile:()=>adapter.openFile(),saveFile:(name,content)=>adapter.saveFile(name,content),preference:async()=>null,setPreference:async()=>{},
 };
}
const runTools=[['summary','summary'],['anomalies','anomalies'],['persistence','persistence'],['frozen','frozen'],['control','control']] as const;
type RunTool=(typeof runTools)[number][0];
export function ProjectMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId?:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 useWorkbenchTranslation();
 if(!runId)return <div className="project-monitor"><ProjectControlBar project={project} receipt={controlResult}/><InlineAlert status="accent" role="status" className="monitor-empty-notice" title={t('monitor:run.noActive')}>{t('monitor:run.startHint')}</InlineAlert></div>;
 return <ViewStateScope name={`run:${runId}`}><RunningMonitor key={runId} {...{adapter,runId,project,controlResult,perform,onError}}/></ViewStateScope>;
}
function RunningMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 useWorkbenchTranslation();
 const monitor=usePoll(()=>adapter.call('runMonitor',{runId,summaryOnly:true}),[adapter,runId],onError,1000,'monitor');
 const [open,setOpen]=useState(false),[tool,setTool]=useViewState<RunTool>('runTool','summary');
 const [focus,setFocus]=useViewState<MonitorFocus>('anomalyFocus');
 const show=(value:RunTool)=>{setTool(value);setOpen(true);};
 const run=monitor?.run,state=object(monitor?.snapshot),connections=terminalConnectionSummary(state);
 const traffic=object(object(object(state.metrics).total).traffic);
 const codec=useMemo(()=>projectCodecAdapter(adapter,runId),[adapter,runId]);
 const metrics=[
  [t('monitor:run.online'),`${formatNumber(connections?.online??0)} / ${formatNumber(connections?.total??0)}`,'live','success'],
  [t('monitor:run.successful'),formatCount(traffic.successfulOperations),'cumulative','accent'],
  [t('monitor:metrics.confirmed'),formatCount(traffic.confirmedPositionPoints),'cumulative','accent'],
  [t('monitor:run.failed'),formatCount(traffic.failedOperations),'cumulative',Number(traffic.failedOperations)>0?'danger':'default'],
 ] as const;
 return <div className="project-monitor monitor-workspace">
  <header className="monitor-run-toolbar" aria-label={t('monitor:run.currentSummary')}><Chip size="sm" variant="soft" color={run?.lifecycle==='running'?'success':'default'}>{run?runLifecycleLabels[run.lifecycle]:t('monitor:run.loading')}</Chip><div className="monitor-summary-metrics" role="group" aria-label={t('monitor:run.metrics')}>{metrics.map(([name,value,scope,tone])=><div key={name} className="monitor-summary-metric" role="group" aria-label={name} title={`${scope==='cumulative'?t('monitor:run.totalHint'):t('monitor:run.connectionHint')} · ${name}`}><span>{name}</span><strong data-tone={tone}>{value??'—'}</strong><small>{t(`monitor:run.${scope}`)}</small></div>)}</div><div className="monitor-run-actions">{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={()=>show('anomalies')} onShowRecording={()=>show('persistence')} compact trigger={<Info size={14}/>} triggerIconOnly/>}<Button variant="ghost" onPress={()=>show('summary')}><Info size={14}/>{t('monitor:run.details')}</Button><Button variant="ghost" title={t('monitor:run.downloadHint')} onPress={()=>void perform(async()=>adapter.saveFile(`report-${runId}.json`,JSON.stringify(await adapter.call('runReport',{runId}),null,2)))}><Download size={14}/>{t('monitor:run.download')}</Button></div></header>
  <ProjectTerminalWorkspace {...{adapter,runId,monitor,focus,perform,onError}} codecAdapter={codec} onShowRecording={()=>show('persistence')}/>
  <Drawer.Backdrop isOpen={open} onOpenChange={setOpen}><Drawer.Content placement="right"><Drawer.Dialog className="monitor-run-drawer" aria-label={t('monitor:run.details')}><Drawer.Header><div><Drawer.Heading>{t('monitor:run.details')}</Drawer.Heading><p className="hint">{t('monitor:run.context',{name:project.name})}</p></div><Button variant="ghost" isIconOnly aria-label={t('monitor:run.close')} onPress={()=>setOpen(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>{open&&<ProjectToolTabs stateId="run-tools" label={t('monitor:run.tools')} tabs={runTools.map(([id,key])=>[id,t(`monitor:run.${key}`)] as const)} active={tool} onSelect={setTool} className="monitor-run-tools" regionLabel={t('monitor:run.region')}>
   {tool==='summary'&&<><HistoryRunSummary {...{adapter,runId,onError}} summary={run} healthDetails={false}/>{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={()=>setTool('anomalies')} onShowRecording={()=>setTool('persistence')}/>}</>}
   {tool==='anomalies'&&<AnomalyTool {...{adapter,runId,onError}} onFocus={(id,from,until)=>{setFocus(previous=>({id,from,until,revision:(previous?.revision??0)+1}));setOpen(false);}}/>}
   {tool==='persistence'&&<RecordingStatus monitor={monitor}/>}
   {tool==='frozen'&&<FrozenTool {...{adapter,runId,onError}}/>}
   {tool==='control'&&<ProjectControlResult project={project} receipt={controlResult}/>}
  </ProjectToolTabs>}</Drawer.Body><Drawer.Footer><span className="hint">{t('monitor:run.independent')}</span><Button onPress={()=>setOpen(false)}>{t('monitor:run.back')}</Button></Drawer.Footer></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </div>;
}
export {ProjectHistory,type ProjectHistoryState} from './project-history';
