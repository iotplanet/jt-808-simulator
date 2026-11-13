import {formatDateTime} from './display-time';
import {Chip} from '@heroui/react/chip';
import {Disclosure} from '@heroui/react/disclosure';
import {useState,type ReactNode} from 'react';
import {Button,Details} from './ui';
import {JsonView} from './components';
import {InlineAlert} from './inline-alert';
import type {ProjectSummary} from './contracts';
import type {ProjectControlReceipt} from './project-state';

/** Project actions share one strip; the terminal tool tabs keep their own scope. */
export function ProjectControlBar({project,receipt,children,reportAction}:{project:Pick<ProjectSummary,'id'|'name'>;receipt?:ProjectControlReceipt;children?:ReactNode;reportAction?:ReactNode}){
 const [expanded,setExpanded]=useState(false);
 return <Disclosure className="project-control" isExpanded={expanded} onExpandedChange={setExpanded}>
  <div className="project-run-strip">{children??<span>当前项目 {project.name}</span>}<div className="project-run-actions">{reportAction}<Disclosure.Heading><Button slot="trigger" title="查看当前项目最近一次启动或停止的返回结果">控制结果<Disclosure.Indicator/></Button></Disclosure.Heading></div></div>
  <Disclosure.Content className="project-control-panel"><Disclosure.Body>{expanded&&<ProjectControlResult project={project} receipt={receipt}/>}</Disclosure.Body></Disclosure.Content>
 </Disclosure>;
}

/** A command receipt explains acceptance; live connection state stays in the monitor. */
export function ProjectControlResult({project,receipt}:{project:Pick<ProjectSummary,'id'|'name'>;receipt?:ProjectControlReceipt}){
 const group=receipt?.group;const member=group?.members.find(item=>item.projectId===project.id);
 if(!receipt||!group||!member)return <InlineAlert status="accent" role="status" title="暂无控制结果">当前工作台还没有此项目的启动或停止返回结果。操作后可在这里查看请求、接受状态及关联运行。</InlineAlert>;
 const operation=receipt.operation==='start'?'启动':'停止';
 const explanation=member.error?`${operation}操作未接受：${member.error.message}`:receipt.operation==='start'?'启动请求已接受。终端连接、鉴权及场景执行结果请查看终端监控。':member.runId?'停止请求已接受，执行端正在回收端点。是否已完成请查看运行生命周期。':'停止请求已接受，本次请求没有需要停止的活动运行。';
 return <section className="project-control-result" aria-label="项目控制结果">
  <p className="hint">当前项目最近一次启动或停止操作的返回结果。请求被接受后，实际执行状态由终端监控和运行历史展示。</p>
  <dl className="project-facts">
   <dt>项目</dt><dd>{project.name}</dd>
   <dt>操作 / 接受状态</dt><dd><Chip size="sm" variant="soft" color={member.error?'danger':'success'}>{operation} · {member.error?'未接受':'已接受'}</Chip><p>{explanation}</p></dd>
   <dt>操作时间</dt><dd>{formatDateTime(group.createdAt)}</dd>
   <dt>请求 ID</dt><dd><code>{group.requestId}</code></dd>
   <dt>关联运行</dt><dd>{member.runId?<code>{member.runId}</code>:'本次未关联运行'}</dd>
   <dt>操作组 ID</dt><dd><code>{group.id}</code><small>本次请求包含 {group.members.length} 个项目，当前仅展示本项目的结果。</small></dd>
  </dl>
  <Details summary={<>查看本项目的返回数据</>}><JsonView value={{...group,members:[member]}}/></Details>
 </section>;
}
