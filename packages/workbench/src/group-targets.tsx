import {useEffect,useState} from "react";
import {Button} from "@heroui/react/button";
import {ChevronDown,Trash2} from "lucide-react";
import type {Edition,GroupConfig,ServerAddress} from "./contracts";

export const scenarioOptions = [
  ["builtin:register-location","注册、鉴权与位置上报"],
  ["builtin:batch-location-normal","批量位置上报（2013 / 2019）"],
  ["builtin:batch-location-blind","盲区位置补报（2013 / 2019）"],
] as const;
export function scenarioName(value:string) {return scenarioOptions.find(([key])=>key===value)?.[1]??value;}
export function effectiveTarget(group:GroupConfig,server:ServerAddress):ServerAddress {
  return {transport:group.server?.transport??server.transport,host:group.server?.host??server.host,port:group.server?.port??server.port};
}
export function targetName(server:ServerAddress) {
  return `${server.transport.toUpperCase()} ${server.host.includes(":")?`[${server.host}]`:server.host}:${server.port}`;
}
export function TerminalGroup({group,index,server,scenario,onChange,onRemove}:{group:GroupConfig;index:number;server:ServerAddress;scenario:string;onChange:(group:GroupConfig)=>void;onRemove:()=>void}) {
  const [expanded,setExpanded]=useState(Boolean(group.server||group.scenario));
  useEffect(()=>{if(group.server||group.scenario)setExpanded(true);},[group.server,group.scenario]);
  const target=effectiveTarget(group,server);
  function updateTarget(patch:Partial<ServerAddress>,clear=false) {
    const {server:previous,...rest}=group;
    const overrides=clear?{}:Object.fromEntries(Object.entries({...previous,...patch}).filter(([,value])=>value!==undefined));
    onChange(Object.keys(overrides).length?{...rest,server:overrides}:rest);
  }
  return <article className="terminal-group" aria-label={`终端分组 ${index+1}`}>
    <div className="group-row">
      <div className="group-identity"><span className="group-index">{String(index+1).padStart(2,"0")}</span><input className="group-name" aria-label={`分组 ${index+1} 名称`} placeholder="分组名称" value={group.name??""} onChange={event=>onChange({...group,name:event.target.value})}/></div>
      <label className="field-label">协议版本<select aria-label={`分组 ${index+1} 版本`} value={group.version} onChange={event=>onChange({...group,version:event.target.value as Edition})}>{["2011","2013","2019"].map(version=><option key={version}>{version}</option>)}</select></label>
      <label className="field-label">号码起始<input className="input mono" aria-label={`分组 ${index+1} 起始号码`} value={group.range.start} onChange={event=>onChange({...group,range:{...group.range,start:event.target.value}})}/></label>
      <label className="field-label">号码结束<input className="input mono" aria-label={`分组 ${index+1} 结束号码`} value={group.range.end} onChange={event=>onChange({...group,range:{...group.range,end:event.target.value}})}/></label>
      <label className="field-label">模拟数量<input className="input" type="number" min={1} aria-label={`分组 ${index+1} 数量`} value={group.count} onChange={event=>onChange({...group,count:Number(event.target.value)})}/></label>
      <Button aria-label={`删除分组 ${index+1}`} variant="ghost" isIconOnly size="sm" className="group-remove" onPress={onRemove}><Trash2 size={14}/></Button>
    </div>
    <div className="group-connection"><span className={`transport-badge ${target.transport}`}>{target.transport.toUpperCase()}</span><span className="mono">{target.host}:{target.port}</span><span className="inherit-label">{group.server?"本组独立目标":"继承公共目标"}</span>{group.scenario&&<span className="group-scene-name">{scenarioName(group.scenario)}</span>}<Button size="sm" variant="ghost" aria-label={`分组 ${index+1} 连接与场景设置`} aria-expanded={expanded} onPress={()=>setExpanded(value=>!value)}>{expanded?"收起覆盖":"连接与场景"}<ChevronDown size={13} className={expanded?"rotated":""}/></Button></div>
    <div className="group-options" hidden={!expanded}>
      <p className="hint">本组覆盖 · 留空的字段继续使用公共设置</p>
      <div className="form-grid group-target-fields">
        <label className="field-label">传输协议<select aria-label={`分组 ${index+1} 传输协议`} value={group.server?.transport??""} onChange={event=>updateTarget({transport:(event.target.value||undefined) as ServerAddress["transport"]|undefined})}><option value="">继承 ({server.transport.toUpperCase()})</option><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
        <label className="field-label">服务器地址<input className="input" aria-label={`分组 ${index+1} 服务器地址`} placeholder={`继承 ${server.host}`} value={group.server?.host??""} onChange={event=>updateTarget({host:event.target.value||undefined})}/></label>
        <label className="field-label">端口<input className="input" aria-label={`分组 ${index+1} 端口`} type="number" min={1} max={65535} placeholder={`继承 ${server.port}`} value={group.server?.port??""} onChange={event=>updateTarget({port:event.target.value===""?undefined:Number(event.target.value)})}/></label>
      </div>
      <div className="group-scene"><label className="field-label">本组场景<select aria-label={`分组 ${index+1} 场景`} value={group.scenario??""} onChange={event=>{const {scenario:previous,...rest}=group;void previous;onChange(event.target.value?{...rest,scenario:event.target.value}:rest);}}><option value="">继承 · {scenarioName(scenario)}</option>{group.scenario&&!scenarioOptions.some(([key])=>key===group.scenario)&&<option value={group.scenario}>{group.scenario}</option>}{scenarioOptions.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><Button size="sm" variant="secondary" isDisabled={!group.server} onPress={()=>updateTarget({},true)}>恢复继承</Button></div>
    </div>
  </article>;
}
