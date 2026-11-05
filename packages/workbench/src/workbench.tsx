import {memo,useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import {Button} from "@heroui/react/button";
import {Dropdown} from "@heroui/react/dropdown";
import {Input} from "@heroui/react/input";
import {Modal} from "@heroui/react/modal";
import {Activity,Braces,ChevronDown,CircleHelp,FileDown,FileUp,Monitor,Moon,PanelLeftClose,PanelLeftOpen,Radio,Settings2,Sun,TerminalSquare,Waypoints} from "lucide-react";
import type {Capabilities,HostAdapter,Profile,Scenario,SimulatorError,ThemePreference,WorkspaceSnapshot} from "./contracts";
import {hostError} from "./contracts";
import {ThemeController,semanticColors} from "./theme";
import {CodecWorkspace} from "./workspace-codec";
import {ConnectionWorkspace,ScenarioWorkspace,TimelineWorkspace} from "./workspaces";
import {JsonView,type Perform} from "./components";
import {cursorAdvances,cursorFollows} from "./event-cursor";
import {mergeWorkspaceEvent} from "./workspace-events";
import "./hero-ui.css";
import "./workbench.css";
import "./ide.css";

const spaces=[{id:"terminals",label:"终端连接",icon:Radio},{id:"codec",label:"报文工作台",icon:Braces},{id:"timeline",label:"交互时间线",icon:Activity},{id:"scenarios",label:"自动化场景",icon:Waypoints}] as const;
type Space=(typeof spaces)[number]["id"];
const stateNames={running:"运行中",passed:"通过",failed:"失败",cancelled:"已取消",interrupted:"已中断"};
const initialProfile:Profile={formatVersion:1,server:{transport:"tcp",host:"127.0.0.1",port:7611},duration:"60s",rampUp:"0s",scenario:"builtin:register-location",groups:[{name:"legacy",version:"2011",range:{start:"13800000001",end:"13800000999"},count:30},{name:"classic",version:"2013",range:{start:"13900000001",end:"13900000999"},count:30},{name:"modern",version:"2019",range:{start:"15800000001",end:"15800000999"},count:40}]};

// Keep editors mounted and freeze inactive workspace props. Navigation never
// reconstructs a draft or renders a hidden history in response to live updates.
const WorkspacePane=memo(function WorkspacePane({active,children}:{active:boolean;children:ReactNode}) {
  return <div className="workspace-pane" hidden={!active}>{children}</div>;
},(previous,next)=>!previous.active&&!next.active);

export function Workbench({adapter,onLogout}:{adapter:HostAdapter;onLogout?:()=>void}) {
  const [space,setSpace]=useState<Space>("terminals");const [visited,setVisited]=useState<Space[]>(["terminals"]);
  const [explorer,setExplorer]=useState(true);const [taskFilter,setTaskFilter]=useState("");
  const [capabilities,setCapabilities]=useState<Capabilities>();const [snapshot,setSnapshot]=useState<WorkspaceSnapshot>();const [status,setStatus]=useState("connecting");
  const [error,setError]=useState<SimulatorError>();const [notice,setNotice]=useState("");const [busy,setBusy]=useState(false);
  const [profile,setProfile]=useState<Profile>(structuredClone(initialProfile));const [selectedTask,setSelectedTask]=useState<string>();const [profileResources,setProfileResources]=useState<Record<string,string>>({});
  const [theme,setTheme]=useState<ThemePreference>("dark");const themeController=useRef<ThemeController|null>(null);
  const [settingsOpen,setSettingsOpen]=useState(false);const [referenceUrl,setReferenceUrl]=useState("http://127.0.0.1:8080");const [referenceEnabled,setReferenceEnabled]=useState(false);
  const [scenario,setScenario]=useState<Scenario>({formatVersion:1,name:"手动验证",steps:[{id:"connect",type:"connect"}]});const [detail,setDetail]=useState<unknown>();const [historyNotice,setHistoryNotice]=useState("");const [timelineFocus,setTimelineFocus]=useState("");
  useEffect(()=>{const controller=new ThemeController(adapter,window.matchMedia("(prefers-color-scheme: dark)"),(resolved,preference)=>{const root=document.documentElement;root.dataset.theme=resolved;root.classList.toggle("dark",resolved==="dark");root.classList.toggle("light",resolved==="light");for(const [key,value] of Object.entries(semanticColors[resolved]))root.style.setProperty(`--wb-${key}`,value);setTheme(preference);});themeController.current=controller;void controller.start().catch(error=>setError(hostError(error).detail));return()=>controller.stop();},[adapter]);
  useEffect(()=>{
    let stopped=false;let epoch=0;let currentCursor="";let unsubscribe:(()=>void)|undefined;let reconnect:ReturnType<typeof setTimeout>|undefined;
    const attach=async()=>{
      const attempt=++epoch;unsubscribe?.();clearTimeout(reconnect);
      try {
        const [capability,current]=await Promise.all([adapter.call("capabilities",{}),adapter.call("overview",{})]);
        if(stopped||attempt!==epoch)return;
        currentCursor=current.cursor;setCapabilities(capability);setReferenceEnabled(capability.reference.enabled);setSnapshot(current);setStatus("connected");
        unsubscribe=adapter.subscribe(current.cursor,event=>{
          if(stopped||attempt!==epoch)return;
          if(event.type==="resync"){setHistoryNotice(event.reason??"详细历史出现缺口。");setStatus("recovering");unsubscribe?.();void attach();return;}
          if(event.snapshot&&cursorAdvances(currentCursor,event.cursor)){
            // Native replay and live delivery may overlap. A delta can only be
            // applied after its predecessor; otherwise reattach to a baseline.
            if(event.eventsDelta&&!cursorFollows(currentCursor,event.cursor)){setStatus("recovering");unsubscribe?.();void attach();return;}
            currentCursor=event.cursor;setSnapshot(previous=>mergeWorkspaceEvent(previous,event));setStatus("connected");
          }
        },error=>{if(!stopped&&attempt===epoch){setStatus("stale");setError(error.detail);reconnect=setTimeout(attach,2000);}});
      } catch(error){if(!stopped&&attempt===epoch){setStatus("stale");setError(hostError(error).detail);reconnect=setTimeout(attach,2000);}}
    };
    void attach();return()=>{stopped=true;clearTimeout(reconnect);unsubscribe?.();};
  },[adapter]);
  const perform:Perform=useCallback(async(work,success)=>{setBusy(true);setError(undefined);setNotice("");try{await work();if(success)setNotice(success);}catch(error){setError(hostError(error).detail);}finally{setBusy(false);}},[]);
  const navigate=useCallback((id:Space)=>{setSpace(id);setVisited(previous=>previous.includes(id)?previous:[...previous,id]);setNotice("");},[]);
  const onTrace=useCallback((requestId:string)=>{setTimelineFocus(requestId);navigate("timeline");},[navigate]);
  const stop=useCallback((id:string)=>perform(async()=>{await adapter.call("stop",{taskId:id});},"停止请求已提交，等待执行端收尾。"),[adapter,perform]);
  const task=snapshot?.tasks.find(item=>item.id===selectedTask);const active=snapshot?.tasks.filter(item=>item.state==="running")??[];const current=spaces.find(item=>item.id===space)!;
  const tasks=[...(snapshot?.tasks??[])].filter(task=>`${task.id} ${task.target} ${stateNames[task.state]}`.includes(taskFilter)).sort((a,b)=>Number(b.state==="running")-Number(a.state==="running")||b.createdAt.localeCompare(a.createdAt));
  const importProfile=()=>perform(async()=>{const document=await adapter.openFile();if(!document)return;const value=JSON.parse(document.content) as Profile;if(value.formatVersion!==1||!Array.isArray(value.groups)||!value.server)throw new Error("请选择 formatVersion: 1 的终端 profile 文件。");if(value.groups.some(group=>typeof group.range.start!=="string"||typeof group.range.end!=="string"))throw new Error("号段起止值必须为字符串。");setProfile(value);setProfileResources(document.resources??{});navigate("terminals");setNotice(`已导入 ${document.name}`);});
  return <div className={`workbench legacy-workbench ide-shell ${explorer?"":"explorer-collapsed"}`}>
    <header className="ide-titlebar"><div className="ide-brand"><Waypoints size={18}/><strong>JT808 Simulator</strong><span className="brand-context">协议调试工作台</span></div><div className="ide-title-actions"><Button aria-label={explorer?"收起任务侧栏":"展开任务侧栏"} className="icon-button" variant="ghost" onPress={()=>setExplorer(value=>!value)}>{explorer?<PanelLeftClose size={16}/>:<PanelLeftOpen size={16}/>}</Button><Dropdown><Button aria-label="主题设置" className="icon-button" variant="ghost">{theme==="dark"?<Moon size={16}/>:theme==="light"?<Sun size={16}/>:<Monitor size={16}/>}</Button><Dropdown.Popover><Dropdown.Menu aria-label="主题模式" onAction={key=>void perform(()=>themeController.current!.select(key as ThemePreference))}><Dropdown.Item id="dark" textValue="深色">经典深色</Dropdown.Item><Dropdown.Item id="light" textValue="浅色">明亮浅色</Dropdown.Item><Dropdown.Item id="system" textValue="跟随系统">跟随系统</Dropdown.Item></Dropdown.Menu></Dropdown.Popover></Dropdown><Button aria-label="使用说明" variant="ghost" className="icon-button" onPress={()=>setDetail({execution:adapter.kind==="web"?"808 连接和参考访问均由服务器发起。127.0.0.1 指服务器，所有登录用户共享控制权。":"直接通过本机 Rust 核心执行。",history:"实时视图仅同步进度；选择终端读取分页步骤，点击事件读取报文详情，下载报告查看完整结果。"})}><CircleHelp size={16}/></Button>{onLogout&&<Button size="sm" variant="ghost" onPress={onLogout}>退出登录</Button>}</div></header>
    <aside className="activity-bar"><nav aria-label="工作区">{spaces.map(item=><button key={item.id} aria-label={item.label} title={item.label} aria-current={space===item.id?"page":undefined} className={`activity-item ${space===item.id?"active":""}`} onClick={()=>navigate(item.id)}><item.icon size={21}/><span>{item.label}</span></button>)}</nav><button aria-label="集成与设置" title="集成与设置" className="activity-item activity-settings" onClick={()=>setSettingsOpen(true)}><Settings2 size={21}/><span>设置</span></button></aside>
    <aside className="task-explorer" aria-label="任务资源管理器"><div className="explorer-heading">项目 <span className="explorer-project">JT808</span></div><details className="draft-tree" open><summary><ChevronDown size={13}/><span>当前配置</span><small>草稿</small></summary><div className="draft-target"><Radio size={14}/><span><strong>{profile.server.transport.toUpperCase()} 平台</strong><small className="mono">{profile.server.host}:{profile.server.port}</small></span></div><div className="draft-groups">{profile.groups.map((group,index)=><div key={index}><span className="tree-branch"/><span>{group.name||`分组 ${index+1}`}<small>{group.version} · {group.count} 个终端</small></span></div>)}</div><div className="draft-total">{profile.groups.length} 个分组<span>{profile.groups.reduce((sum,group)=>sum+group.count,0)} 个终端</span></div></details><div className="explorer-section"><ChevronDown size={13}/><span>运行任务</span><b>{snapshot?.tasks.length??0}</b></div><div className="explorer-search"><input aria-label="搜索运行任务" placeholder="筛选任务或地址" value={taskFilter} onChange={event=>setTaskFilter(event.target.value)}/></div><div className="explorer-tasks">{tasks.slice(0,50).map(item=><button key={item.id} aria-label={`选择任务 ${item.id}`} aria-pressed={selectedTask===item.id} className={selectedTask===item.id?"selected":""} onClick={()=>setSelectedTask(item.id)} title={`${item.id}\n${item.target}`}><span className={`task-dot state-${item.state}`}/><span><strong>{item.kind==="scenario"?"自动化场景":item.kind==="terminal"?"手动终端":"批量模拟"}<small>{item.terminalCount} 终端 · {stateNames[item.state]}</small></strong><small className="mono">{item.target}</small></span><time>{new Date(item.createdAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</time></button>)}{!tasks.length&&<p className="explorer-empty">运行后，任务和结果会保留在这里。</p>}{tasks.length>50&&<p className="explorer-empty">显示前 50 项，请搜索更早任务。</p>}</div><div className="explorer-context">{task?<><span>当前任务</span><strong className={`state-${task.state}`}>{stateNames[task.state]} · {task.terminalCount} 个终端</strong><Button variant="ghost" size="sm" onPress={()=>setSelectedTask(undefined)}>取消任务筛选</Button></>:<><span>任务未选择</span><small>选择任务，查看终端、场景和交互记录。</small></>}</div></aside>
    <div className="ide-editor"><div className="workspace-tabbar"><div className="editor-tabs" aria-label="已打开工作区">{visited.map(id=>{const item=spaces.find(item=>item.id===id)!;return <button key={id} aria-label={`切换到${item.label}`} className={space===id?"selected":""} onClick={()=>navigate(id)}><item.icon size={14}/>{space===id?<h1>{item.label}</h1>:<span>{item.label}</span>}</button>;})}</div><div className="heading-actions"><Button size="sm" variant="ghost" onPress={()=>void importProfile()} isDisabled={busy}><FileUp size={14}/><span>导入配置</span></Button><Button size="sm" variant="ghost" onPress={()=>void perform(()=>adapter.saveFile("jt808-profile.json",JSON.stringify(profile,null,2)),"配置已导出。")}><FileDown size={14}/><span>导出配置</span></Button></div></div>
      {error&&<div className="feedback error" role="alert"><strong>{error.category}</strong><span>{error.message}{error.path&&` · ${error.path}`}</span><Button variant="ghost" size="sm" onPress={()=>setError(undefined)}>关闭</Button></div>}{notice&&<div className="feedback success" role="status"><span>{notice}</span><Button aria-label="关闭操作提示" variant="ghost" size="sm" onPress={()=>setNotice("")}>关闭</Button></div>}{historyNotice&&<div className="feedback notice"><span>已同步最新状态，较早的详细记录可能不可用。</span><Button aria-label="关闭历史提示" variant="ghost" size="sm" onPress={()=>setHistoryNotice("")}>关闭</Button></div>}
      <main className="workspace-host" aria-label={current.label}>
        {visited.includes("terminals")&&<WorkspacePane active={space==="terminals"}><ConnectionWorkspace {...{adapter,profile,setProfile,snapshot,selectedTask,setSelectedTask,perform,busy,stop,resources:profileResources}}/></WorkspacePane>}
        {visited.includes("codec")&&<WorkspacePane active={space==="codec"}><CodecWorkspace {...{adapter,capabilities,perform,busy,task}}/></WorkspacePane>}
        {visited.includes("timeline")&&<WorkspacePane active={space==="timeline"}><TimelineWorkspace snapshot={snapshot} task={selectedTask} onDetail={setDetail} focusRequest={timelineFocus} {...{adapter,perform,busy}}/></WorkspacePane>}
        {visited.includes("scenarios")&&<WorkspacePane active={space==="scenarios"}><ScenarioWorkspace {...{adapter,profile,scenario,setScenario,perform,busy,task,stop,setSelectedTask,onTrace}} active={space==="scenarios"}/></WorkspacePane>}
      </main>
    </div>
    <footer className="ide-statusbar"><span className={status==="connected"?"success":"warning"}><i className="pulse-dot"/>{status==="connected"?"执行端已连接":status==="connecting"?"正在连接执行端":"连接中断 · 快照已过期"}</span><span><TerminalSquare size={12}/>{capabilities?.executionLocation??(adapter.kind==="web"?"服务器执行":"本机执行")}</span><span>{active.length} 个活动任务</span><span className="status-context">{adapter.kind==="web"?"共享工作区 · 127.0.0.1 指服务器":"本机工作区"}</span><span className="status-end">{snapshot?`更新 ${new Date(snapshot.updatedAt).toLocaleTimeString()}`:"等待状态"}<span>JT/T 808</span></span></footer>
    <Modal isOpen={settingsOpen} onOpenChange={setSettingsOpen}><Modal.Backdrop><Modal.Container size="lg"><Modal.Dialog><Modal.CloseTrigger/><Modal.Header><Modal.Heading>参考集成设置</Modal.Heading><p className="muted">从当前 Rust 执行端访问参考对象。</p></Modal.Header><Modal.Body><div className="form-stack"><label className="field-label">xtream-codec 基地址<Input aria-label="参考服务地址" value={referenceUrl} onChange={event=>setReferenceUrl(event.target.value)}/></label><label className="checkbox-label"><input type="checkbox" checked={referenceEnabled} onChange={event=>setReferenceEnabled(event.target.checked)}/>显式启用可选参考对象</label><p className="muted">{capabilities?.reference.compiled?"此构建已包含 xtream 适配器":"此构建未包含 xtream 适配器"}。访问凭据在执行端配置。</p></div></Modal.Body><Modal.Footer><Button variant="secondary" onPress={()=>setSettingsOpen(false)}>关闭</Button><Button isDisabled={busy} onPress={()=>void perform(async()=>{const reference=await adapter.call("referenceConfigure",{settings:{formatVersion:1,enabled:referenceEnabled,baseUrl:referenceUrl}});setCapabilities(previous=>previous?{...previous,reference}:previous);setSettingsOpen(false);},"参考配置已应用。")}>保存设置</Button></Modal.Footer></Modal.Dialog></Modal.Container></Modal.Backdrop></Modal>
    <Modal isOpen={detail!==undefined} onOpenChange={open=>{if(!open)setDetail(undefined);}}><Modal.Backdrop><Modal.Container size="lg"><Modal.Dialog><Modal.CloseTrigger/><Modal.Header><Modal.Heading>详细信息</Modal.Heading></Modal.Header><Modal.Body>{detail!==undefined&&<JsonView value={detail}/>}</Modal.Body></Modal.Dialog></Modal.Container></Modal.Backdrop></Modal>
  </div>;
}
