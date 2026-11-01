import {useState} from "react";
import {Button} from "@heroui/react/button";
import type {HostAdapter,TaskSummary} from "./contracts";
import {JsonView,Panel} from "./components";
import type {Perform} from "./components";

export function ReferenceObservation({adapter,task,perform,busy}:{adapter:HostAdapter;task?:TaskSummary;perform:Perform;busy:boolean}) {
  const [selected,setSelected]=useState("");
  const [sessions,setSessions]=useState<unknown>();
  if(!task)return null;
  const snapshot=task.snapshot as {terminals?:{id:string;phoneNumber:string}[];referenceObservations?:unknown};
  const terminals=snapshot.terminals??[];
  const terminalId=terminals.some(t=>t.id===selected)?selected:terminals[0]?.id;
  return <Panel title="可选服务端观测" label="REFERENCE / READ ONLY"><p className="hint">参考 HTTP/SSE 由 Rust 执行端访问。事件来源为 xtreamSse；观测中断和服务端事件均不替代 808 应答与场景断言。</p><div className="toolbar"><select aria-label="参考观测终端" value={terminalId??""} onChange={event=>setSelected(event.target.value)}>{terminals.map(terminal=><option key={terminal.id} value={terminal.id}>{terminal.phoneNumber} / {terminal.id}</option>)}</select><Button isDisabled={busy||!terminalId||task.state!=="running"} onPress={()=>void perform(()=>adapter.call("referenceObserve",{taskId:task.id,terminalId:terminalId!,enabled:true}),"已请求订阅；观测状态见下方，服务端事件进入时间线。")}>订阅观测</Button><Button variant="secondary" isDisabled={busy||!terminalId||task.state!=="running"} onPress={()=>void perform(()=>adapter.call("referenceObserve",{taskId:task.id,terminalId:terminalId!,enabled:false}))}>停止观测</Button><Button variant="secondary" isDisabled={busy||!terminalId||task.state!=="running"} onPress={()=>void perform(async()=>{const value=await adapter.call("referenceSessions",{taskId:task.id,terminalId:terminalId!});setSessions(value);})}>查询参考会话</Button></div><JsonView value={snapshot.referenceObservations??{}}/>{sessions!==undefined&&<JsonView value={sessions}/>}</Panel>;
}
