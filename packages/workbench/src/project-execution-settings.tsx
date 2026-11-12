import {useId,useMemo} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Alert} from '@heroui/react/alert';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {Clock3,Info,Library,RotateCcw,ShieldCheck,Waypoints} from 'lucide-react';
import type {ProjectConfig} from './contracts';
import {Button,Input,Label,Select,SelectOption} from './ui';
import {projectScenarioChoices,resolveScenario} from './scenario-catalog';
import {useViewState} from './view-state';
import {DurationField} from './duration-field';
import {FieldHelpLabel} from './field-help';
import './project-execution-settings.css';

const executionHelp={
 '运行方式':{meaning:'选择项目是否设置运行截止时间：有限时长到期后停止，持续运行没有固定截止时间。',note:'持续运行不会循环重跑已结束的一次性步骤。需要长期发送心跳或位置时，请在场景中设置周期活动；终端失败仍按重连与局部失败策略处理。'},
 '运行时长':{meaning:'本次项目运行的总时限。例如 60 s 表示运行一分钟，到期后停止本项目的终端。',note:'填写大于 0 的整数，可选择 ms / s / m / h。时限包含渐进接入阶段，不是每台终端各自运行这么久；宿主恢复后仍沿用原截止时间，不会重新计满。'},
 '渐进接入':{meaning:'把全部终端分散在这段时间内接入。例如 100 个终端设置 10 s，会在约十秒内陆续接入；0 s 表示同时接入。',note:'有限运行时必须短于运行时长；较晚接入的终端可运行时间更短。它只控制接入节奏，不改变场景中的心跳、位置上报间隔。'},
 '重连策略':{meaning:'终端遇到可恢复的连接故障时，选择按有限次数重试，或按退避策略持续尝试。',note:'持续尝试仍会在项目停止或到期时结束，不会把所有错误都当成断线。重连仅处理当前终端的连接，宿主进程重启需配置下方的安全恢复入口。'},
 '重连次数':{meaning:'每个终端在当前运行段内可使用的重连次数，不包含首次连接。例如 3 表示最多再尝试连接三次。',note:'填写非负整数；0 表示不自动重连。次数按终端累计，成功重连后也不会归零；这不是报文重发次数。连接超时、重连退避等参数在“连接与生成”中配置。'},
 '局部失败':{meaning:'某个终端或场景执行失败时，选择让其他终端继续，或停止当前项目的全部终端。',note:'“其他终端继续”不代表自动重跑失败的场景；连接恢复仍遵循重连策略。该设置只影响本项目，不会停止其他项目；观测记录丢弃也不等于终端执行失败。'},
 '安全恢复入口':{meaning:'指定模拟器宿主重启后，新运行段从哪里开始。内置场景要求所有分组都使用内置场景；独立场景让所有分组使用同一份恢复场景。',note:'还需在“项目概览”开启“宿主启动时自动运行”，才会恢复仍有运行意图的项目。仅选择入口不会启动项目；恢复使用上次接受的配置快照，旧连接、未完成请求和临时变量不会延续。'},
 '恢复场景':{meaning:'选择当前项目中的独立场景资源，作为宿主恢复后所有分组的共同入口。同名场景通过资源路径区分。',note:'场景需自行完成连接、注册鉴权及变量初始化，只包含允许再次执行的步骤，并兼容项目中的协议版本。资源缺失或格式错误时不能选为新入口；可通过“查看恢复场景”打开原文。'},
};
type ExecutionFieldName=keyof typeof executionHelp;
function executionHelpContent(label:ExecutionFieldName){
 const {meaning,note}=executionHelp[label];return <><p>{meaning}</p><p>{note}</p></>;
}
function ExecutionFieldLabel({label,htmlFor}:{label:ExecutionFieldName;htmlFor?:string}){
 return <FieldHelpLabel label={label} htmlFor={htmlFor}>{executionHelpContent(label)}</FieldHelpLabel>;
}

/** Execution policy stays in the project draft; opening this view performs no host calls. */
export function ProjectExecutionSettings({config,onConfigChange,onManageScenarios}:{config:ProjectConfig;onConfigChange:(config:ProjectConfig)=>void;onManageScenarios:(reference?:string)=>void}){
 const fieldId=useId();
 const {profile,execution}=config,{duration,reconnect,recovery}=execution;
 const [finiteDuration,setFiniteDuration]=useViewState('finiteDuration',()=>duration.mode==='finite'?duration.duration:profile.duration??'60s');
 const [finiteAttempts,setFiniteAttempts]=useViewState('finiteAttempts',()=>reconnect.mode==='finite'?reconnect.attempts:3);
 const [recoveryReference,setRecoveryReference]=useViewState('recoveryReference',()=>recovery.source==='scenario'?recovery.reference:'');
 const changeExecution=(patch:Partial<ProjectConfig['execution']>)=>onConfigChange({...config,execution:{...execution,...patch}});
 const scenes=useMemo(()=>projectScenarioChoices(config.resources),[config.resources]);
 const selectedScene=recovery.source==='scenario'?resolveScenario(recovery.reference,scenes):undefined;
 const customGroups=profile.groups.some(group=>!(group.scenario??profile.scenario??'').startsWith('builtin:'));
 const recoveryIssue=recovery.source==='builtin'&&customGroups?'当前分组使用了自定义场景。若要开启宿主自动运行，请选择独立的恢复场景。':selectedScene?.issue?(recovery.source==='scenario'&&!recovery.reference?'请选择项目中的独立恢复场景。':selectedScene.issue):undefined;
 return <section className="project-execution-settings" aria-label="运行与恢复设置">
  <div className="project-settings-intro"><span className="project-settings-description">设置整个项目的运行节奏与异常处理。</span><Chip size="sm" variant="soft">项目级配置</Chip></div>
  <div className="execution-settings-grid">
   <Card variant="default" className="execution-card" aria-label="启动与时长" role="region">
    <Card.Header className="execution-card-heading"><div><Card.Title><Clock3 size={17}/>启动与时长</Card.Title><Card.Description>决定终端何时接入、项目运行多久。</Card.Description></div><Chip size="sm" variant="soft" color={duration.mode==='continuous'?'success':'accent'}>{duration.mode==='continuous'?'持续运行':'有限时长'}</Chip></Card.Header>
    <Card.Content className="execution-fields">
     <ExecutionChoice label="运行方式" value={duration.mode} options={[['finite','有限时长'],['continuous','持续运行']]} onChange={mode=>{if(duration.mode==='finite')setFiniteDuration(duration.duration);changeExecution({duration:mode==='continuous'?{mode:'continuous'}:{mode:'finite',duration:finiteDuration}});}}/>
     {duration.mode==='finite'?<div className="execution-field-group"><DurationField className="execution-field" label="运行时长" help={executionHelpContent('运行时长')} value={duration.duration} onChange={value=>{setFiniteDuration(value);changeExecution({duration:{mode:'finite',duration:value}});}}/><p className="execution-field-help">到达时限后自动停止，可从输入框右侧选择时间单位。</p></div>:<p className="execution-inline-note"><Info size={14}/>没有固定截止时间，可手动停止项目。</p>}
     <div className="execution-field-group"><DurationField className="execution-field" label="渐进接入" help={executionHelpContent('渐进接入')} value={profile.rampUp??'0s'} onChange={value=>onConfigChange({...config,profile:{...profile,rampUp:value}})}/><p className="execution-field-help">0s 同时接入；10s 将全部终端分散到 10 秒内接入。有限运行时须短于运行时长。</p></div>
    </Card.Content>
    <Card.Footer className="execution-card-note"><Waypoints size={14}/><span>持续运行不会重跑已结束的一次性步骤；心跳、位置上报等周期活动由场景声明。</span></Card.Footer>
   </Card>
   <Card variant="default" className="execution-card execution-card-reconnect" aria-label="断线与失败" role="region">
    <Card.Header className="execution-card-heading"><div><Card.Title><RotateCcw size={17}/>断线与失败</Card.Title><Card.Description>处理终端断线，以及执行中的局部失败。</Card.Description></div><Chip size="sm" variant="soft" color={execution.failure==='stopProject'?'danger':'warning'}>{execution.failure==='stopProject'?'失败即停':'终端独立'}</Chip></Card.Header>
    <Card.Content className="execution-fields">
     <ExecutionChoice label="重连策略" value={reconnect.mode} options={[['finite','有限次数'],['continuous','持续尝试']]} onChange={mode=>{if(reconnect.mode==='finite')setFiniteAttempts(reconnect.attempts);changeExecution({reconnect:mode==='continuous'?{mode:'continuous'}:{mode:'finite',attempts:finiteAttempts}});}}/>
     {reconnect.mode==='finite'?<div className="execution-field-group"><div className="execution-field"><ExecutionFieldLabel label="重连次数" htmlFor={`${fieldId}-attempts`}/><Input id={`${fieldId}-attempts`} variant="secondary" aria-label="重连次数" type="number" min={0} step={1} value={reconnect.attempts} onChange={event=>{const attempts=Number(event.target.value);setFiniteAttempts(attempts);changeExecution({reconnect:{mode:'finite',attempts}});}}/></div><p className="execution-field-help">0 表示不自动重连；连接参数与重连退避在“连接与生成”中配置。</p></div>:<p className="execution-inline-note"><Info size={14}/>按退避策略持续尝试，直到项目停止或到达时限。</p>}
     <div className="execution-field-group"><ExecutionChoice label="局部失败" value={execution.failure} options={[['continue','其他终端继续'],['stopProject','停止当前项目']]} onChange={failure=>changeExecution({failure:failure as ProjectConfig['execution']['failure']})}/><p className="execution-field-help">{execution.failure==='continue'?'单个终端失败时，其他终端继续执行。':'出现终端或场景失败时，停止本项目的全部终端。'}其他项目独立运行。</p></div>
    </Card.Content>
   </Card>
   <Card variant="default" className="execution-card execution-card-recovery" aria-label="宿主恢复入口" role="region">
    <Card.Header className="execution-card-heading"><div><Card.Title><ShieldCheck size={17}/>宿主恢复入口</Card.Title><Card.Description>为宿主重启后的新运行段指定入口；终端断线由上方重连策略处理。</Card.Description></div><Chip size="sm" variant="soft" color={recovery.source==='disabled'?'default':'accent'}>{recovery.source==='disabled'?'未配置恢复':recovery.source==='builtin'?'内置入口':'独立场景'}</Chip></Card.Header>
    <Card.Content className="execution-recovery-layout">
     <div className="execution-fields">
      <div className="execution-field-group"><ExecutionChoice label="安全恢复入口" value={recovery.source} options={[['disabled','禁用恢复'],['builtin','内置场景'],['scenario','独立场景']]} onChange={source=>{if(recovery.source==='scenario')setRecoveryReference(recovery.reference);changeExecution({recovery:source==='scenario'?{source:'scenario',reference:recoveryReference}:source==='builtin'?{source:'builtin'}:{source:'disabled'}});}}/><p className="execution-field-help">{recovery.source==='disabled'?'不提供宿主重启恢复入口，仍可手动启动项目。':recovery.source==='builtin'?'适用于全部分组都使用内置场景的项目。':'恢复时所有分组使用同一份独立场景，不沿用各组原场景。'}</p></div>
      {recovery.source==='scenario'&&<div className="execution-field-group"><div className="execution-field"><ExecutionFieldLabel label="恢复场景" htmlFor={`${fieldId}-scenario`}/><Select id={`${fieldId}-scenario`} variant="secondary" aria-label="恢复场景引用" value={recovery.reference} onValueChange={reference=>{setRecoveryReference(reference);changeExecution({recovery:{source:'scenario',reference}});}}><SelectOption value="" disabled>选择项目中的场景资源</SelectOption>{recovery.reference&&!scenes.some(scene=>scene.reference===recovery.reference)&&<SelectOption value={recovery.reference} disabled>{recovery.reference}（资源缺失）</SelectOption>}{scenes.map(scene=><SelectOption key={scene.reference} value={scene.reference} disabled={Boolean(scene.issue)}>{scene.title} · {scene.reference}</SelectOption>)}</Select></div>{selectedScene?.source==='project'&&<code className="execution-resource-path">{selectedScene.reference}</code>}<div className="execution-scene-actions"><Button variant="secondary" tone="accent" onPress={()=>onManageScenarios(selectedScene?.source==='project'?selectedScene.reference:undefined)}><Library size={14}/>{selectedScene?.source==='project'?'查看恢复场景':'管理场景资源'}</Button>{!scenes.length&&<span>先在“场景资源”中添加一份独立的恢复场景。</span>}</div></div>}
      {recoveryIssue&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{recoveryIssue}</Alert.Title></Alert.Content></Alert>}
     </div>
     <aside className="execution-recovery-help" aria-label="宿主恢复说明"><h4><Info size={14}/>何时生效</h4><p>在“项目概览”开启“宿主启动时自动运行”后，宿主重启会恢复仍有运行意图的项目。仅配置入口不会自动启动。</p><p>恢复使用上次接受的配置快照，创建新运行段；旧连接、未完成请求与临时变量不会延续。有限运行仍沿用原截止时间。</p>{recovery.source==='scenario'&&<p>恢复场景需自行完成连接、注册鉴权及变量初始化，仅放入允许再次执行的步骤。</p>}</aside>
    </Card.Content>
   </Card>
  </div>
 </section>;
}

function ExecutionChoice({label,value,options,onChange}:{label:ExecutionFieldName;value:string;options:readonly (readonly [string,string])[];onChange:(value:string)=>void}){
 return <RadioGroup variant="secondary" className="execution-choice-field" orientation="horizontal" value={value} onChange={onChange}>
  <ExecutionFieldLabel label={label}/><div className="execution-choice-options">{options.map(([key,title])=><Radio key={key} value={key}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{title}</Label></Radio.Content></Radio>)}</div>
 </RadioGroup>;
}
