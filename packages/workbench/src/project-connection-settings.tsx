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
 const id=useId();
 const group=groupIndex===undefined?undefined:config.profile.groups[groupIndex];
 const target=groupIndex===undefined?{type:'commonServer' as const}:{type:'groupServer' as const,index:groupIndex};
 const binding=bindingFor(config,target),defaults=projectServerDefaults(config),label=groupIndex===undefined?'公共':`分组 ${groupIndex+1}`;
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
  <Card role="region" variant="default" className="project-connection-card project-server-settings" aria-label={groupIndex===undefined?'公共服务器配置':`${label}服务器配置`}>
   <SharedResourcePicker {...{adapter,config,onLibrary,onError,target}} kind="server" triggerLabel="引用公共服务器" allowInheritance={false} onChange={onConfigChange} actions={group&&!inherited&&<Button size="sm" variant="secondary" isDisabled={busy} title="恢复使用项目默认服务器，按当前传输协议选择端口" onPress={()=>void selectMode('inherit')}><RotateCcw size={14}/>恢复继承</Button>} heading={<div className="project-connection-heading"><Card.Title><Server size={16}/>{group?'连接目标':'默认服务器'}<Chip size="sm" variant="soft" color={binding?'accent':'default'}>{binding?'公共资源':group&&inherited?'继承默认':'手动配置'}</Chip></Card.Title><Card.Description>{group?'按本组协议选择端口，也可使用独立目标。':'TCP / UDP 分组分别继承对应端口。'}</Card.Description></div>}>
    <Card.Content className={`project-server-fields${group?'':' project-default-server-fields'}`}>
     {group?<>
      <RadioGroup variant="secondary" className="group-connection-field" orientation="horizontal" aria-label={`${label} 传输`} isDisabled={busy} value={effective!.transport} onChange={value=>void switchTransport(value as 'tcp'|'udp')}><FieldHelpLabel label="传输协议" standalone><p>本组全部终端使用所选协议。继承项目默认服务器时，TCP / UDP 分别使用对应端口。</p></FieldHelpLabel><div className="group-connection-options">{(['tcp','udp'] as const).map(transport=><Radio key={transport} value={transport}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{transport.toUpperCase()}</Label></Radio.Content></Radio>)}</div></RadioGroup>
      <div className="group-connection-field project-server-mode"><FieldHelpLabel label="服务器来源"><p>继承时跟随项目默认服务器；独立配置可手动填写或引用公共服务器。</p><p>公共资源固定使用所选版本，更新资源库不会自动修改项目。恢复继承会移除本组独立目标。</p></FieldHelpLabel><Select variant="secondary" aria-label={`${label} 服务器来源`} disabled={busy} value={inherited?'inherit':'custom'} onValueChange={value=>void selectMode(value)}><SelectOption value="inherit">继承项目默认</SelectOption><SelectOption value="custom">独立配置</SelectOption></Select></div>
      <TextField id={`${id}-host`} aria-label={`${label} 主机`} fullWidth variant="secondary" className="group-connection-field project-server-host" isDisabled={Boolean(binding)||inherited||busy} value={inherited?effective!.host:group.server?.host??''} onChange={host=>onConfigChange(updateGroup({host:host||undefined}))}><FieldHelpLabel label="主机 / IP" standalone htmlFor={`${id}-host`}><p>由运行模拟器的执行端访问，可以填写 IP 或域名。Web 部署时，127.0.0.1 指运行 Web 服务的机器。</p><p>继承项目默认或引用公共资源时只读；切换为独立手动配置后可编辑。</p></FieldHelpLabel><Input placeholder={defaults.host}/></TextField>
      <NumberField id={`${id}-port`} aria-label={`${label} 端口`} fullWidth variant="secondary" className="group-connection-field" isDisabled={Boolean(binding)||inherited||busy} minValue={1} maxValue={65535} step={1} formatOptions={{useGrouping:false}} value={(inherited?effective!.port:group.server?.port)??NaN} onChange={port=>onConfigChange(updateGroup({port:Number.isNaN(port)?undefined:port}))}><FieldHelpLabel label="端口" standalone htmlFor={`${id}-port`}><p>当前传输协议对应的服务端端口，范围 1～65535。TCP 与 UDP 的端口可以不同。</p></FieldHelpLabel><NumberField.Group><NumberField.DecrementButton aria-label={`减少${label}端口`}/><NumberField.Input placeholder="未配置"/><NumberField.IncrementButton aria-label={`增加${label}端口`}/></NumberField.Group></NumberField>
     </>:<>
      <Label className="project-server-host">主机 / IP<Input variant="secondary" aria-label="公共主机" disabled={Boolean(binding)} placeholder="IP 或域名" value={defaults.host} onChange={event=>onConfigChange(editServerDefaults(config,{...defaults,host:event.target.value}))}/></Label>
      <Label>TCP 端口<Input variant="secondary" aria-label="公共 TCP 端口" disabled={Boolean(binding)} type="number" min={1} max={65535} placeholder="未配置" value={defaults.tcpPort??''} onChange={event=>onConfigChange(editServerDefaults(config,{...defaults,tcpPort:event.target.value===''?null:Number(event.target.value)}))}/></Label>
      <Label>UDP 端口<Input variant="secondary" aria-label="公共 UDP 端口" disabled={Boolean(binding)} type="number" min={1} max={65535} placeholder="未配置" value={defaults.udpPort??''} onChange={event=>onConfigChange(editServerDefaults(config,{...defaults,udpPort:event.target.value===''?null:Number(event.target.value)}))}/></Label>
     </>}
    </Card.Content>
    {effective&&<div className={`project-effective-target ${missing?'warning':''}`}><Link2 size={13}/>{missing?`缺少 ${effective.transport.toUpperCase()} 端口，请补充默认端口或使用独立配置。`:<><span>实际目标</span><code>{effective.transport}://{effective.host.includes(':')?`[${effective.host}]`:effective.host}:{effective.port}</code></>}</div>}
   </SharedResourcePicker>
  </Card>
  <Card role="region" variant="default" className="project-connection-card project-scenario-settings" aria-label={groupIndex===undefined?'公共场景配置':`${label}场景配置`}>
   <ProjectScenarioPicker {...{adapter,config,groupIndex,onLibrary,onError,onConfigChange}} label={group?'执行场景':'公共场景'} ariaLabel={group?`${label} 场景`:'公共场景'} versions={group?[group.version]:commonScenarioVersions(config.profile.groups)} onManageResources={onManageScenarios}/>
  </Card>
 </div>;
}
