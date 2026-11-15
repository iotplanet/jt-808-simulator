import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {useEffect,useId,useRef,useState} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {TextField} from '@heroui/react/textfield';
import {NumberField} from '@heroui/react/number-field';
import {Server,Link2,RotateCcw} from 'lucide-react';
import type {ProjectConfig,SharedResourceKind} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Input,Label,Select,SelectOption} from './ui';
import {SharedResourcePicker} from './shared-resource-picker';
import {ProjectScenarioPicker} from './project-scenario-picker';
import {bindingFor,detachResource} from './shared-resource-state';
import {editServerDefaults,groupServer,inheritGroupServer,inheritsServer,projectServerDefaults} from './project-connections';
import {commonScenarioVersions} from './scenario-catalog';
import {FieldHelpLabel} from './field-help';

/** Project defaults and group overrides share the same transport resolution rules. */
export function ProjectConnectionSettings({adapter,config,groupIndex,onConfigChange,onManageScenarios,onLibrary,onError}:{
 adapter:ProjectAdapter;config:ProjectConfig;groupIndex?:number;onConfigChange:(config:ProjectConfig)=>void;
 onManageScenarios:(reference?:string)=>void;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;
}){
 useWorkbenchTranslation();
 const id=useId();
 const group=groupIndex===undefined?undefined:config.profile.groups[groupIndex];
 const target=groupIndex===undefined?{type:'commonServer' as const}:{type:'groupServer' as const,index:groupIndex};
 const binding=bindingFor(config,target),defaults=projectServerDefaults(config),label=groupIndex===undefined?t('terminals:common'):t('terminals:group',{index:groupIndex+1});
 const effective=groupIndex===undefined?undefined:groupServer(config,groupIndex);
 const inherited=groupIndex!==undefined&&inheritsServer(config,groupIndex);
 const [busy,setBusy]=useState(false);const current=useRef(config);current.current=config;
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const updateGroup=(patch:Partial<NonNullable<typeof group>['server']>)=>({...config,profile:{...config.profile,groups:config.profile.groups.map((item,index)=>index===groupIndex?{...item,server:{...item.server,...patch}}:item)}});
 const switchTransport=async(transport:'tcp'|'udp')=>{
  if(groupIndex===undefined||busy)return;
  const common=bindingFor(config,{type:'commonServer'});
  if(inherited&&(!common||config.serverDefaults)){onConfigChange(inheritGroupServer(config,groupIndex,transport));return;}
  const next=updateGroup({transport});
  const source=inherited?common:binding;
  if(!source){onConfigChange(next);return;}
  setBusy(true);
  try{
   const result=await adapter.call('sharedResourceApply',{resourceId:source.resourceId,revision:source.revision,target:inherited?{type:'commonServer'}:target,inherited:false,config:next});
   if(mounted.current&&current.current===config)onConfigChange(result);
  }catch(error){if(mounted.current)onError(error);}finally{if(mounted.current)setBusy(false);}
 };
 const selectMode=async(mode:string)=>{
  if(groupIndex===undefined||busy)return;
  if(mode==='inherit'){
   const next=inheritGroupServer(config,groupIndex),common=bindingFor(config,{type:'commonServer'});
   if(config.serverDefaults||!common){onConfigChange(next);return;}
   // Legacy snapshots may not contain the unused transport's pinned port.
   setBusy(true);
   try{
    const result=await adapter.call('sharedResourceApply',{resourceId:common.resourceId,revision:common.revision,target:{type:'commonServer'},inherited:false,config:next});
    if(mounted.current&&current.current===config)onConfigChange(result);
   }catch(error){if(mounted.current)onError(error);}finally{if(mounted.current)setBusy(false);}
   return;
  }
  const detached=detachResource(config,target);
  onConfigChange({...detached,profile:{...detached.profile,groups:detached.profile.groups.map((item,index)=>index===groupIndex?{...item,server:{transport:effective!.transport,host:effective!.host,...(effective!.port!==null?{port:effective!.port}:{})}}:item)}});
 };
 const missing=effective?.port===null;
 return <div className={`project-connection-settings${group?' project-group-connections':''}`}>
  <Card role="region" variant="default" className="project-connection-card project-server-settings" aria-label={groupIndex===undefined?t('terminals:commonServerConfig'):t('terminals:serverConfig',{label:label})}>
   <SharedResourcePicker {...{adapter,config,onLibrary,onError,target}} kind="server" triggerLabel={t('terminals:referenceServer')} allowInheritance={false} onChange={onConfigChange} actions={group&&!inherited&&<Button size="sm" variant="secondary" isDisabled={busy} title={t('terminals:restoreServerHint')} onPress={()=>void selectMode('inherit')}><RotateCcw size={14}/>{t('terminals:restoreInheritance')}</Button>} heading={<div className="project-connection-heading"><Card.Title><Server size={16}/>{group?t('terminals:target'):t('shell:defaultServer')}<Chip size="sm" variant="soft" color={binding?'accent':'default'}>{binding?t('shell:library'):group&&inherited?t('terminals:inheritDefault'):t('terminals:manual')}</Chip></Card.Title><Card.Description>{group?t('terminals:groupServerHelp'):t('terminals:defaultServerHelp')}</Card.Description></div>}>
    <Card.Content className={`project-server-fields${group?'':' project-default-server-fields'}`}>
     {group?<>
      <RadioGroup variant="secondary" className="group-connection-field" orientation="horizontal" aria-label={t('terminals:transportLabel',{label:label})} isDisabled={busy} value={effective!.transport} onChange={value=>void switchTransport(value as 'tcp'|'udp')}><FieldHelpLabel label={t('terminals:transport')} standalone><p>{t('terminals:transportHelp')}</p></FieldHelpLabel><div className="group-connection-options">{(['tcp','udp'] as const).map(transport=><Radio key={transport} value={transport}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{transport.toUpperCase()}</Label></Radio.Content></Radio>)}</div></RadioGroup>
      <div className="group-connection-field project-server-mode"><FieldHelpLabel label={t('terminals:serverSource')}><p>{t('terminals:serverSourceHelp')}</p><p>{t('terminals:pinnedServerHelp')}</p></FieldHelpLabel><Select variant="secondary" aria-label={t('terminals:serverSourceLabel',{label:label})} disabled={busy} value={inherited?'inherit':'custom'} onValueChange={value=>void selectMode(value)}><SelectOption value="inherit">{t('terminals:inheritProject')}</SelectOption><SelectOption value="custom">{t('terminals:override')}</SelectOption></Select></div>
      <TextField id={`${id}-host`} aria-label={t('terminals:hostLabel',{label:label})} fullWidth variant="secondary" className="group-connection-field project-server-host" isDisabled={Boolean(binding)||inherited||busy} value={inherited?effective!.host:group.server?.host??''} onChange={host=>onConfigChange(updateGroup({host:host||undefined}))}><FieldHelpLabel label={t('terminals:host')} standalone htmlFor={`${id}-host`}><p>{t('terminals:hostHelp')}</p><p>{t('terminals:readOnlyHostHelp')}</p></FieldHelpLabel><Input placeholder={defaults.host}/></TextField>
      <NumberField id={`${id}-port`} aria-label={t('terminals:portLabel',{label:label})} fullWidth variant="secondary" className="group-connection-field" isDisabled={Boolean(binding)||inherited||busy} minValue={1} maxValue={65535} step={1} formatOptions={{useGrouping:false}} value={(inherited?effective!.port:group.server?.port)??NaN} onChange={port=>onConfigChange(updateGroup({port:Number.isNaN(port)?undefined:port}))}><FieldHelpLabel label={t('terminals:port')} standalone htmlFor={`${id}-port`}><p>{t('terminals:portHelp')}</p></FieldHelpLabel><NumberField.Group><NumberField.DecrementButton aria-label={t('terminals:decreasePort',{label:label})}/><NumberField.Input placeholder={t('shell:notConfigured')}/><NumberField.IncrementButton aria-label={t('terminals:increasePort',{label:label})}/></NumberField.Group></NumberField>
     </>:<>
      <Label className="project-server-host">{t('terminals:host')}<Input variant="secondary" aria-label={t('terminals:commonHost')} disabled={Boolean(binding)} placeholder={t('terminals:hostPlaceholder')} value={defaults.host} onChange={event=>onConfigChange(editServerDefaults(config,{...defaults,host:event.target.value}))}/></Label>
      <Label>{t('terminals:tcpPort')}<Input variant="secondary" aria-label={t('terminals:commonTcpPort')} disabled={Boolean(binding)} type="number" min={1} max={65535} placeholder={t('shell:notConfigured')} value={defaults.tcpPort??''} onChange={event=>onConfigChange(editServerDefaults(config,{...defaults,tcpPort:event.target.value===''?null:Number(event.target.value)}))}/></Label>
      <Label>{t('terminals:udpPort')}<Input variant="secondary" aria-label={t('terminals:commonUdpPort')} disabled={Boolean(binding)} type="number" min={1} max={65535} placeholder={t('shell:notConfigured')} value={defaults.udpPort??''} onChange={event=>onConfigChange(editServerDefaults(config,{...defaults,udpPort:event.target.value===''?null:Number(event.target.value)}))}/></Label>
     </>}
    </Card.Content>
    {effective&&<div className={`project-effective-target ${missing?'warning':''}`}><Link2 size={13}/>{missing?t('terminals:missingPortHelp',{transport:effective.transport.toUpperCase()}):<><span>{t('terminals:effectiveTarget')}</span><code>{effective.transport}://{effective.host.includes(':')?`[${effective.host}]`:effective.host}:{effective.port}</code></>}</div>}
   </SharedResourcePicker>
  </Card>
  <Card role="region" variant="default" className="project-connection-card project-scenario-settings" aria-label={groupIndex===undefined?t('terminals:commonScenarioConfig'):t('terminals:scenarioConfig',{label:label})}>
   <ProjectScenarioPicker {...{adapter,config,groupIndex,onLibrary,onError,onConfigChange}} label={group?t('terminals:executionScenario'):t('projects:commonScenario')} ariaLabel={group?t('terminals:scenarioLabel',{label:label}):t('projects:commonScenario')} versions={group?[group.version]:commonScenarioVersions(config.profile.groups)} onManageResources={onManageScenarios}/>
  </Card>
 </div>;
}
