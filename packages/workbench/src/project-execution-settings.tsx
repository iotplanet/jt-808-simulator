import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {useId} from 'react';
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
 durationLabel:{get meaning(){return t('projects:execution.durationHelp');},get note(){return t('projects:execution.durationNote');}},
 durationValue:{get meaning(){return t('projects:execution.durationValueHelp');},get note(){return t('projects:execution.durationValueNote');}},
 ramp:{get meaning(){return t('projects:execution.rampHelp');},get note(){return t('projects:execution.rampNote');}},
 reconnect:{get meaning(){return t('projects:execution.reconnectHelp');},get note(){return t('projects:execution.reconnectNote');}},
 attempts:{get meaning(){return t('projects:execution.attemptsHelp');},get note(){return t('projects:execution.attemptsNote');}},
 failure:{get meaning(){return t('projects:execution.failureHelp');},get note(){return t('projects:execution.failureNote');}},
 recovery:{get meaning(){return t('projects:execution.recoveryHelp');},get note(){return t('projects:execution.recoveryNote');}},
 scenario:{get meaning(){return t('projects:execution.scenarioHelp');},get note(){return t('projects:execution.scenarioNote');}},
};
type ExecutionFieldName=keyof typeof executionHelp;
function executionHelpContent(label:ExecutionFieldName){
 const {meaning,note}=executionHelp[label];return <><p>{meaning}</p><p>{note}</p></>;
}
function ExecutionFieldLabel({label,htmlFor}:{label:ExecutionFieldName;htmlFor?:string}){
 useWorkbenchTranslation();
 return <FieldHelpLabel label={t(`projects:execution.${label}`)} htmlFor={htmlFor}>{executionHelpContent(label)}</FieldHelpLabel>;
}

/** Execution policy stays in the project draft; opening this view performs no host calls. */
export function ProjectExecutionSettings({config,onConfigChange,onManageScenarios}:{config:ProjectConfig;onConfigChange:(config:ProjectConfig)=>void;onManageScenarios:(reference?:string)=>void}){
 useWorkbenchTranslation();
 const fieldId=useId();
 const {profile,execution}=config,{duration,reconnect,recovery}=execution;
 const [finiteDuration,setFiniteDuration]=useViewState('finiteDuration',()=>duration.mode==='finite'?duration.duration:profile.duration??'60s');
 const [finiteAttempts,setFiniteAttempts]=useViewState('finiteAttempts',()=>reconnect.mode==='finite'?reconnect.attempts:3);
 const [recoveryReference,setRecoveryReference]=useViewState('recoveryReference',()=>recovery.source==='scenario'?recovery.reference:'');
 const changeExecution=(patch:Partial<ProjectConfig['execution']>)=>onConfigChange({...config,execution:{...execution,...patch}});
 const scenes=projectScenarioChoices(config.resources);
 const selectedScene=recovery.source==='scenario'?resolveScenario(recovery.reference,scenes):undefined;
 const customGroups=profile.groups.some(group=>!(group.scenario??profile.scenario??'').startsWith('builtin:'));
 const recoveryIssue=recovery.source==='builtin'&&customGroups?t('projects:execution.customRecovery'):selectedScene?.issue?(recovery.source==='scenario'&&!recovery.reference?t('projects:execution.selectRecovery'):selectedScene.issue):undefined;
 return <section className="project-execution-settings" aria-label={t('projects:execution.settings')}>
  <div className="project-settings-intro"><span className="project-settings-description">{t('projects:execution.intro')}</span><Chip size="sm" variant="soft">{t('projects:execution.projectScope')}</Chip></div>
  <div className="execution-settings-grid">
   <Card variant="default" className="execution-card" aria-label={t('projects:execution.startDuration')} role="region">
    <Card.Header className="execution-card-heading"><div><Card.Title><Clock3 size={17}/>{t('projects:execution.startDuration')}</Card.Title><Card.Description>{t('projects:execution.startDescription')}</Card.Description></div><Chip size="sm" variant="soft" color={duration.mode==='continuous'?'success':'accent'}>{duration.mode==='continuous'?t('projects:execution.continuous'):t('projects:execution.finite')}</Chip></Card.Header>
    <Card.Content className="execution-fields">
     <ExecutionChoice label="durationLabel" value={duration.mode} options={[['finite',t('projects:execution.finite')],['continuous',t('projects:execution.continuous')]]} onChange={mode=>{if(duration.mode==='finite')setFiniteDuration(duration.duration);changeExecution({duration:mode==='continuous'?{mode:'continuous'}:{mode:'finite',duration:finiteDuration}});}}/>
     {duration.mode==='finite'?<div className="execution-field-group"><DurationField className="execution-field" label={t('projects:execution.durationValue')} help={executionHelpContent('durationValue')} value={duration.duration} onChange={value=>{setFiniteDuration(value);changeExecution({duration:{mode:'finite',duration:value}});}}/><p className="execution-field-help">{t('projects:execution.stopAtDeadline')}</p></div>:<p className="execution-inline-note"><Info size={14}/>{t('projects:execution.noDeadline')}</p>}
     <div className="execution-field-group"><DurationField className="execution-field" label={t('projects:execution.ramp')} help={executionHelpContent('ramp')} value={profile.rampUp??'0s'} onChange={value=>onConfigChange({...config,profile:{...profile,rampUp:value}})}/><p className="execution-field-help">{t('projects:execution.rampHint')}</p></div>
    </Card.Content>
    <Card.Footer className="execution-card-note"><Waypoints size={14}/><span>{t('projects:execution.periodicHint')}</span></Card.Footer>
   </Card>
   <Card variant="default" className="execution-card execution-card-reconnect" aria-label={t('projects:execution.disconnectFailure')} role="region">
    <Card.Header className="execution-card-heading"><div><Card.Title><RotateCcw size={17}/>{t('projects:execution.disconnectFailure')}</Card.Title><Card.Description>{t('projects:execution.disconnectDescription')}</Card.Description></div><Chip size="sm" variant="soft" color={execution.failure==='stopProject'?'danger':'warning'}>{execution.failure==='stopProject'?t('projects:execution.failFast'):t('projects:execution.independent')}</Chip></Card.Header>
    <Card.Content className="execution-fields">
     <ExecutionChoice label="reconnect" value={reconnect.mode} options={[['finite',t('projects:execution.limitedAttempts')],['continuous',t('projects:execution.retryContinuously')]]} onChange={mode=>{if(reconnect.mode==='finite')setFiniteAttempts(reconnect.attempts);changeExecution({reconnect:mode==='continuous'?{mode:'continuous'}:{mode:'finite',attempts:finiteAttempts}});}}/>
     {reconnect.mode==='finite'?<div className="execution-field-group"><div className="execution-field"><ExecutionFieldLabel label="attempts" htmlFor={`${fieldId}-attempts`}/><Input id={`${fieldId}-attempts`} variant="secondary" aria-label={t('projects:execution.attempts')} type="number" min={0} step={1} value={reconnect.attempts} onChange={event=>{const attempts=Number(event.target.value);setFiniteAttempts(attempts);changeExecution({reconnect:{mode:'finite',attempts}});}}/></div><p className="execution-field-help">{t('projects:execution.zeroRetries')}</p></div>:<p className="execution-inline-note"><Info size={14}/>{t('projects:execution.backoffHint')}</p>}
     <div className="execution-field-group"><ExecutionChoice label="failure" value={execution.failure} options={[['continue',t('projects:execution.continueOthers')],['stopProject',t('projects:execution.stopProject')]]} onChange={failure=>changeExecution({failure:failure as ProjectConfig['execution']['failure']})}/><p className="execution-field-help">{execution.failure==='continue'?t('projects:execution.continueHint'):t('projects:execution.stopHint')}{' '}{t('projects:execution.othersIndependent')}</p></div>
    </Card.Content>
   </Card>
   <Card variant="default" className="execution-card execution-card-recovery" aria-label={t('projects:execution.hostEntry')} role="region">
    <Card.Header className="execution-card-heading"><div><Card.Title><ShieldCheck size={17}/>{t('projects:execution.hostEntry')}</Card.Title><Card.Description>{t('projects:execution.entryDescription')}</Card.Description></div><Chip size="sm" variant="soft" color={recovery.source==='disabled'?'default':'accent'}>{recovery.source==='disabled'?t('projects:execution.notConfigured'):recovery.source==='builtin'?t('projects:execution.builtinEntry'):t('projects:execution.dedicated')}</Chip></Card.Header>
    <Card.Content className="execution-recovery-layout">
     <div className="execution-fields">
      <div className="execution-field-group"><ExecutionChoice label="recovery" value={recovery.source} options={[['disabled',t('projects:execution.disable')],['builtin',t('projects:execution.builtin')],['scenario',t('projects:execution.dedicated')]]} onChange={source=>{if(recovery.source==='scenario')setRecoveryReference(recovery.reference);changeExecution({recovery:source==='scenario'?{source:'scenario',reference:recoveryReference}:source==='builtin'?{source:'builtin'}:{source:'disabled'}});}}/><p className="execution-field-help">{recovery.source==='disabled'?t('projects:execution.disabledHint'):recovery.source==='builtin'?t('projects:execution.builtinHint'):t('projects:execution.dedicatedHint')}</p></div>
      {recovery.source==='scenario'&&<div className="execution-field-group"><div className="execution-field"><ExecutionFieldLabel label="scenario" htmlFor={`${fieldId}-scenario`}/><Select id={`${fieldId}-scenario`} variant="secondary" aria-label={t('projects:execution.scenarioReference')} value={recovery.reference} onValueChange={reference=>{setRecoveryReference(reference);changeExecution({recovery:{source:'scenario',reference}});}}><SelectOption value="" disabled>{t('projects:execution.chooseScenario')}</SelectOption>{recovery.reference&&!scenes.some(scene=>scene.reference===recovery.reference)&&<SelectOption value={recovery.reference} disabled>{t('projects:execution.missingResource',{reference:recovery.reference})}</SelectOption>}{scenes.map(scene=><SelectOption key={scene.reference} value={scene.reference} disabled={Boolean(scene.issue)}>{scene.title} · {scene.reference}</SelectOption>)}</Select></div>{selectedScene?.source==='project'&&<code className="execution-resource-path">{selectedScene.reference}</code>}<div className="execution-scene-actions"><Button variant="secondary" tone="accent" onPress={()=>onManageScenarios(selectedScene?.source==='project'?selectedScene.reference:undefined)}><Library size={14}/>{selectedScene?.source==='project'?t('projects:execution.viewScenario'):t('projects:execution.manageScenarios')}</Button>{!scenes.length&&<span>{t('projects:execution.addScenarioFirst')}</span>}</div></div>}
      {recoveryIssue&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{recoveryIssue}</Alert.Title></Alert.Content></Alert>}
     </div>
     <aside className="execution-recovery-help" aria-label={t('projects:execution.recoveryExplanation')}><h4><Info size={14}/>{t('projects:execution.whenEffective')}</h4><p>{t('projects:execution.enableRecovery')}</p><p>{t('projects:execution.snapshotHint')}</p>{recovery.source==='scenario'&&<p>{t('projects:execution.repeatableHint')}</p>}</aside>
    </Card.Content>
   </Card>
  </div>
 </section>;
}

function ExecutionChoice({label,value,options,onChange}:{label:ExecutionFieldName;value:string;options:readonly (readonly [string,string])[];onChange:(value:string)=>void}){
 useWorkbenchTranslation();
 return <RadioGroup variant="secondary" className="execution-choice-field" orientation="horizontal" value={value} onChange={onChange}>
  <ExecutionFieldLabel label={label}/><div className="execution-choice-options">{options.map(([key,title])=><Radio key={key} value={key}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{title}</Label></Radio.Content></Radio>)}</div>
 </RadioGroup>;
}
