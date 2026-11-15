import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {lazy,Suspense} from 'react';
import type {ReactNode} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Alert} from '@heroui/react/alert';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {FieldError} from '@heroui/react/field-error';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {ArrowRight,Boxes,Braces,Info,Network,RotateCcw,Shuffle} from 'lucide-react';
import {Button,Label} from './ui';
import {CodeEditor} from './code-editor';
import {DurationField} from './duration-field';
import {FieldHelpLabel} from './field-help';
import {UnitSuffix} from './unit-suffix';
import {ProjectToolTabs} from './project-tool-tabs';
import {useViewState} from './view-state';
import {parseQuantity,readQuantity,retentionByteUnits,type RetentionField,type QuantityDraft} from './retention-input';
import {patchScenario} from './scenario-visual-model';
import {advancedFieldKey,advancedJsonKeys,advancedSource,editAdvancedField,editAdvancedJson,generationDefaults,hasAdvancedFormError,inspectAdvanced,limitDefaults,type AdvancedSection} from './advanced-settings-model';
import type {ProjectDraft} from './project-state';
import './project-advanced-settings.css';

const DateTimePicker=lazy(()=>import('./date-time-picker').then(module=>({default:module.DateTimePicker})));

type LimitKey=Exclude<keyof typeof limitDefaults,'reconnectAttempts'>;
type FieldDefinition={label:string;kind:'duration'|'number'|'bytes';hint:string;note:string;minimum?:number;maximum?:number;unit?:string};
const fields:Record<LimitKey,FieldDefinition>={
 connectTimeout:{get label(){return t('projects:advanced.connectTimeout');},kind:'duration',get hint(){return t('projects:advanced.connectTimeoutHint');},get note(){return t('projects:advanced.connectTimeoutNote');}},
 responseTimeout:{get label(){return t('projects:advanced.responseTimeout');},kind:'duration',get hint(){return t('projects:advanced.responseTimeoutHint');},get note(){return t('projects:advanced.responseTimeoutNote');}},
 maxInflightRequests:{get label(){return t('projects:advanced.inflight');},kind:'number',get unit(){return t('projects:advanced.itemUnit');},get hint(){return t('projects:advanced.inflightHint');},get note(){return t('projects:advanced.inflightNote');}},
 businessRetries:{get label(){return t('projects:advanced.retries');},kind:'number',get unit(){return t('projects:advanced.attemptUnit');},minimum:0,get hint(){return t('projects:advanced.retriesHint');},get note(){return t('projects:advanced.retriesNote');}},
 initialBackoff:{get label(){return t('projects:advanced.initialBackoff');},kind:'duration',get hint(){return t('projects:advanced.initialBackoffHint');},get note(){return t('projects:advanced.initialBackoffNote');}},
 maxBackoff:{get label(){return t('projects:advanced.maxBackoff');},kind:'duration',get hint(){return t('projects:advanced.maxBackoffHint');},get note(){return t('projects:advanced.maxBackoffNote');}},
 shutdownGrace:{get label(){return t('projects:advanced.shutdown');},kind:'duration',get hint(){return t('projects:advanced.shutdownHint');},get note(){return t('projects:advanced.shutdownNote');}},
 maxBodyBytesPerFrame:{get label(){return t('projects:advanced.bodyLimit');},kind:'bytes',maximum:1023,get hint(){return t('projects:advanced.bodyLimitHint');},get note(){return t('projects:advanced.bodyLimitNote');}},
 maxWireFrameBytes:{get label(){return t('projects:advanced.wireLimit');},kind:'bytes',minimum:3,get hint(){return t('projects:advanced.wireLimitHint');},get note(){return t('projects:advanced.wireLimitNote');}},
 maxReassembledBytes:{get label(){return t('projects:advanced.reassembled');},kind:'bytes',get hint(){return t('projects:advanced.reassembledHint');},get note(){return t('projects:advanced.reassembledNote');}},
 maxReassemblyGroups:{get label(){return t('projects:advanced.reassemblyGroups');},kind:'number',get unit(){return t('projects:advanced.groupUnit');},get hint(){return t('projects:advanced.reassemblyGroupsHint');},get note(){return t('projects:advanced.reassemblyGroupsNote');}},
 reassemblyTimeout:{get label(){return t('projects:advanced.reassemblyTimeout');},kind:'duration',get hint(){return t('projects:advanced.reassemblyTimeoutHint');},get note(){return t('projects:advanced.reassemblyTimeoutNote');}},
 eventRetention:{get label(){return t('projects:advanced.events');},kind:'number',get unit(){return t('projects:advanced.recordUnit');},get hint(){return t('projects:advanced.eventsHint');},get note(){return t('projects:advanced.eventsNote');}},
 failureRetention:{get label(){return t('projects:advanced.failures');},kind:'number',get unit(){return t('projects:advanced.recordUnit');},get hint(){return t('projects:advanced.failuresHint');},get note(){return t('projects:advanced.failuresNote');}},
};
const help=(meaning:string,note:string)=><><p>{meaning}</p><p>{note}</p></>;

export function ProjectAdvancedSettings({draft,onChange,onExecution}:{draft:ProjectDraft;onChange:(draft:ProjectDraft)=>void;onExecution:()=>void}){
 useWorkbenchTranslation();
 const editingModes=[['form',t('projects:advanced.form')],['json',t('projects:advanced.json')]] as const;
 const [mode,setMode]=useViewState<'form'|'json'>('advanced-editor-mode','form');
 const limitsText=advancedSource(draft,'limits'),generationText=advancedSource(draft,'generation');
 const limits=inspectAdvanced('limits',limitsText),generation=inspectAdvanced('generation',generationText);
 const effectiveLimits={...limitDefaults,...(limits.value??draft.config.profile.limits)},effectiveGeneration={...generationDefaults,...(generation.value??draft.config.profile.generation)};
 const [lastSeed,setLastSeed]=useViewState('advanced-last-seed',()=>String(effectiveGeneration.seed??'0'));
 const [lastTime,setLastTime]=useViewState('advanced-last-time',()=>String(effectiveGeneration.fixedTime??''));
 const fieldError=(section:AdvancedSection,key:string)=>{
  if(!draft.editorErrors?.[advancedFieldKey(section,key)])return;
  const input=draft.editorText?.[advancedFieldKey(section,key)]??'';
  // Check the edited token in the complete source, including cross-field rules.
  return inspectAdvanced(section,patchScenario(advancedSource(draft,section),[key],JSON.stringify(input))).error;
 };
 const customSeed=effectiveGeneration.seed!==null||Boolean(fieldError('generation','seed')),fixedTime=effectiveGeneration.fixedTime!==null||Boolean(fieldError('generation','fixedTime'));
 const fieldText=(section:AdvancedSection,key:string,fallback:string)=>draft.editorText?.[advancedFieldKey(section,key)]??fallback;
 const edit=(section:AdvancedSection,key:string,input:string,raw:string|undefined,error?:string)=>onChange(editAdvancedField(draft,section,key,input,raw,error));
 const field=(key:LimitKey)=>{
  const definition=fields[key],storedError=fieldError('limits',key),value=effectiveLimits[key],tooltip=help(definition.hint,definition.note);
  if(definition.kind==='duration')return <div className="advanced-field-group" key={key}><DurationField className="advanced-field" label={definition.label} help={tooltip} value={fieldText('limits',key,String(value))} error={storedError} isDisabled={Boolean(limits.error)} onChange={text=>edit('limits',key,text,JSON.stringify(text))}/></div>;
  const quantity:RetentionField={label:definition.label,units:definition.kind==='bytes'?retentionByteUnits:[{value:"count",label:definition.unit!,factor:1}],minimum:definition.minimum??1,maximum:definition.maximum??4294967295,baseLabel:definition.kind==='bytes'?t('projects:advanced.byteUnit'):definition.unit!};
  const input=readQuantity(Number(value),draft.editorText?.[advancedFieldKey('limits',key)],quantity),error=storedError?parseQuantity(input,quantity).error:undefined;
  const update=(next:QuantityDraft)=>{const parsed=parseQuantity(next,quantity);edit('limits',key,JSON.stringify(next),parsed.value===undefined?undefined:String(parsed.value),parsed.error);};
  return <TextField key={key} className="advanced-field" variant="secondary" value={input.amount} onChange={amount=>update({...input,amount})} isDisabled={Boolean(limits.error)} isInvalid={Boolean(error)}>
   <FieldHelpLabel label={definition.label}>{tooltip}</FieldHelpLabel><InputGroup fullWidth><InputGroup.Input inputMode={definition.kind==='bytes'?'decimal':'numeric'} maxLength={128}/><InputGroup.Suffix>{quantity.units.length>1?<UnitSuffix label={definition.label} unit={input.unit} units={quantity.units} onChange={unit=>update({...input,unit})} isDisabled={Boolean(limits.error)}/>:quantity.units.find(unit=>unit.value===input.unit)?.label}</InputGroup.Suffix></InputGroup>{error&&<FieldError>{error}</FieldError>}
  </TextField>;
 };
 const textField=(key:'seed'|'timezone',label:string,meaning:string,note:string)=>{
  const value=fieldText('generation',key,String(effectiveGeneration[key]??'')),error=fieldError('generation',key);
  return <TextField className="advanced-field" variant="secondary" value={value} onChange={text=>{if(key==='seed')setLastSeed(text);edit('generation',key,text,JSON.stringify(text));}} isDisabled={Boolean(generation.error)} isInvalid={Boolean(error)}><FieldHelpLabel label={label}>{help(meaning,note)}</FieldHelpLabel><InputGroup fullWidth><InputGroup.Input inputMode={key==='seed'?'numeric':'text'} maxLength={128} placeholder={key==='timezone'?'+08:00':'0～18446744073709551615'}/></InputGroup>{error&&<FieldError>{error}</FieldError>}</TextField>;
 };
 const issue=(section:AdvancedSection)=>{
  const error=section==='limits'?limits.error:generation.error;
  return error?<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{t('projects:advanced.needsCorrection',{section:t(`projects:advanced.${section==='limits'?'limits':'generation'}`)})}</Alert.Title><Alert.Description>{t('projects:advanced.previousConfig',{error:error})}</Alert.Description></Alert.Content><Button variant="secondary" onPress={()=>setMode('json')}>{t('projects:advanced.editJson')}</Button></Alert>:null;
 };
 const jsonCard=(section:AdvancedSection)=>{
  const pending=hasAdvancedFormError(draft,section),error=section==='limits'?limits.error:generation.error;
  return <Card key={section} className="advanced-json-card"><Card.Header><Card.Title><Braces size={16}/>{section==='limits'?t('projects:advanced.limits'):t('projects:advanced.generation')}</Card.Title><Card.Description>{t('projects:advanced.validJson')}</Card.Description></Card.Header><Card.Content>
   {pending&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{t('projects:advanced.pending')}</Alert.Title><Alert.Description>{t('projects:advanced.pendingNote')}</Alert.Description></Alert.Content><Button onPress={()=>setMode('form')}>{t('projects:advanced.backForm')}</Button></Alert>}
   <CodeEditor stateId={`advanced-json:${section}`} label={t(`projects:advanced.${section==='limits'?'limitsJson':'generationJson'}`)} value={section==='limits'?limitsText:generationText} onChange={text=>onChange(editAdvancedJson(draft,section,text))} readOnly={pending} rows={section==='limits'?20:8}/>
   {error&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{t('projects:advanced.notApplied')}</Alert.Title><Alert.Description>{error}</Alert.Description></Alert.Content></Alert>}
   {section==='limits'&&<p className="advanced-note">{t('projects:advanced.legacyAttempts')}</p>}
  </Card.Content></Card>;
 };
 return <section className="project-advanced-settings" aria-label={t('projects:advanced.settings')}>
  <ProjectToolTabs stateId="advanced-mode" label={t('projects:advanced.editorMode')} tabs={editingModes} active={mode} onSelect={setMode} invalid={Object.keys(draft.editorErrors??{}).some(key=>key.startsWith('advanced.')||Object.values(advancedJsonKeys).some(name=>key===name))?[mode]:[]} headingStart={<span className="project-settings-description">{t('projects:advanced.intro')}</span>} context={<Chip size="sm" variant="soft">{t('projects:execution.projectScope')}</Chip>}>
   {mode==='json'?<div className="advanced-json-grid">{jsonCard('limits')}{jsonCard('generation')}</div>:<>
    {issue('limits')}{issue('generation')}
    <div className="advanced-settings-grid">
     <SettingsCard title={t('projects:advanced.communication')} description={t('projects:advanced.communicationDescription')} icon={<Network size={17}/>} tone="accent" badge={t('projects:advanced.terminalCommunication')}><div className="advanced-fields">{(['connectTimeout','responseTimeout','maxInflightRequests','businessRetries'] as const).map(field)}</div><p className="advanced-card-note"><Info size={14}/>{t('projects:advanced.retryWarning')}</p></SettingsCard>
     <SettingsCard title={t('projects:advanced.reconnectShutdown')} description={t('projects:advanced.reconnectDescription')} icon={<RotateCcw size={17}/>} tone="warning" badge={t('projects:advanced.connectionRecovery')}><div className="advanced-fields">{(['initialBackoff','maxBackoff','shutdownGrace'] as const).map(field)}</div><div className="advanced-card-note"><Info size={14}/><span>{t('projects:advanced.currentPolicy',{policy:draft.config.execution.reconnect.mode==='continuous'?t('projects:advanced.continuousReconnect'):t('projects:advanced.maxAttempts',{attempts:draft.config.execution.reconnect.attempts})})}<Button variant="ghost" tone="accent" onPress={onExecution}>{t('projects:advanced.openSettings')}<ArrowRight size={13}/></Button></span></div></SettingsCard>
     <SettingsCard title={t('projects:advanced.buffers')} description={t('projects:advanced.buffersDescription')} icon={<Boxes size={17}/>} tone="accent" badge={t('projects:advanced.capacityLimits')}><div className="advanced-fields">{(['maxBodyBytesPerFrame','maxWireFrameBytes','maxReassembledBytes','maxReassemblyGroups','reassemblyTimeout','eventRetention','failureRetention'] as const).map(field)}</div><p className="advanced-card-note"><Info size={14}/>{t('projects:advanced.buffersNote')}</p></SettingsCard>
     <SettingsCard title={t('projects:advanced.generate')} description={t('projects:advanced.generateDescription')} icon={<Shuffle size={17}/>} tone="success" badge={t('projects:advanced.reproduce')}>
      <div className="advanced-fields">
       <GenerationChoice label={t('projects:advanced.timeOrigin')} value={fixedTime?'fixed':'current'} options={[['current',t('projects:advanced.currentTime')],['fixed',t('projects:advanced.fixedOrigin')]]} isDisabled={Boolean(generation.error)} help={help(t('projects:advanced.timeOriginHelp'),t('projects:advanced.timeOriginNote'))} onChange={mode=>{if(mode==='current'){if(effectiveGeneration.fixedTime)setLastTime(String(effectiveGeneration.fixedTime));edit('generation','fixedTime','','null');}else{const time=lastTime||new Date().toISOString();edit('generation','fixedTime',time,JSON.stringify(time));}}}/>
       {fixedTime&&<div className="advanced-fixed-time"><Suspense fallback={<p className="advanced-note">{t('projects:advanced.loadingPicker')}</p>}><DateTimePicker variant="secondary" label={t('projects:advanced.fixedOrigin')} accessibleLabel={t('projects:advanced.fixedTimeLabel')} help={help(t('projects:advanced.fixedTimeHelp'),t('projects:advanced.fixedTimeNote'))} value={fieldText('generation','fixedTime',String(effectiveGeneration.fixedTime))} isDisabled={Boolean(generation.error)} onChange={time=>{if(time)setLastTime(time);edit('generation','fixedTime',time,JSON.stringify(time));}}/></Suspense>{fieldError('generation','fixedTime')&&<p className="advanced-input-error" role="alert">{fieldError('generation','fixedTime')}</p>}</div>}
       {textField('timezone',t('projects:advanced.timezone'),t('projects:advanced.timezoneHelp'),t('projects:advanced.timezoneNote'))}
       <GenerationChoice label={t('projects:advanced.seed')} value={customSeed?'custom':'default'} options={[['default',t('projects:advanced.defaultSeed')],['custom',t('projects:advanced.customSeed')]]} isDisabled={Boolean(generation.error)} help={help(t('projects:advanced.seedHelp'),t('projects:advanced.seedNote'))} onChange={mode=>{if(mode==='default'){if(effectiveGeneration.seed!==null)setLastSeed(String(effectiveGeneration.seed));edit('generation','seed','','null');}else edit('generation','seed',lastSeed,JSON.stringify(lastSeed));}}/>
       {customSeed&&textField('seed',t('projects:advanced.seedValue'),t('projects:advanced.seedRange'),t('projects:advanced.seedPrecision'))}
      </div><p className="advanced-card-note"><Info size={14}/>{t('projects:advanced.defaults')}</p>
     </SettingsCard>
    </div>
   </>}
  </ProjectToolTabs>
  <InlineAlert status="accent" className="advanced-policy-note" title={t('projects:advanced.nextRun')}>{t('projects:advanced.nextRunNote')}</InlineAlert>
 </section>;
}
function SettingsCard({title,description,icon,tone,badge,children}:{title:string;description:string;icon:ReactNode;tone:'accent'|'warning'|'success';badge:string;children:ReactNode}){
 useWorkbenchTranslation();
 return <Card variant="default" className="advanced-card" role="region" aria-label={title} data-tone={tone}><Card.Header className="advanced-card-heading"><div><Card.Title>{icon}{title}</Card.Title><Card.Description>{description}</Card.Description></div><Chip size="sm" variant="soft" color={tone}>{badge}</Chip></Card.Header><Card.Content>{children}</Card.Content></Card>;
}
function GenerationChoice({label,value,options,onChange,help,isDisabled}:{label:string;value:string;options:[string,string][];onChange:(value:string)=>void;help:ReactNode;isDisabled:boolean}){
 useWorkbenchTranslation();
 return <RadioGroup className="advanced-choice" variant="secondary" orientation="horizontal" value={value} onChange={onChange} isDisabled={isDisabled}><FieldHelpLabel label={label}>{help}</FieldHelpLabel><div className="advanced-choice-options">{options.map(([value,title])=><Radio key={value} value={value}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{title}</Label></Radio.Content></Radio>)}</div></RadioGroup>;
}
