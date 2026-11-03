import {useEffect,useRef,useState} from "react";
import {Button} from "@heroui/react/button";
import {ArrowDownLeft,ArrowUpRight,FileDown,FileUp,Play,Square,Zap} from "lucide-react";
import type {HostAdapter,Profile,Scenario,ScenarioPage,TaskSummary,WorkspaceSnapshot} from "./contracts";
import {Empty,JsonEditor,JsonView,LazyDetails,Panel,type Perform} from "./components";
import {discardStart,startTask} from "./task-intent";
import {ReferenceObservation} from "./reference-observation";
export {ConnectionWorkspace} from "./workspace-connections";

const stateNames:Record<string,string>={running:"运行中",passed:"通过",failed:"失败",cancelled:"已取消",interrupted:"已中断"};
function record(value:unknown):Record<string,any>{return typeof value==="object"&&value!==null&&!Array.isArray(value)?value as Record<string,any>:{};}
const pageSize=50;

function TaskSnapshot({adapter,taskId}:{adapter:HostAdapter;taskId:string}) {
  const [value,setValue]=useState<unknown>();const [error,setError]=useState("");
  useEffect(()=>{let current=true;void adapter.call("task",{taskId}).then(task=>{if(current)setValue(task.snapshot);},error=>{if(current)setError(String(error));});return()=>{current=false;};},[adapter,taskId]);
  return error?<p className="failure">{error}</p>:value===undefined?<p className="hint">正在读取完整快照…</p>:<JsonView value={value}/>;
}

function ScenarioSteps({adapter,task,perform,busy,onTrace,active}:{adapter:HostAdapter;task:TaskSummary;perform:Perform;busy:boolean;onTrace:(requestId:string)=>void;active:boolean}) {
  const scenarios=record(record(task.snapshot).scenarios);const terminals=Object.keys(scenarios);
  const [selected,setSelected]=useState("");const terminal=selected in scenarios?selected:terminals[0]??"";
  const [page,setPage]=useState(0);const [follow,setFollow]=useState(true);
  const [result,setResult]=useState<ScenarioPage>();const [error,setError]=useState("");
  const latest=useRef(scenarios);latest.current=scenarios;
  useEffect(()=>{
    if(!active||!terminal)return;
    let current=true;let pending=false;
    const load=async()=>{
      if(pending)return;pending=true;
      const retained=Number(record(latest.current[terminal]).retainedSteps??0);
      const offset=follow?Math.max(0,Math.floor((retained-1)/pageSize)*pageSize):page*pageSize;
      try {const value=await adapter.call("scenarioPage",{taskId:task.id,terminalId:terminal,offset,limit:pageSize});if(current){setResult(value);setError("");}}
      catch(error){if(current)setError(String(error));}finally{pending=false;}
    };
    setResult(undefined);void load();
    const timer=task.state==="running"?setInterval(()=>void load(),1000):undefined;
    return()=>{current=false;clearInterval(timer);};
  },[adapter,task.id,task.state,terminal,page,follow,active]);
  const state=record(scenarios[terminal]);const steps=(result?.steps??[]).map(record);
  const offset=result?.offset??0;const total=result?.total??Number(state.retainedSteps??0);
  return <>
    <div className="scenario-selection"><label className="field-label">查看终端<select aria-label="查看场景终端" value={terminal} onChange={event=>{setSelected(event.target.value);setPage(0);}}>{terminals.map(id=><option key={id} value={id}>{id} · {record(scenarios[id]).failedSteps?"有失败":record(scenarios[id]).finished?"已结束":"运行中"}</option>)}</select></label><div className="scenario-counts"><strong>{Number(state.completedSteps??0).toLocaleString()}</strong> 已完成 <span className={state.failedSteps?"failure":"muted"}>{state.failedSteps??0} 失败</span><small>{terminals.length} 个终端 · 每次查看一个终端的 {pageSize} 条步骤</small></div></div>
    <div className="toolbar"><span className="hint mono">{state.waitingStep?`等待 ${state.waitingStep}`:state.finished?"执行已结束":"自动执行"}</span><Button variant="secondary" isDisabled={busy||!state.waitingStep||task.state!=="running"} onPress={()=>void perform(()=>adapter.call("advance",{taskId:task.id,terminalId:terminal,expectedPath:state.waitingStep}))}><Zap size={13}/>下一步 {state.waitingStep??""}</Button></div>
    {error&&<p role="alert" className="failure scenario-page-note">{error}</p>}
    {result?.historyGap&&<p className="warning scenario-page-note">此任务的详细历史存在缺口，累计统计仍按执行端保存的结果显示。</p>}
    <div className="table-scroll scenario-table"><table className="scenario-steps"><thead><tr><th>步骤</th><th>结果</th><th>请求</th><th>断言证据</th></tr></thead><tbody>{steps.map((step,index)=><tr key={`${offset+index}-${step.stepPath}`}><td className="mono">{step.stepId??step.stepPath}{step.stepPath&&step.stepPath!==step.stepId&&<small className="cell-secondary mono">{step.stepPath}</small>}</td><td className={step.outcome==="failed"?"failure":"success"}>{stateNames[step.outcome]??step.outcome}</td><td className="mono">{step.requestId?<Button className="scenario-request" size="sm" variant="ghost" onPress={()=>onTrace(step.requestId)}>{step.requestId}</Button>:"—"}</td><td>{step.error?.message}{step.expected!=null&&<JsonView value={{expected:step.expected,actual:step.actual}}/>}</td></tr>)}</tbody></table>{!steps.length&&<Empty>{terminal?"尚无已完成步骤。":"终端场景正在准备。"}</Empty>}</div>
    <div className="table-footer"><span>{total?`${offset+1}–${offset+steps.length} / ${total.toLocaleString()}`:"0 条步骤"} · 淘汰 {result?.dropped??state.droppedSteps??0}</span><div className="toolbar-actions"><Button size="sm" variant="ghost" isDisabled={offset===0} onPress={()=>{setFollow(false);setPage(Math.max(0,Math.floor(offset/pageSize)-1));}}>上一页</Button><Button size="sm" variant="ghost" isDisabled={offset+pageSize>=total} onPress={()=>{setFollow(false);setPage(Math.floor(offset/pageSize)+1);}}>下一页</Button><Button size="sm" variant={follow?"secondary":"ghost"} onPress={()=>setFollow(true)}>最新步骤</Button></div></div>
  </>;
}

export function TimelineWorkspace({snapshot,task,onDetail,focusRequest,adapter,perform,busy}:{snapshot?:WorkspaceSnapshot;task?:string;onDetail:(detail:unknown)=>void;focusRequest?:string;adapter:HostAdapter;perform:Perform;busy:boolean}) {
  const [filter,setFilter]=useState(focusRequest??"");const [direction,setDirection]=useState("");const [result,setResult]=useState("");const [offset,setOffset]=useState(0);
  useEffect(()=>{setFilter(focusRequest??"");setOffset(0);},[focusRequest]);
  const events=(snapshot?.events??[]).filter(event=>(!task||event.taskId===task)&&(!direction||event.direction===direction)&&(!result||event.status.includes(result))&&(!filter||`${event.terminalId} ${event.messageId?.toString(16)} ${event.requestId}`.toLowerCase().includes(filter.toLowerCase())));
  const start=Math.max(0,Math.min(Math.floor(offset/64)-3,events.length-1));const visible=events.slice(start,start+15);
  return <div className="timeline-workspace"><LazyDetails summary="参考对象观测"><ReferenceObservation adapter={adapter} task={snapshot?.tasks.find(item=>item.id===task)} perform={perform} busy={busy}/></LazyDetails><Panel title="交互记录" description="点击记录按需读取报文详情。" actions={<span className="count-chip">{events.length} 条记录</span>}><div className="filters"><input aria-label="筛选终端或消息" placeholder="终端 / 消息 ID / 请求 ID" value={filter} onChange={event=>{setFilter(event.target.value);setOffset(0);}}/><select aria-label="筛选方向" value={direction} onChange={event=>{setDirection(event.target.value);setOffset(0);}}><option value="">全部方向</option><option value="send">发送</option><option value="receive">接收</option><option value="state">状态</option></select><input aria-label="筛选结果" placeholder="筛选结果 / timeout / failed" value={result} onChange={event=>{setResult(event.target.value);setOffset(0);}}/><span className="hint">保留 {snapshot?.events.length??0} 条 · 已淘汰 {snapshot?.droppedEvents??0} 条</span></div>{events.length?<div className="virtual-list" onScroll={event=>setOffset(event.currentTarget.scrollTop)}><div style={{height:events.length*64}}>{visible.map((event,index)=><button key={event.id} className="timeline-row" style={{top:(start+index)*64}} onClick={()=>void perform(async()=>onDetail(await adapter.call("event",{eventId:event.id})))}><span className="mono muted">{new Date(event.timestamp).toLocaleTimeString()}</span><span className={event.direction==="send"?"send":"receive"}>{event.direction==="send"?<ArrowUpRight size={13}/>:event.direction==="receive"?<ArrowDownLeft size={13}/>:null}{event.direction==="send"?"发送":event.direction==="receive"?"接收":"状态"}</span><span className="mono">{event.terminalId??event.taskId}<small className="muted"> / {event.source}</small></span><span className="mono">{event.messageId!==null?`0x${event.messageId.toString(16).padStart(4,"0")}`:"—"}</span><span className="tag">{event.status}</span></button>)}</div></div>:<Empty>暂无匹配记录。启动终端后，可在这里筛选请求、应答和状态变化。</Empty>}</Panel></div>;
}

export function ScenarioWorkspace({adapter,profile,scenario,setScenario,perform,busy,task,stop,setSelectedTask,onTrace,active=true}:{adapter:HostAdapter;profile:Profile;scenario:Scenario;setScenario:(scenario:Scenario)=>void;perform:Perform;busy:boolean;task?:TaskSummary;stop:(id:string)=>Promise<void>;setSelectedTask:(id:string)=>void;onTrace:(requestId:string)=>void;active?:boolean}) {
  const [text,setText]=useState(JSON.stringify(scenario,null,2));const [mode,setMode]=useState<"continuous"|"step">("continuous");
  const load=()=>perform(async()=>{const file=await adapter.openFile();if(!file)return;const value=JSON.parse(file.content) as Scenario;if(value.formatVersion!==1||!Array.isArray(value.steps))throw new Error("场景需要 formatVersion: 1 和 steps。");setScenario(value);setText(JSON.stringify(value,null,2));});
  return <div className="grid-two scenario-workspace"><Panel className="scenario-editor" title="场景脚本" description="使用连接配置中的目标与终端分组。" actions={<Button variant="secondary" size="sm" onPress={()=>void load()}><FileUp size={13}/>加载</Button>}><JsonEditor value={text} onChange={setText} label="场景 JSON" rows={24}/><div className="toolbar"><select aria-label="场景运行方式" value={mode} onChange={event=>setMode(event.target.value as typeof mode)}><option value="continuous">自动运行</option><option value="step">逐步运行</option></select><div className="toolbar-actions"><Button variant="secondary" onPress={()=>void perform(()=>adapter.saveFile("jt808-scenario.json",text))}><FileDown size={13}/>保存</Button><Button isDisabled={busy} onPress={()=>void perform(async()=>{const value=JSON.parse(text) as Scenario;setScenario(value);const created=await startTask(adapter,{kind:"scenario",profile,scenario:value,mode});setSelectedTask(created.id);},"场景已创建。逐步模式等待手动推进。 ")}><Play size={13}/>运行</Button></div></div><LazyDetails summary="运行说明与启动恢复"><p className="scenario-help">逐步模式每次执行明确选择的下一步，进度由执行端保存。</p><Button variant="ghost" onPress={()=>void perform(()=>discardStart(adapter,"scenario"),"已放弃场景启动重试。")}>放弃未确认的场景启动请求</Button></LazyDetails></Panel><Panel className="scenario-results" title="步骤与断言" description="选择终端查看步骤，点击请求追踪报文。" actions={task&&<span className={`tag state-${task.state}`}>{stateNames[task.state]}</span>}>{task?<><div className="toolbar"><span className="hint mono" title={task.id}>{task.id.slice(0,24)}</span><Button variant="secondary" isDisabled={busy||task.state!=="running"} onPress={()=>void stop(task.id)}><Square size={13}/>取消</Button></div><ScenarioSteps key={task.id} adapter={adapter} task={task} perform={perform} busy={busy} onTrace={onTrace} active={active}/><LazyDetails summary="查看完整任务快照"><TaskSnapshot adapter={adapter} taskId={task.id}/></LazyDetails></>:<Empty>运行一个场景，或在左侧选择已有任务。</Empty>}</Panel></div>;
}
