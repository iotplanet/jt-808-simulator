import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
import {hostError} from './contracts';
import {diagnosticPresentation} from './diagnostic-presentation';
import {InlineAlert} from './inline-alert';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Alert} from '@heroui/react/alert';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Description} from '@heroui/react/description';
import {Dropdown} from '@heroui/react/dropdown';
import {ProgressBar} from '@heroui/react/progress-bar';
import {Switch} from '@heroui/react/switch';
import {Activity,ArrowRight,ChevronDown,Clock3,FolderKanban,GitBranch,HardDrive,Info,Network,Pencil,Radio,RotateCcw,ShieldCheck} from 'lucide-react';
import type {ProjectDetails,ProjectIntentState,ProjectSummary,RetentionStatus} from './contracts';
import type {ProjectAdapter,ProjectOperations} from './project-contracts';
import type {ProjectDraft} from './project-state';
import {Button,Details,Input,Label} from './ui';
import {JsonView} from './components';
import {CodeEditor} from './code-editor';
import {formatDateTime} from './display-time';
import {RunHealthBadge,RunHealthSummary} from './project-run-health';
import {useViewState} from './view-state';
import './project-overview.css';

interface OverviewProps {
 adapter:ProjectAdapter;project:ProjectSummary;draft:ProjectDraft;busy:boolean;
 update:(draft:ProjectDraft)=>void;perform:(work:()=>Promise<unknown>,message?:string)=>Promise<void>;
 onReload:()=>void;onConfig:()=>void;focusName:boolean;onNameFocused:()=>void;
}
function OverviewMetric({label,value,unit,detail,icon,tone,badge}:{label:string;value:string;unit?:string;detail:ReactNode;icon:ReactNode;tone:'accent'|'cyan'|'violet'|'indigo';badge?:ReactNode}){
 useWorkbenchTranslation();
 return <Card className="overview-metric" data-tone={tone} role="group" aria-label={label}>
  <div className="overview-metric-label"><span>{label}</span>{icon}</div>
  <div className="overview-metric-value"><strong>{value}</strong>{unit&&<span>{unit}</span>}{badge}</div>
  <div className="overview-metric-detail">{detail}</div>
 </Card>;
}
const count=(value:number)=>formatNumber(value);
const lifecycle={get accepted(){return t('shell:states.accepted');},get running(){return t('shell:states.running');},get stopping(){return t('shell:states.stopping');},get finished(){return t('shell:states.finished');}};

export function ProjectOverview({adapter,project,draft,update,perform,busy,onReload,onConfig,focusName,onNameFocused}:OverviewProps){
 useWorkbenchTranslation();
 const nameInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(!focusName)return;const frame=requestAnimationFrame(()=>{nameInput.current?.focus();nameInput.current?.select();onNameFocused();});return()=>cancelAnimationFrame(frame);},[focusName,onNameFocused]);
 const [intent,setIntent]=useState<ProjectIntentState>();const [retention,setRetention]=useState<RetentionStatus>();
 const [latest,setLatest]=useViewState<ProjectDetails>('latest');const [cliExport,setCliExport]=useViewState<ProjectOperations['profileExport']['output']>('cliExport');
 useEffect(()=>{let alive=true;void Promise.all([adapter.call('projectIntent',{projectId:project.id}),adapter.call('projectRetention',{projectId:project.id})]).then(([i,r])=>{if(alive){setIntent(i);setRetention(r);}}).catch(()=>{});return()=>{alive=false;};},[adapter,project.id,project.activeRun?.updatedAt]);
 const exportProfile=()=>perform(async()=>setCliExport(await adapter.call('profileExport',{projectId:project.id})));
 const {profile,execution}=draft.config,total=profile.groups.reduce((n,group)=>n+group.count,0);
 const tcp=profile.groups.reduce((n,group)=>n+((group.server?.transport??profile.server.transport)==='tcp'?group.count:0),0),udp=total-tcp;
 const versions=(['2011','2013','2019'] as const).map(version=>({version,count:profile.groups.reduce((n,group)=>n+(group.version===version?group.count:0),0)}));
 const duration=execution.duration;
 const durationText=duration.mode==='continuous'?t('overview:continuous'):duration.duration.replace(/^(\d+)(ms|s|m|h)$/,(_match,amount:string,unit:string)=>`${amount} ${t(`common:units.${unit}`)}`)||t('overview:missing');
 const run=project.activeRun,runColor=run?.lifecycle==='running'?'success':run?'warning':'default';
 const result=intent?.recoveryResult;
 const recoveryError=result&&typeof result==='object'&&'error' in result&&result.status==='failed'?hostError(result.error).detail:undefined;
 const recovery=execution.recovery,conflict=draft.baseRevision!==project.revision;
 return <section className="project-overview" aria-label={t('shell:overview')}>
  <header className="overview-heading">
   <div className="overview-identity"><span className="overview-project-icon"><FolderKanban size={23}/></span><div><div className="overview-project-title"><h2>{draft.name||t('overview:unnamed')}</h2><Chip size="sm" variant="soft" color={runColor}>{run?lifecycle[run.lifecycle]:t('shell:states.stopped')}</Chip></div><p>{t('shell:overview')}<span>·</span>{adapter.kind==='web'?t('projects:serverExecution'):t('projects:localExecution')}</p></div></div>
   <div className="overview-actions">
    <Dropdown><Button variant="ghost" isDisabled={busy}><GitBranch size={14}/>{t('overview:revisionsExport')}<ChevronDown size={13}/></Button><Dropdown.Popover><Dropdown.Menu aria-label={t('overview:revisionsExport')} onAction={key=>{if(key==='reload')onReload();else if(key==='compare')void perform(async()=>setLatest(await adapter.call('projectGet',{projectId:project.id})));else if(key==='cli')void exportProfile();}}><Dropdown.Item id="compare" textValue={t('overview:compareLatest')}>{t('overview:compareLatest')}</Dropdown.Item><Dropdown.Item id="reload" textValue={t('overview:discardDraft')}><Label className="text-warning-soft-foreground">{t('overview:discardDraft')}</Label></Dropdown.Item><Dropdown.Item id="cli" textValue={t('overview:exportCli')}>{t('overview:exportCli')}</Dropdown.Item></Dropdown.Menu></Dropdown.Popover></Dropdown>
    <Button variant="secondary" onPress={onConfig}><Radio size={14}/>{t('overview:editTerminals')}<ArrowRight size={13}/></Button>
   </div>
  </header>
  {conflict&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{t('overview:baselineConflict')}</Alert.Title><Alert.Description>{t('overview:compareFirst')}</Alert.Description></Alert.Content></Alert>}
  <div className="overview-metrics">
   <OverviewMetric label={t('overview:configuredTerminals')} value={count(total)} unit={t('common:units.terminal')} icon={<Radio size={17}/>} tone="accent" badge={<Chip size="sm" variant="soft">{t('shell:groupCount',{count:count(profile.groups.length)})}</Chip>} detail={<>TCP {count(tcp)}<span>·</span>UDP {count(udp)}</>}/>
   <OverviewMetric label={t('overview:duration')} value={durationText} icon={<Clock3 size={17}/>} tone="cyan" detail={duration.mode==='continuous'?t('overview:continuousHint'):t('overview:finiteHint')}/>
   <OverviewMetric label={t('dashboard:configRevision')} value={`r${project.revision}`} icon={<GitBranch size={17}/>} tone="violet" badge={<Chip size="sm" variant="soft" color={draft.dirty?'warning':'default'}>{draft.dirty?t('shell:unsaved'):t('shell:saved')}</Chip>} detail={<>{t('shell:basedOn',{revision:draft.baseRevision})}{run&&<> · {t('projects:activeRevision',{revision:run.revision})}</>}</>}/>
   <OverviewMetric label={t('overview:packetFiles')} value={retention?formatNumber(retention.artifactBytes/1048576,{minimumFractionDigits:1,maximumFractionDigits:1}):'—'} unit="MiB" icon={<HardDrive size={17}/>} tone="indigo" detail={t('overview:hostBudget',{value:retention?`${count(retention.hostBudgetBytes/1048576)} MiB`:t('common:units.loading')})}/>
  </div>
  <div className="overview-main-grid">
   <Card className="overview-settings">
    <Card.Header className="overview-card-heading"><Card.Title><Pencil size={16}/>{t('overview:projectConfig')}</Card.Title><Chip size="sm" variant="soft" color={draft.dirty?'warning':'default'}>{draft.dirty?t('shell:currentDraft'):t('overview:sameSaved')}</Chip></Card.Header>
    <Card.Content>
     <div className="project-form-grid project-metadata-fields" role="group" aria-label={t('overview:basicInfo')}><Label>{t('projects:projectName')}<Input ref={nameInput} variant="secondary" aria-label={t('overview:editName')} value={draft.name} required onChange={e=>update({...draft,name:e.target.value})}/></Label><Label>{t('overview:description')}<Input variant="secondary" aria-label={t('overview:editDescription')} value={draft.description} placeholder={t('overview:descriptionPlaceholder')} onChange={e=>update({...draft,description:e.target.value})}/></Label></div>
     <p className="overview-help">{t('overview:saveHint')}</p>
     <div className="overview-config-map" role="group" aria-label={t('overview:terminalSummary')}>
      <div className="overview-subheading"><h3><Network size={15}/>{t('dashboard:transport')}</h3><span>{t('overview:currentDraftCount',{count:count(total)})}</span></div>
      <div className="overview-transport-bar" role="img" aria-label={t('overview:transportCounts',{tcp:count(tcp),udp:count(udp)})}><span className="overview-tcp" style={{width:`${total?tcp/total*100:0}%`}}/><span className="overview-udp" style={{width:`${total?udp/total*100:0}%`}}/></div>
      <div className="overview-transport-legend"><span><i className="overview-tcp"/>TCP<strong>{count(tcp)}</strong><small>{t('common:units.terminal')}</small></span><span><i className="overview-udp"/>UDP<strong>{count(udp)}</strong><small>{t('common:units.terminal')}</small></span></div>
      <div className="overview-subheading"><h3>{t('dashboard:edition')}</h3><span>JT/T 808</span></div>
      <div className="overview-editions">{versions.map(({version,count:amount},index)=><div key={version} className="overview-edition"><span>{version}</span><strong>{count(amount)}<small>{t('common:units.terminal')}</small></strong><ProgressBar className="overview-edition-progress" data-tone={(['accent','violet','cyan'] as const)[index]} aria-label={t('overview:editionShare',{edition:version})} value={total?amount/total*100:0} size="sm" color="accent"><ProgressBar.Track><ProgressBar.Fill/></ProgressBar.Track></ProgressBar></div>)}</div>
     </div>
    </Card.Content>
   </Card>
   <Card className="overview-execution">
    <Card.Header className="overview-card-heading"><Card.Title><ShieldCheck size={16}/>{t('projects:tools.execution')}</Card.Title><Chip size="sm" variant="soft" color={project.autoRunOnHostStart?'accent':'default'}>{t('overview:autoRecovery')}{project.autoRunOnHostStart?t('overview:enabled'):t('overview:disabled')}</Chip></Card.Header>
    <Card.Content>
     <div className="overview-run" data-running={run?.lifecycle==='running'}><span className="overview-run-icon"><Activity size={23}/></span><div><h3>{run?lifecycle[run.lifecycle]:t('overview:waitStart')}</h3><p>{run?t('overview:executingRevision',{revision:run.revision}):t('overview:startHint')}</p></div>{run&&<RunHealthBadge health={run.health}/>}</div>
     {run&&<><div className="overview-run-id"><span>{t('overview:runId')}</span><code>{run.id}</code></div><RunHealthSummary run={run}/></>}
     <div className="overview-recovery-toggle"><Switch aria-label={t('overview:autoRun')} isSelected={project.autoRunOnHostStart} isDisabled={busy} onChange={enabled=>void perform(()=>adapter.call('projectAutoRun',{projectId:project.id,enabled}),t('overview:autoRunNotice'))}><Switch.Content><Switch.Control><Switch.Thumb/></Switch.Control><Label>{t('overview:autoRun')}</Label></Switch.Content><Description>{t('overview:autoRunHint')}</Description></Switch></div>
     <dl className="overview-recovery-facts"><div><dt>{t('overview:durableIntent')}</dt><dd><Chip size="sm" variant="soft" color={intent?.desiredState==='running'?'success':'default'}>{intent?intent.desiredState==='running'?t('overview:keepRunning'):t('overview:keepStopped'):t('common:units.loading')}</Chip><span className="overview-generation">{t('overview:generation',{value:intent?.controlGeneration??'—'})}</span></dd></div><div><dt>{t('projects:safeRecovery')}</dt><dd>{recovery.source==='scenario'?<code>{recovery.reference||t('shell:notSet')}</code>:<Chip size="sm" variant="soft" color={recovery.source==='builtin'?'accent':'default'}>{recovery.source==='builtin'?t('overview:builtinRecovery'):t('overview:recoveryDisabled')}</Chip>}</dd></div></dl>
     <div className="overview-recovery-note"><RotateCcw size={15}/><p>{t('overview:recoveryHint')}</p></div>
     {recoveryError?.code==='project.terminalCapacity'&&<InlineAlert status="warning" title={t('overview:lastRecovery')}>{diagnosticPresentation(recoveryError).message}</InlineAlert>}
     {intent?.recoveryResult&&<Details stateId="project-overview:details:1" className="overview-recovery-result" summary={<>{t('overview:lastRecovery')}</>}><JsonView stateId="project-overview:jsonview:2" value={intent.recoveryResult}/></Details>}
    </Card.Content>
   </Card>
  </div>
  {retention?.lastError&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{t('overview:maintenance')}</Alert.Title><Alert.Description>{retention.lastError}</Alert.Description></Alert.Content></Alert>}
  {cliExport&&<Card><Details stateId="project-overview:details:3" defaultOpen className="cli-export" summary={<>{t('overview:cliExportSaved')}</>}>
   <p className="hint">{t('overview:cliExportHint')}</p>
   <CodeEditor stateId="project-overview:codeeditor:4" label={t('overview:cliArguments')} language="text" value={cliExport.cliArguments.join(' ')} readOnly rows={2}/>
   {cliExport.warnings.length>0&&<InlineAlert status="warning" title={t('overview:cliWarnings')}><ul>{cliExport.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul></InlineAlert>}
   <div className="project-toolbar"><Button onPress={()=>void perform(()=>adapter.saveFile('jt808-profile.json',JSON.stringify(cliExport.profile,null,2)))}>{t('overview:downloadProfile')}</Button><Button onPress={()=>void perform(()=>adapter.saveFile('jt808-cli-compatibility.json',JSON.stringify({cliArguments:cliExport.cliArguments,warnings:cliExport.warnings,resourcePaths:Object.keys(cliExport.resources)},null,2)))}>{t('overview:downloadNotes')}</Button></div>
   {Object.entries(cliExport.resources).map(([path,content])=><p key={path}><code>{path}</code> <Button onPress={()=>void perform(()=>adapter.saveFile(path.split('/').pop()??'scenario.json',content))}>{t('overview:downloadScenario',{path:path})}</Button></p>)}
  </Details></Card>}
  {latest&&<Card><Details stateId="project-overview:details:5" defaultOpen className="revision-comparison" summary={t('overview:revisionCompare',{draft:draft.baseRevision,server:latest.revision.revision})}>
   <div className="grid-two"><section aria-label={t('overview:latestConfig')}><h3>{t('overview:serverRevision',{revision:latest.revision.revision})}</h3><JsonView stateId="project-overview:jsonview:6" value={{name:latest.summary.name,description:latest.summary.description,config:latest.revision.config}}/></section><section aria-label={t('overview:localDraftConfig')}><h3>{t('overview:localDraft')}</h3><JsonView stateId="project-overview:jsonview:7" value={{name:draft.name,description:draft.description,config:draft.config}}/></section></div>
   <p className="hint">{t('overview:adoptBaselineHint')}</p>
   <Button isDisabled={latest.revision.revision===draft.baseRevision} onPress={()=>update({...draft,baseRevision:latest.revision.revision})}>{t('overview:adoptBaseline',{revision:latest.revision.revision})}</Button>
  </Details></Card>}
  <footer className="overview-footer"><p><Info size={14}/>{adapter.kind==='web'?t('overview:webLifetime'):t('overview:desktopLifetime')}</p><span>{t('overview:modifiedAt')}<time dateTime={project.updatedAt}>{formatDateTime(project.updatedAt)}</time></span></footer>
 </section>;
}
