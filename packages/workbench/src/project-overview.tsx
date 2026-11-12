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
function OverviewMetric({label,value,unit,detail,icon,tone,badge}:{label:string;value:string;unit?:string;detail:ReactNode;icon:ReactNode;tone:string;badge?:ReactNode}){
 return <Card className="overview-metric" data-tone={tone} role="group" aria-label={label}>
  <div className="overview-metric-label"><span>{label}</span>{icon}</div>
  <div className="overview-metric-value"><strong>{value}</strong>{unit&&<span>{unit}</span>}{badge}</div>
  <div className="overview-metric-detail">{detail}</div>
 </Card>;
}
const count=(value:number)=>value.toLocaleString('zh-CN');
const lifecycle={accepted:'准备中',running:'运行中',stopping:'停止中',finished:'已结束'};

export function ProjectOverview({adapter,project,draft,update,perform,busy,onReload,onConfig,focusName,onNameFocused}:OverviewProps){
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
 const durationText=duration.mode==='continuous'?'持续运行':duration.duration.replace(/^(\d+)(ms|s|m|h)$/,(_match,amount:string,unit:string)=>`${amount} ${{ms:'毫秒',s:'秒',m:'分钟',h:'小时'}[unit]}`)||'未填写';
 const run=project.activeRun,runColor=run?.lifecycle==='running'?'success':run?'warning':'default';
 const recovery=execution.recovery,conflict=draft.baseRevision!==project.revision;
 return <section className="project-overview" aria-label="项目概览">
  <header className="overview-heading">
   <div className="overview-identity"><span className="overview-project-icon"><FolderKanban size={23}/></span><div><div className="overview-project-title"><h2>{draft.name||'未命名项目'}</h2><Chip size="sm" variant="soft" color={runColor}>{run?lifecycle[run.lifecycle]:'已停止'}</Chip></div><p>项目概览<span>·</span>{adapter.kind==='web'?'服务器执行':'本机执行'}</p></div></div>
   <div className="overview-actions">
    <Dropdown><Button variant="ghost" isDisabled={busy}><GitBranch size={14}/>修订与兼容导出<ChevronDown size={13}/></Button><Dropdown.Popover><Dropdown.Menu aria-label="修订与兼容导出" onAction={key=>{if(key==='reload')onReload();else if(key==='compare')void perform(async()=>setLatest(await adapter.call('projectGet',{projectId:project.id})));else if(key==='cli')void exportProfile();}}><Dropdown.Item id="compare" textValue="对比最新修订与草稿">对比最新修订与草稿</Dropdown.Item><Dropdown.Item id="reload" textValue="放弃草稿并载入最新修订"><Label className="text-warning-soft-foreground">放弃草稿并载入最新修订</Label></Dropdown.Item><Dropdown.Item id="cli" textValue="导出 CLI profile 与兼容提示">导出 CLI profile 与兼容提示</Dropdown.Item></Dropdown.Menu></Dropdown.Popover></Dropdown>
    <Button variant="secondary" onPress={onConfig}><Radio size={14}/>编辑终端配置<ArrowRight size={13}/></Button>
   </div>
  </header>
  {conflict&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>草稿基线与最新修订不同</Alert.Title><Alert.Description>请先对比最新修订；保存仍会检查修订冲突。</Alert.Description></Alert.Content></Alert>}
  <div className="overview-metrics">
   <OverviewMetric label="配置终端" value={count(total)} unit="台" icon={<Radio size={17}/>} tone="accent" badge={<Chip size="sm" variant="soft">{count(profile.groups.length)} 组</Chip>} detail={<>TCP {count(tcp)}<span>·</span>UDP {count(udp)}</>}/>
   <OverviewMetric label="运行时长" value={durationText} icon={<Clock3 size={17}/>} tone="success" detail={duration.mode==='continuous'?'持续执行，直到手动停止':'有限时长 · 按当前草稿配置'}/>
   <OverviewMetric label="配置修订" value={`r${project.revision}`} icon={<GitBranch size={17}/>} tone="violet" badge={<Chip size="sm" variant="soft" color={draft.dirty?'warning':'default'}>{draft.dirty?'未保存':'已保存'}</Chip>} detail={<>草稿基于 r{draft.baseRevision}{run&&<> · 活动 r{run.revision}</>}</>}/>
   <OverviewMetric label="报文文件" value={retention?(retention.artifactBytes/1048576).toFixed(1):'—'} unit="MiB" icon={<HardDrive size={17}/>} tone="warning" detail={<>宿主共享预算 {retention?`${count(retention.hostBudgetBytes/1048576)} MiB`:'加载中'}</>}/>
  </div>
  <div className="overview-main-grid">
   <Card className="overview-settings">
    <Card.Header className="overview-card-heading"><Card.Title><Pencil size={16}/>项目配置</Card.Title><Chip size="sm" variant="soft" color={draft.dirty?'warning':'default'}>{draft.dirty?'当前草稿':'与已保存配置一致'}</Chip></Card.Header>
    <Card.Content>
     <div className="project-form-grid project-metadata-fields" role="group" aria-label="项目基本信息"><Label>项目名称<Input ref={nameInput} variant="secondary" aria-label="编辑项目名称" value={draft.name} required onChange={e=>update({...draft,name:e.target.value})}/></Label><Label>项目说明<Input variant="secondary" aria-label="编辑项目说明" value={draft.description} placeholder="描述这个项目的测试目标" onChange={e=>update({...draft,description:e.target.value})}/></Label></div>
     <p className="overview-help">修改后点击顶部保存，或按 ⌘ / Ctrl + S。活动运行保留启动时的配置。</p>
     <div className="overview-config-map" role="group" aria-label="终端配置概况">
      <div className="overview-subheading"><h3><Network size={15}/>传输方式</h3><span>当前草稿 · {count(total)} 台</span></div>
      <div className="overview-transport-bar" role="img" aria-label={`传输方式：TCP ${tcp} 台，UDP ${udp} 台`}><span className="overview-tcp" style={{width:`${total?tcp/total*100:0}%`}}/><span className="overview-udp" style={{width:`${total?udp/total*100:0}%`}}/></div>
      <div className="overview-transport-legend"><span><i className="overview-tcp"/>TCP<strong>{count(tcp)}</strong><small>台</small></span><span><i className="overview-udp"/>UDP<strong>{count(udp)}</strong><small>台</small></span></div>
      <div className="overview-subheading"><h3>协议版本</h3><span>JT/T 808</span></div>
      <div className="overview-editions">{versions.map(({version,count:amount},index)=><div key={version} className="overview-edition"><span>{version}</span><strong>{count(amount)}<small>台</small></strong><ProgressBar aria-label={`${version} 终端占比`} value={total?amount/total*100:0} size="sm" color={(['accent','warning','success'] as const)[index]}><ProgressBar.Track><ProgressBar.Fill/></ProgressBar.Track></ProgressBar></div>)}</div>
     </div>
    </Card.Content>
   </Card>
   <Card className="overview-execution">
    <Card.Header className="overview-card-heading"><Card.Title><ShieldCheck size={16}/>运行与恢复</Card.Title><Chip size="sm" variant="soft" color={project.autoRunOnHostStart?'accent':'default'}>自动恢复{project.autoRunOnHostStart?'已开启':'已关闭'}</Chip></Card.Header>
    <Card.Content>
     <div className="overview-run" data-running={run?.lifecycle==='running'}><span className="overview-run-icon"><Activity size={23}/></span><div><h3>{run?lifecycle[run.lifecycle]:'等待启动'}</h3><p>{run?`正在执行已接受的 r${run.revision} 配置`:'点击顶部「启动」，执行最新保存的配置。'}</p></div>{run&&<RunHealthBadge health={run.health}/>}</div>
     {run&&<><div className="overview-run-id"><span>运行标识</span><code>{run.id}</code></div><RunHealthSummary run={run}/></>}
     <div className="overview-recovery-toggle"><Switch aria-label="宿主启动时自动运行" isSelected={project.autoRunOnHostStart} isDisabled={busy} onChange={enabled=>void perform(()=>adapter.call('projectAutoRun',{projectId:project.id,enabled}),'自动运行开关已更新。开启开关不会启动已停止项目。')}><Switch.Content><Switch.Control><Switch.Thumb/></Switch.Control><Label>宿主启动时自动运行</Label></Switch.Content><Description>允许恢复最后接受的运行快照。开启后不会立即启动已停止项目。</Description></Switch></div>
     <dl className="overview-recovery-facts"><div><dt>持久运行意图</dt><dd><Chip size="sm" variant="soft" color={intent?.desiredState==='running'?'success':'default'}>{intent?intent.desiredState==='running'?'保持运行':'保持停止':'加载中'}</Chip><span className="overview-generation">代次 {intent?.controlGeneration??'—'}</span></dd></div><div><dt>安全恢复入口</dt><dd>{recovery.source==='scenario'?<code>{recovery.reference||'未设置'}</code>:<Chip size="sm" variant="soft" color={recovery.source==='builtin'?'accent':'default'}>{recovery.source==='builtin'?'内置安全入口':'已禁用'}</Chip>}</dd></div></dl>
     <div className="overview-recovery-note"><RotateCcw size={15}/><p>恢复会创建新的运行段，不恢复旧连接及未完成请求。恢复入口按当前草稿显示，实际恢复使用上次接受的快照。</p></div>
     {intent?.recoveryResult&&<Details className="overview-recovery-result" summary={<>最近恢复结果</>}><JsonView value={intent.recoveryResult}/></Details>}
    </Card.Content>
   </Card>
  </div>
  {retention?.lastError&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>报文文件维护提示</Alert.Title><Alert.Description>{retention.lastError}</Alert.Description></Alert.Content></Alert>}
  {cliExport&&<Card><Details defaultOpen className="cli-export" summary={<>CLI 兼容导出 · 已保存修订</>}>
   <p className="hint">先下载 profile。自定义场景请按下表相对路径放在 profile 同级目录中，文件选择器不会自动创建子目录。执行参数包含持续模式；恢复、保留和账号设置由宿主管理。</p>
   <CodeEditor label="CLI 执行参数" language="text" value={cliExport.cliArguments.join(' ')} readOnly rows={2}/>
   {cliExport.warnings.length>0&&<InlineAlert status="warning" title="CLI 导出兼容提示"><ul>{cliExport.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul></InlineAlert>}
   <div className="project-toolbar"><Button onPress={()=>void perform(()=>adapter.saveFile('jt808-profile.json',JSON.stringify(cliExport.profile,null,2)))}>下载 CLI profile</Button><Button onPress={()=>void perform(()=>adapter.saveFile('jt808-cli-compatibility.json',JSON.stringify({cliArguments:cliExport.cliArguments,warnings:cliExport.warnings,resourcePaths:Object.keys(cliExport.resources)},null,2)))}>下载兼容说明</Button></div>
   {Object.entries(cliExport.resources).map(([path,content])=><p key={path}><code>{path}</code> <Button onPress={()=>void perform(()=>adapter.saveFile(path.split('/').pop()??'scenario.json',content))}>下载场景 {path}</Button></p>)}
  </Details></Card>}
  {latest&&<Card><Details defaultOpen className="revision-comparison" summary={<>修订对比 · 草稿 r{draft.baseRevision} / 服务器 r{latest.revision.revision}</>}>
   <div className="grid-two"><section aria-label="服务器最新配置"><h3>服务器 r{latest.revision.revision}</h3><JsonView value={{name:latest.summary.name,description:latest.summary.description,config:latest.revision.config}}/></section><section aria-label="本地草稿配置"><h3>本地草稿</h3><JsonView value={{name:draft.name,description:draft.description,config:draft.config}}/></section></div>
   <p className="hint">核对后可保留整份本地草稿并更新保存基线。再次保存会覆盖上方服务器配置；如果服务器又有新修订，仍会拒绝保存。</p>
   <Button isDisabled={latest.revision.revision===draft.baseRevision} onPress={()=>update({...draft,baseRevision:latest.revision.revision})}>保留草稿并采用 r{latest.revision.revision} 基线</Button>
  </Details></Card>}
  <footer className="overview-footer"><p><Info size={14}/>{adapter.kind==='web'?'浏览器关闭、退出和会话过期后，项目由服务器继续执行。':'最小化窗口不停止执行；退出 Desktop 会收尾本机端点。'}</p><span>最近修改 <time dateTime={project.updatedAt}>{formatDateTime(project.updatedAt)}</time></span></footer>
 </section>;
}
