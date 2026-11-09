import type {ProjectConfig,ProjectServerDefaults} from './contracts.ts';

export function projectServerDefaults(config:ProjectConfig):ProjectServerDefaults {
 const server=config.profile.server;
 if(config.serverDefaults)return config.serverDefaults;
 const defaults:ProjectServerDefaults={host:server.host,tcpPort:server.transport==='tcp'?server.port:null,udpPort:server.transport==='udp'?server.port:null};
 const common=config.resourceBindings?.find(b=>b.target.type==='commonServer');
 // Older pinned snapshots materialized the second port only in inheriting groups.
 for(const binding of config.resourceBindings??[]){
  if(binding.target.type!=='groupServer'||!binding.inherited||binding.resourceId!==common?.resourceId||binding.revision!==common.revision)continue;
  const target=config.profile.groups[binding.target.index]?.server;
  if(target?.port&&target.host===server.host)defaults[(target.transport??server.transport)==='tcp'?'tcpPort':'udpPort']=target.port;
 }
 return defaults;
}
export function groupServer(config:ProjectConfig,index:number){
 const group=config.profile.groups[index],base=config.profile.server,overrides=group?.server;
 const transport=overrides?.transport??base.transport;
 const defaults=config.serverDefaults;
 return {transport,host:overrides?.host??defaults?.host??base.host,port:overrides?.port??(defaults?(transport==='tcp'?defaults.tcpPort:defaults.udpPort):base.port)};
}
export function inheritsServer(config:ProjectConfig,index:number):boolean {
 const binding=config.resourceBindings?.find(b=>b.target.type==='groupServer'&&b.target.index===index);
 const server=config.profile.groups[index]?.server;
 return binding?Boolean(binding.inherited):server?.host===undefined&&server?.port===undefined;
}
export function editServerDefaults(config:ProjectConfig,serverDefaults:ProjectServerDefaults):ProjectConfig {
 const base=config.profile.server,port=base.transport==='tcp'?serverDefaults.tcpPort:serverDefaults.udpPort;
 const groups=config.serverDefaults?config.profile.groups:config.profile.groups.map(group=>{
  const transport=group.server?.transport??base.transport;
  return transport!==base.transport&&group.server?.port===undefined?{...group,server:{...group.server,port:base.port}}:group;
 });
 return {...config,serverDefaults,profile:{...config.profile,groups,server:{...base,host:serverDefaults.host,port:port??base.port}}};
}
/** New drafts materialize pinned defaults only for linked groups; local groups keep inheritance. */
export function inheritGroupServer(config:ProjectConfig,index:number,transport=config.profile.groups[index].server?.transport??config.profile.server.transport):ProjectConfig {
 const defaults=projectServerDefaults(config),port=transport==='tcp'?defaults.tcpPort:defaults.udpPort;
 const common=config.resourceBindings?.find(b=>b.target.type==='commonServer');
 if(!config.serverDefaults&&!common)config=editServerDefaults(config,defaults);
 const bindings=(config.resourceBindings??[]).filter(b=>b.target.type!=='groupServer'||b.target.index!==index);
 const linked=common&&port!==null;
 if(linked)bindings.push({...common,target:{type:'groupServer',index},inherited:true});
 return {...config,resourceBindings:bindings,profile:{...config.profile,groups:config.profile.groups.map((group,i)=>i===index?{...group,server:linked?{transport,host:defaults.host,port}:{transport}}:group)}};
}
