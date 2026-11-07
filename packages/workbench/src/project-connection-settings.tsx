import {Card} from '@heroui/react/card';
import {Server,Waypoints} from 'lucide-react';
import type {ProjectConfig,SharedResourceKind} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Input,Label,Select,SelectOption} from './ui';
import {SharedResourcePicker} from './shared-resource-picker';
import {ProjectScenarioPicker} from './project-scenario-picker';
import {bindingFor} from './shared-resource-state';
import {commonScenarioVersions} from './scenario-catalog';
type ServerOverrides=NonNullable<ProjectConfig['profile']['groups'][number]['server']>;

/** A connection and its resource actions remain in the same visual group. */
export function ProjectConnectionSettings({adapter,config,groupIndex,onConfigChange,onManageScenarios,onLibrary,onError}:{
 adapter:ProjectAdapter;config:ProjectConfig;groupIndex?:number;onConfigChange:(config:ProjectConfig)=>void;
 onManageScenarios:(reference?:string)=>void;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;
}){
 const group=groupIndex===undefined?undefined:config.profile.groups[groupIndex];
 const target=groupIndex===undefined?{type:'commonServer' as const}:{type:'groupServer' as const,index:groupIndex};
 const binding=bindingFor(config,target),server=config.profile.server,label=groupIndex===undefined?'公共':`分组 ${groupIndex+1}`;
 const edit=(key:keyof ServerOverrides,value:string)=>{
  if(groupIndex===undefined){onConfigChange({...config,profile:{...config.profile,server:{...server,[key]:key==='port'?Number(value):value}}});return;}
  const overrides={...group?.server};
  if(value){if(key==='port')overrides.port=Number(value);else if(key==='host')overrides.host=value;else overrides.transport=value as 'tcp'|'udp';}
  else delete overrides[key];
  onConfigChange({...config,profile:{...config.profile,groups:config.profile.groups.map((group,index)=>index===groupIndex?{...group,server:overrides}:group)}});
 };
 return <div className="project-connection-settings">
  <Card role="region" variant="secondary" className="project-connection-card project-server-settings" aria-label={groupIndex===undefined?'公共服务器配置':`${label}服务器配置`}>
   <SharedResourcePicker {...{adapter,config,onLibrary,onError,target}} kind="server" triggerLabel="引用公共服务器" onChange={onConfigChange} heading={<div className="project-connection-heading"><Card.Title><Server size={16}/>{group?'分组服务器':'服务器连接'}</Card.Title><Card.Description>{group?'留空的连接字段继承公共配置，可为本组单独引用服务器。':'默认连接目标；终端分组可以覆盖传输、地址和端口。'}</Card.Description></div>}>
    <Card.Content className="project-server-fields">
     <Label>{group?'传输覆盖':'传输协议'}<Select aria-label={group?`${label} 传输`:'公共传输'} disabled={Boolean(binding)} value={group?group.server?.transport??'':server.transport} onValueChange={value=>edit('transport',value)}>{group&&<SelectOption value="">继承 {server.transport.toUpperCase()}</SelectOption>}<SelectOption value="tcp">TCP</SelectOption><SelectOption value="udp">UDP</SelectOption></Select></Label>
     <Label>{group?'主机覆盖':'主机 / IP'}<Input aria-label={group?`${label} 主机`:'公共主机'} disabled={Boolean(binding)} placeholder={group?server.host:'IP 或域名'} value={group?group.server?.host??'':server.host} onChange={event=>edit('host',event.target.value)}/></Label>
     <Label>{group?'端口覆盖':'端口'}<Input aria-label={group?`${label} 端口`:'公共端口'} disabled={Boolean(binding)} type="number" min={1} max={65535} placeholder={group?String(server.port):undefined} value={group?group.server?.port??'':server.port} onChange={event=>edit('port',event.target.value)}/></Label>
    </Card.Content>
   </SharedResourcePicker>
  </Card>
  <Card role="region" variant="secondary" className="project-connection-card project-scenario-settings" aria-label={groupIndex===undefined?'公共场景配置':`${label}场景配置`}>
   <Card.Header className="project-connection-heading"><Card.Title><Waypoints size={16}/>交互场景</Card.Title><Card.Description>{group?'选择本组场景，或跟随公共场景。':'配置连接后的自动交互；未覆盖场景的分组使用此项。'}</Card.Description></Card.Header>
   <Card.Content><ProjectScenarioPicker {...{adapter,config,groupIndex,onLibrary,onError,onConfigChange}} label={group?'场景覆盖':'公共场景'} ariaLabel={group?`${label} 场景`:'公共场景'} versions={group?[group.version]:commonScenarioVersions(config.profile.groups)} onManageResources={onManageScenarios}/></Card.Content>
  </Card>
 </div>;
}
