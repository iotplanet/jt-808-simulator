import {Button} from "@heroui/react/button";
import {Panel} from "./components";
import type {Profile,ServerAddress} from "./contracts";

export function GroupTargets({profile,onChange}:{profile:Profile;onChange:(profile:Profile)=>void}) {
  function update(index:number,patch:Partial<ServerAddress>,clear=false) {
    onChange({...profile,groups:profile.groups.map((group,i)=>{
      if(i!==index)return group;
      const {server:previous,...rest}=group;
      const server=clear?{}:Object.fromEntries(Object.entries({...previous,...patch}).filter(([,value])=>value!==undefined));
      return Object.keys(server).length?{...rest,server}:rest;
    })});
  }
  return <Panel title="分组目标覆盖" label="TCP / UDP · GROUP TARGETS">
    <p className="hint">每组可独立选择 TCP/UDP、地址和端口；留空的字段继承上方目标平台。同一任务统一接入、停止和统计，号码仍须跨组唯一。</p>
    {profile.groups.map((group,index)=>{
      const target:ServerAddress={transport:group.server?.transport??profile.server.transport,host:group.server?.host??profile.server.host,port:group.server?.port??profile.server.port};
      return <div key={index} className="form-grid">
        <div className="field-label">{group.name||`分组 ${index+1}`} · {group.version}<span className="hint mono">{target.transport.toUpperCase()} {target.host}:{target.port}</span><div><Button size="sm" variant="ghost" isDisabled={!group.server} onPress={()=>update(index,{},true)}>恢复继承</Button></div></div>
        <label className="field-label">传输协议<select aria-label={`分组 ${index+1} 传输协议`} value={group.server?.transport??""} onChange={event=>update(index,{transport:(event.target.value||undefined) as ServerAddress["transport"]|undefined})}><option value="">继承公共协议 ({profile.server.transport.toUpperCase()})</option><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
        <label className="field-label">服务器地址<input className="input" aria-label={`分组 ${index+1} 服务器地址`} placeholder={`继承 ${profile.server.host}`} value={group.server?.host??""} onChange={event=>update(index,{host:event.target.value||undefined})}/></label>
        <label className="field-label">端口<input className="input" aria-label={`分组 ${index+1} 端口`} type="number" min={1} max={65535} placeholder={`继承 ${profile.server.port}`} value={group.server?.port??""} onChange={event=>update(index,{port:event.target.value===""?undefined:Number(event.target.value)})}/></label>
      </div>;
    })}
  </Panel>;
}
