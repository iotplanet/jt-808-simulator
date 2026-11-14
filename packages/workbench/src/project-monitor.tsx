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
import {runLifecycleLabels} from './project-health';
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
     if(!runId)throw new Error('请先选择当前项目的运行。');
     const body=await adapter.call('runPacket',{runId,eventId:String(data.eventId)});
     if(body.state==='gap')throw new Error(`报文已清理或不可用：${body.reason}`);result=body.entry;break;
    }
    default:throw new HostError({category:'configuration',message:'此操作需要明确的项目上下文。'});
   }
   return result as never;
  },subscribe:()=>()=>{},openFile:()=>adapter.openFile(),saveFile:(name,content)=>adapter.saveFile(name,content),preference:async()=>null,setPreference:async()=>{},
 };
}
const runTools=[['summary','运行摘要'],['anomalies','异常上下文'],['persistence','保留与落盘'],['frozen','冻结配置'],['control','控制结果']] as const;
type RunTool=(typeof runTools)[number][0];
export function ProjectMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId?:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 if(!runId)return <div className="project-monitor"><ProjectControlBar project={project} receipt={controlResult}/><InlineAlert status="accent" role="status" className="monitor-empty-notice" title="当前没有活动运行">点击顶部“启动”开始模拟，终端状态与收发报文会显示在这里。已结束的运行可从“运行历史”查看。</InlineAlert></div>;
 return <ViewStateScope name={`run:${runId}`}><RunningMonitor key={runId} {...{adapter,runId,project,controlResult,perform,onError}}/></ViewStateScope>;
}
function RunningMonitor({adapter,runId,project,controlResult,perform,onError}:{adapter:ProjectAdapter;runId:string;project:ProjectSummary;controlResult?:ProjectControlReceipt;perform:Perform;onError:(e:unknown)=>void}){
 const monitor=usePoll(()=>adapter.call('runMonitor',{runId}),[adapter,runId],onError,1000,'monitor');
 const [open,setOpen]=useState(false),[tool,setTool]=useViewState<RunTool>('runTool','summary');
 const [focus,setFocus]=useViewState<MonitorFocus>('anomalyFocus');
 const show=(value:RunTool)=>{setTool(value);setOpen(true);};
 const run=monitor?.run,state=object(monitor?.snapshot),all=Array.isArray(state.terminals)?state.terminals:[];
 const traffic=object(object(object(state.metrics).total).traffic);
 const codec=useMemo(()=>projectCodecAdapter(adapter,runId),[adapter,runId]);
 const metrics=[['在线终端',`${all.filter(t=>object(t).state==='online').length} / ${all.length}`,'实时','success'],['成功交互',traffic.successfulOperations,'累计','accent'],['确认位置点',traffic.confirmedPositionPoints,'累计','accent'],['失败操作',traffic.failedOperations,'累计',Number(traffic.failedOperations)>0?'danger':'default']] as const;
 return <div className="project-monitor monitor-workspace">
  <header className="monitor-run-toolbar" aria-label="本次运行摘要"><Chip size="sm" variant="soft" color={run?.lifecycle==='running'?'success':'default'}>{run?runLifecycleLabels[run.lifecycle]:'读取运行状态…'}</Chip><div className="monitor-summary-metrics" role="group" aria-label="本次运行指标">{metrics.map(([name,value,scope,tone])=><div key={name} className="monitor-summary-metric" role="group" aria-label={name} title={`${scope==='累计'?'本次运行累计，独立于详情保留':'当前连接状态'} · ${name}`}><span>{name}</span><strong data-tone={tone}>{value===undefined?'—':String(value)}</strong><small>{scope}</small></div>)}</div><div className="monitor-run-actions">{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={()=>show('anomalies')} onShowRecording={()=>show('persistence')} compact trigger={<Info size={14}/>} triggerIconOnly/>}<Button variant="ghost" onPress={()=>show('summary')}><Info size={14}/>运行详情</Button><Button variant="ghost" title="下载当前运行报告" onPress={()=>void perform(async()=>adapter.saveFile(`report-${runId}.json`,JSON.stringify(await adapter.call('runReport',{runId}),null,2)))}><Download size={14}/>下载报告</Button></div></header>
  <ProjectTerminalWorkspace {...{adapter,runId,monitor,focus,perform,onError}} codecAdapter={codec} onShowRecording={()=>show('persistence')}/>
  <Drawer.Backdrop isOpen={open} onOpenChange={setOpen}><Drawer.Content placement="right"><Drawer.Dialog className="monitor-run-drawer" aria-label="运行详情"><Drawer.Header><div><Drawer.Heading>运行详情</Drawer.Heading><p className="hint">{project.name} · 本次运行 · 所有终端</p></div><Button variant="ghost" isIconOnly aria-label="关闭运行详情" onPress={()=>setOpen(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>{open&&<ProjectToolTabs label="运行详情工具" tabs={runTools} active={tool} onSelect={setTool} className="monitor-run-tools" regionLabel="运行工具区">
   {tool==='summary'&&<><HistoryRunSummary {...{adapter,runId,onError}} summary={run} healthDetails={false}/>{monitor&&<RunHealthSummary run={monitor.run} snapshot={monitor.snapshot} onShowAnomalies={()=>setTool('anomalies')} onShowRecording={()=>setTool('persistence')}/>}</>}
   {tool==='anomalies'&&<AnomalyTool {...{adapter,runId,onError}} onFocus={(id,from,until)=>{setFocus(previous=>({id,from,until,revision:(previous?.revision??0)+1}));setOpen(false);}}/>}
   {tool==='persistence'&&<RecordingStatus monitor={monitor}/>}
   {tool==='frozen'&&<FrozenTool {...{adapter,runId,onError}}/>}
   {tool==='control'&&<ProjectControlResult project={project} receipt={controlResult}/>}
  </ProjectToolTabs>}</Drawer.Body><Drawer.Footer><span className="hint">运行级信息，独立于当前选中的终端。</span><Button onPress={()=>setOpen(false)}>返回监控</Button></Drawer.Footer></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </div>;
}
export {ProjectHistory,type ProjectHistoryState} from './project-history';
