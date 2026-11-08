import {formatDateTime} from './display-time';
import {Chip} from '@heroui/react/chip';
import {Popover} from '@heroui/react/popover';
import {useState,type ReactNode} from 'react';
import type {ProjectRunSummary,RunHealth} from './contracts';
import {Button,Details} from './ui';
import {recordingOnlyHealth,runHealthLabel,runHealthNotices,terminalConnectionSummary} from './project-health';

export function RunHealthBadge({health}:{health:RunHealth}){
 return <Chip size="sm" variant="soft" color={health.state==='degraded'?'warning':'default'} title="汇总本次运行的交互告警与记录完整性，包含累计状态；当前连接状态见终端列表。">{runHealthLabel(health)}</Chip>;
}

export function RunHealthSummary({run,snapshot,onShowAnomalies,onShowRecording,compact=false,trigger,triggerLabel,triggerIconOnly=false}:{run:ProjectRunSummary;snapshot?:unknown;onShowAnomalies?:()=>void;onShowRecording?:()=>void;compact?:boolean;trigger?:ReactNode;triggerLabel?:string;triggerIconOnly?:boolean}){
 const [open,setOpen]=useState(false);
 const connections=terminalConnectionSummary(snapshot);
 const notices=runHealthNotices(run.health,snapshot);
 const recordingOnly=recordingOnlyHealth(run.health);
 const received=run.health.lastReceivedAt;
 const receivedDate=received?new Date(received):undefined;
 if(!connections&&!notices.length&&run.health.state==='healthy')return null;
 const current=connections&&<div className="run-health-current"><span>{run.lifecycle==='finished'?'结束时终端':'当前终端'}</span><strong>{connections.online} / {connections.total} 在线</strong><span className={connections.reconnecting?'warning':undefined}>{connections.reconnecting} 等待重连</span><span className={connections.failed?'failure':undefined}>{connections.failed} 失败</span>{connections.other>0&&<span>{connections.other} 其他状态</span>}</div>;
 const evidence=<>
   <p className="hint">超时、失败步骤和未保存记录按本次运行累计，恢复后仍保留。记录不完整不代表协议交互失败，当前连接状态请看终端列表。</p>
   <dl className="run-health-reasons">{notices.map(notice=><div key={notice.key}><dt>{notice.title}</dt><dd>{notice.description}</dd></div>)}</dl>
   <div className="run-health-footer">{receivedDate&&!Number.isNaN(receivedDate.getTime())&&<span className="hint">最近收报 <time dateTime={received!}>{formatDateTime(received)}</time></span>}{onShowRecording&&notices.some(notice=>notice.key==='observation queue overflow'||notice.key==='packet persistence failure')&&<Button variant="ghost" onPress={()=>{setOpen(false);onShowRecording();}}>查看记录状态</Button>}{onShowAnomalies&&!recordingOnly&&<Button variant="ghost" onPress={()=>{setOpen(false);onShowAnomalies();}}>查看异常上下文</Button>}</div>
 </>;
 if(compact)return <Popover isOpen={open} onOpenChange={setOpen}><Button variant="ghost" className={run.health.state==='degraded'?'warning':''} isIconOnly={triggerIconOnly} aria-label={triggerLabel??'查看运行状态与记录说明'} title={notices.map(notice=>notice.title).join('；')||runHealthLabel(run.health)}>{trigger??(run.health.state==='degraded'?`${runHealthLabel(run.health)}${notices.length?` · ${notices.length} 类`:''}`:'状态详情')}</Button><Popover.Content placement="bottom start" className="run-health-popover"><Popover.Dialog><Popover.Heading>运行状态与记录说明</Popover.Heading>{current}{notices.length?evidence:<p className="hint">{runHealthLabel(run.health)}。</p>}</Popover.Dialog></Popover.Content></Popover>;
 return <section className="run-health-summary" aria-label="运行状态说明">
  {current}
  {notices.length>0||run.health.state==='degraded'?<Details className="run-health-notices" summary={<span className="run-health-notice-heading"><span className="warning">{recordingOnly?'本次运行记录不完整':'本次运行状态说明'}</span><span className="run-health-notice-preview">{notices.length?notices.map(notice=>notice.title).join(' · '):'有异常记录，详情尚未提供'}</span></span>}>
   {evidence}
  </Details>:null}
 </section>;
}
