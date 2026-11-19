import {formatCount,formatNumber} from './localization.ts';
import {formatDateTime} from './display-time';
import {useEffect,useRef,useState,type KeyboardEvent} from "react";
import {Button} from "@heroui/react/button";
import {ArrowRight,CheckCircle2,FileDown,FolderOpen,ListChecks,Network,PanelBottomClose,Play,Plus,Settings2,Square,Table2} from "lucide-react";
import type {HostAdapter,Json,Profile,WorkspaceSnapshot} from "./contracts";
import {Empty,JsonView,LazyDetails,Panel,type Perform} from "./components";
import {discardStart,pendingStart,startTask} from "./task-intent";
import {effectiveTarget,scenarioOptions,targetName,TerminalGroup} from "./group-targets";
import {TerminalMonitor} from "./workspace-terminal-monitor";

const stateNames:Record<string,string>={running:"运行中",passed:"通过",failed:"失败",cancelled:"已取消",interrupted:"已中断"};
const taskNames={batch:"批量模拟",terminal:"手动终端",scenario:"自动化场景"};
function record(value:unknown):Record<string,any>{return typeof value==="object"&&value!==null&&!Array.isArray(value)?value as Record<string,any>:{};}

function ScenarioResources({adapter,perform}:{adapter:HostAdapter;perform:Perform}) {
  const [name,setName]=useState("scenario.json");const [content,setContent]=useState("");const [files,setFiles]=useState<string[]>([]);
  return <div className="resource-tools"><h3>外部场景文件</h3><p className="hint">使用内置场景时无需上传。外部文件的资源名称应与配置里的引用一致，例如 scenarios/location.json。</p><div className="resource-actions"><label className="field-label">场景资源名称<input className="input" aria-label="场景资源名称" value={name} onChange={event=>setName(event.target.value)}/></label><Button variant="secondary" onPress={()=>void perform(async()=>{const file=await adapter.openFile();if(file){setContent(file.content);setName(file.name);}})}>选择场景文件</Button><Button isDisabled={!content} onPress={()=>void perform(async()=>{await adapter.call("resourceSave",{name,content});setFiles(await adapter.call("resources",{}));},"场景已保存到执行端工作区。")}>上传并保存</Button><Button variant="ghost" onPress={()=>void perform(async()=>setFiles(await adapter.call("resources",{})))}>刷新列表</Button></div>{files.length>0&&<div className="resource-files mono">{files.join(" · ")}</div>}</div>;
}

type PlanResult={value:Json;input:string};
function PlanPreview({value}:{value:Json}) {
  const plan=record(record(value).plan);const groups=Array.isArray(plan.groups)?plan.groups:[];
  return <Panel className="plan-preview" title="预检与分配计划" actions={<span className="hint">{formatNumber(groups.length)} 个分组 · 未建立连接</span>}>
    <div className="table-scroll"><table><thead><tr><th>分组 / 版本</th><th>实际分配号码</th><th>数量</th><th>生效目标</th></tr></thead><tbody>{groups.map((group:any)=><tr key={group.name}><td>{group.name}<small className="cell-secondary">{group.version}</small></td><td className="mono">{group.allocated?.start}<small className="cell-secondary mono">至 {group.allocated?.end}</small></td><td>{formatCount(group.count)??'—'}</td><td className="mono">{group.server?targetName(group.server):"—"}</td></tr>)}</tbody></table></div>
    <LazyDetails summary="查看完整预检 JSON"><JsonView value={value}/></LazyDetails>
  </Panel>;
}

function ConfigurationTools({preview,currentInput,resourceBase,setResourceBase,adapter,perform}:{preview?:PlanResult;currentInput:string;resourceBase:string;setResourceBase:(value:string)=>void;adapter:HostAdapter;perform:Perform}) {
  const [tool,setTool]=useState<"plan"|"resources">();
  useEffect(()=>{if(preview)setTool("plan");},[preview]);
  const valid=preview?.input===currentInput;
  function navigateTools(event:KeyboardEvent<HTMLDivElement>) {
    if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
    event.preventDefault();const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const current=tabs.indexOf(document.activeElement as HTMLButtonElement);const next=event.key==="Home"?0:event.key==="End"?tabs.length-1:(current+(event.key==="ArrowRight"?1:-1)+tabs.length)%tabs.length;
    tabs[next].click();tabs[next].focus();
  }
  return <section className={`configuration-tools ${tool?"is-open":""}`} aria-label="配置工具窗口">
    <header className="configuration-tools-bar"><div role="tablist" aria-label="配置工具" onKeyDown={navigateTools}>
      <button role="tab" id="config-plan-tab" aria-controls="config-plan-panel" aria-selected={tool==="plan"} tabIndex={!tool||tool==="plan"?0:-1} onClick={()=>setTool("plan")}><ListChecks size={14}/>运行计划</button>
      <button role="tab" id="config-resources-tab" aria-controls="config-resources-panel" aria-selected={tool==="resources"} tabIndex={tool==="resources"?0:-1} onClick={()=>setTool("resources")}><Settings2 size={14}/>资源与高级设置</button>
    </div><span role="status" className={`config-plan-status ${valid?"success":preview?"warning":"muted"}`}>{valid?<><CheckCircle2 size={12}/>预检通过</>:preview?"配置已修改 · 需重新预检":"尚未预检"}</span>{tool&&<Button variant="ghost" isIconOnly size="sm" aria-label="收起配置工具窗口" onPress={()=>setTool(undefined)}><PanelBottomClose size={14}/></Button>}</header>
    <div className="configuration-tool-content" role="tabpanel" id="config-plan-panel" aria-labelledby="config-plan-tab" hidden={tool!=="plan"}>
      {tool==="plan"&&(valid&&preview?<PlanPreview value={preview.value}/>:<div className="config-tool-placeholder"><ListChecks size={18}/><span>{preview?"配置已修改，请重新检查运行计划。":"点击右侧“检查运行计划”，查看实际分配号码与目标。"}</span></div>)}
    </div>
    <div className="configuration-tool-content advanced-content" role="tabpanel" id="config-resources-panel" aria-labelledby="config-resources-tab" hidden={tool!=="resources"}>
      <label className="field-label">配置所在目录<input className="input" aria-label="配置资源目录" placeholder="工作区根目录留空，例如 profiles/demo" value={resourceBase} onChange={event=>setResourceBase(event.target.value)}/></label><p className="hint">场景引用相对于此目录解析；本机导入会自动读取配置旁的场景文件。</p><ScenarioResources adapter={adapter} perform={perform}/><p className="hint">号码冲突检查仅覆盖当前执行端实例，不识别 DNS 别名或其他独立运行的 CLI / Desktop / Web。</p>
    </div>
  </section>;
}

export function ConnectionWorkspace({adapter,profile,setProfile,snapshot,selectedTask,setSelectedTask,perform,busy,stop,resources}:{adapter:HostAdapter;profile:Profile;setProfile:(value:Profile)=>void;snapshot?:WorkspaceSnapshot;selectedTask?:string;setSelectedTask:(id:string)=>void;perform:Perform;busy:boolean;stop:(id:string)=>Promise<void>;resources:Record<string,string>}) {
  const [view,setView]=useState<"configure"|"runs">(selectedTask?"runs":"configure");
  useEffect(()=>{if(selectedTask)setView("runs");},[selectedTask]);
  const previousProfile=useRef(profile);
  useEffect(()=>{if(previousProfile.current!==profile){previousProfile.current=profile;setView("configure");}},[profile]);
  const [preview,setPreview]=useState<PlanResult>();const [hasPending,setHasPending]=useState(false);
  const [kind,setKind]=useState<"batch"|"terminal">("batch");const [resourceBase,setResourceBase]=useState("");
  useEffect(()=>{let active=true;void pendingStart(adapter,kind).then(value=>{if(active)setHasPending(value!==null);});return()=>{active=false;};},[adapter,kind]);
  const total=profile.groups.reduce((sum,group)=>sum+group.count,0);const tasks=[...(snapshot?.tasks??[])].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const selected=tasks.find(task=>task.id===selectedTask)??tasks.find(task=>task.state==="running")??tasks[0];const running=tasks.filter(task=>task.state==="running").length;
  const previousView=useRef(view);
  useEffect(()=>{
    if(previousView.current!==view&&view==="runs"&&selected&&!selectedTask)setSelectedTask(selected.id);
    previousView.current=view;
  },[view,selected?.id,selectedTask,setSelectedTask]);
  const currentInput=JSON.stringify({profile,resources,resourceBase});
  const transports=profile.groups.reduce((counts,group)=>{counts[effectiveTarget(group,profile.server).transport]+=group.count;return counts;},{tcp:0,udp:0});
  const scene=profile.scenario??"builtin:register-location";
  const start=()=>perform(async()=>{setHasPending(true);const task=await startTask(adapter,{kind,profile,resources,resourceBase});setSelectedTask(task.id);setHasPending(false);setView("runs");},"任务已创建，可直接选择终端查看状态与实时收发。");
  function addGroup() {
    let start="10000000001";
    try {start=String(profile.groups.reduce((last,group)=>{const next=BigInt(group.range.start)+BigInt(group.count);return next>last?next:last;},1n));}catch{/* Existing invalid input is reported by preflight. */}
    setProfile({...profile,groups:[...profile.groups,{name:`group-${profile.groups.length+1}`,version:"2019",range:{start,end:start},count:1}]});
  }
  return <>
    <div className="connection-navigation"><div className="workspace-tabs" role="tablist" aria-label="终端连接视图"><button role="tab" id="connection-config-tab" aria-controls="connection-config" aria-selected={view==="configure"} onClick={()=>setView("configure")}>连接配置</button><button role="tab" id="connection-runs-tab" aria-controls="connection-runs" aria-selected={view==="runs"} onClick={()=>setView("runs")}>终端监控 <span className="tab-count">{tasks.length}</span></button></div><span className="hint">{running>0?<><i className="pulse-dot success"/>{running} 个任务正在运行</>:"配置草稿与已运行任务相互独立"}</span></div>
    <div role="tabpanel" id="connection-config" aria-labelledby="connection-config-tab" hidden={view!=="configure"}>
      <div className="connection-layout"><div className="configuration-main">
        <section className="connection-target-toolbar" aria-label="公共平台连接"><h2><Network size={15}/>平台连接</h2>
          <div className="target-form"><label className="field-label">协议<select aria-label="传输协议" value={profile.server.transport} onChange={event=>setProfile({...profile,server:{...profile.server,transport:event.target.value as "tcp"|"udp"}})}><option value="tcp">TCP</option><option value="udp">UDP</option></select></label><label className="field-label">地址<input className="input" aria-label="服务器地址" value={profile.server.host} onChange={event=>setProfile({...profile,server:{...profile.server,host:event.target.value}})}/></label><label className="field-label">端口<input className="input" aria-label="端口" type="number" min={1} max={65535} value={profile.server.port} onChange={event=>setProfile({...profile,server:{...profile.server,port:Number(event.target.value)}})}/></label></div>
        </section>
        <Panel className="groups-section" title="终端分组" actions={<div className="toolbar-actions"><Button size="sm" variant="ghost" onPress={addGroup}><Plus size={14}/>添加分组</Button></div>}>
          <div className="group-editor-viewport" role="region" aria-label="终端分组编辑表"><div className="group-list-head" aria-hidden="true"><span>分组名称</span><span>协议版本</span><span>起始号码</span><span>结束号码</span><span>数量</span><span/></div><div className="terminal-groups">{profile.groups.map((group,index)=><TerminalGroup key={index} group={group} index={index} server={profile.server} scenario={scene} onChange={value=>setProfile({...profile,groups:profile.groups.map((item,i)=>i===index?value:item)})} onRemove={()=>setProfile({...profile,groups:profile.groups.filter((_,i)=>i!==index)})}/>)}{!profile.groups.length&&<Empty>添加一个分组，设置协议版本、号段和数量。</Empty>}</div></div>
          <div className="group-editor-footer"><span><Table2 size={12}/>直接编辑单元格<span className="group-allocation-hint"> · 号码顺序分配，各组不可重复</span></span><span>{formatNumber(profile.groups.length)} 个分组 · {formatNumber(total)} 个终端</span></div>
        </Panel>
        <ConfigurationTools {...{preview,currentInput,resourceBase,setResourceBase,adapter,perform}}/>
      </div><aside className="run-summary" aria-label="本次运行设置"><Panel title="运行设置" actions={<Play size={13} className="muted"/>}>
        <div className="summary-body"><label className="field-label run-mode">运行方式<select aria-label="运行方式" value={kind} title={kind==="batch"?"各终端独立执行场景":"连接后在报文工作台手动发送"} onChange={event=>setKind(event.target.value as typeof kind)}><option value="batch">自动交互 / 批量压测</option><option value="terminal">手动连接 / 自己发送报文</option></select></label><div className="run-scope"><span>模拟规模</span><div className="summary-total"><strong>{formatNumber(total)}</strong><span>个终端</span></div></div><div className="transport-distribution"><span><i className="legend-dot tcp"/>TCP <b>{formatNumber(transports.tcp)}</b></span><span><i className="legend-dot udp"/>UDP <b>{formatNumber(transports.udp)}</b></span></div>
          <div className="summary-divider"/><label className="field-label">运行时长<input className="input" aria-label="运行时长" value={profile.duration??"60s"} onChange={event=>setProfile({...profile,duration:event.target.value})}/></label><label className="field-label">渐进接入<input className="input" aria-label="渐进接入" value={profile.rampUp??"0s"} onChange={event=>setProfile({...profile,rampUp:event.target.value})}/><small>0s 为同时接入，例如 10s 为分散接入。</small></label>
          {kind==="batch"&&<><label className="field-label">公共场景<select aria-label="公共场景" value={scenarioOptions.some(([key])=>key===scene)?scene:"custom"} onChange={event=>setProfile({...profile,scenario:event.target.value==="custom"?"scenarios/custom.json":event.target.value})}>{scenarioOptions.map(([value,label])=><option value={value} key={value}>{label}</option>)}<option value="custom">自定义场景文件</option></select></label>{!scenarioOptions.some(([key])=>key===scene)&&<label className="field-label">场景文件路径<input className="input" aria-label="场景文件路径" value={scene} onChange={event=>setProfile({...profile,scenario:event.target.value})}/></label>}<p className="scene-description">{scene==="builtin:register-location"?"注册 → 鉴权 → 心跳与位置上报。默认每秒上报一次位置。":"各组可覆盖公共场景。自定义文件在高级设置中管理。"}</p></>}
          {hasPending&&<div className="pending-intent"><p>上次启动结果尚未确认。再次启动会恢复原请求。</p><Button variant="ghost" size="sm" onPress={()=>void perform(async()=>{await discardStart(adapter,kind);setHasPending(false);})}>放弃重试</Button></div>}
          <div className="summary-actions"><Button variant="secondary" isDisabled={busy||!profile.groups.length} onPress={()=>void perform(async()=>{const value=await adapter.call("plan",{profile,resources,resourceBase});setPreview({value:value as Json,input:currentInput});})}><CheckCircle2 size={14}/>检查运行计划</Button><Button isDisabled={busy||!profile.groups.length} onPress={()=>void start()}><Play size={14}/>启动模拟</Button></div><p className="summary-footnote">启动前自动校验配置。结果保存在运行任务中。</p>
        </div></Panel></aside></div>
    </div>
    <div role="tabpanel" id="connection-runs" aria-labelledby="connection-runs-tab" hidden={view!=="runs"}>
      {selected?<><header className="monitor-task-toolbar" aria-label="当前任务操作"><label>任务<select aria-label="当前运行任务" value={selected.id} onChange={event=>setSelectedTask(event.target.value)}>{tasks.map(task=><option key={task.id} value={task.id}>{taskNames[task.kind]} · {formatDateTime(task.createdAt)} · {task.id.slice(0,16)} · {stateNames[task.state]}</option>)}</select></label><span className={`tag state-${selected.state}`}>{stateNames[selected.state]}</span><span className="monitor-task-target mono" title={selected.target}>{selected.target}</span>{selected.historyGap&&<span className="warning">部分历史不可用</span>}<div className="toolbar-actions"><Button size="sm" variant="secondary" isDisabled={selected.state!=="running"||busy} onPress={()=>void stop(selected.id)}><Square size={13}/>停止</Button><Button aria-label={`下载报告 ${selected.id}`} size="sm" variant="ghost" onPress={()=>void perform(async()=>{const report=await adapter.call("report",{taskId:selected.id});await adapter.saveFile(`${selected.id}.json`,JSON.stringify(report,null,2));})}><FileDown size={14}/>报告</Button><Button variant="ghost" size="sm" onPress={()=>setView("configure")}><Plus size={14}/>配置新任务</Button></div></header>{view==="runs"&&<TerminalMonitor key={selected.id} adapter={adapter} task={selected} snapshot={snapshot}/>}</>:<div className="runs-empty"><FolderOpen size={36}/><h3>还没有运行任务</h3><p>配置平台地址和终端分组后启动，在这里选择终端查看状态与实时收发。</p><Button variant="secondary" onPress={()=>setView("configure")}>前往连接配置<ArrowRight size={15}/></Button></div>}
    </div>
  </>;
}
