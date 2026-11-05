import {Chip} from '@heroui/react/chip';
import {Popover} from '@heroui/react/popover';
import {useState} from 'react';
import type {ProjectRunSummary,RunHealth} from './contracts';
import {Button,Details} from './ui';
import {runHealthLabel,runHealthNotices,terminalConnectionSummary} from './project-health';

export function RunHealthBadge({health}:{health:RunHealth}){
 return <Chip size="sm" variant="soft" color={health.state==='degraded'?'warning':'default'} title="本次运行的异常记录摘要，包含累计异常；当前连接状态见终端列表。">{runHealthLabel(health)}</Chip>;
}

export function RunHealthSummary({run,snapshot,onShowAnomalies,compact=false}:{run:ProjectRunSummary;snapshot?:unknown;onShowAnomalies?:()=>void;compact?:boolean}){
 const [open,setOpen]=useState(false);
 const connections=terminalConnectionSummary(snapshot);
 const notices=runHealthNotices(run.health,snapshot);
 const received=run.health.lastReceivedAt;
 const receivedDate=received?new Date(received):undefined;
 if(!connections&&!notices.length&&run.health.state==='healthy')return null;
 const current=connections&&<div className="run-health-current"><span>{run.lifecycle==='finished'?'结束时终端':'当前终端'}</span><strong>{connections.online} / {connections.total} 在线</strong><span className={connections.reconnecting?'warning':undefined}>{connections.reconnecting} 等待重连</span><span className={connections.failed?'failure':undefined}>{connections.failed} 失败</span>{connections.other>0&&<span>{connections.other} 其他状态</span>}</div>;
 const evidence=<>
   <p className="hint">超时、失败步骤和观测丢弃按本次运行累计，恢复后仍保留。当前连接状态请看终端列表。</p>
   <dl className="run-health-reasons">{notices.map(notice=><div key={notice.key}><dt>{notice.title}</dt><dd>{notice.description}</dd></div>)}</dl>
   <div className="run-health-footer">{receivedDate&&!Number.isNaN(receivedDate.getTime())&&<span className="hint">最近收报 <time dateTime={received!}>{receivedDate.toLocaleString('zh-CN',{hour12:false})}</time></span>}{onShowAnomalies&&<Button variant="ghost" onPress={()=>{setOpen(false);onShowAnomalies();}}>查看异常上下文</Button>}</div>
 </>;
 if(compact)return <Popover isOpen={open} onOpenChange={setOpen}><Button variant="ghost" className={run.health.state==='degraded'?'warning':''} aria-label="查看运行状态与异常记录" title={notices.map(notice=>notice.title).join('；')||runHealthLabel(run.health)}>{run.health.state==='degraded'?`异常记录${notices.length?` · ${notices.length} 类`:''}`:'状态详情'}</Button><Popover.Content placement="bottom start" className="run-health-popover"><Popover.Dialog><Popover.Heading>运行状态与异常记录</Popover.Heading>{current}{notices.length?evidence:<p className="hint">{runHealthLabel(run.health)}。</p>}</Popover.Dialog></Popover.Content></Popover>;
 return <section className="run-health-summary" aria-label="运行状态说明">
  {current}
  {notices.length>0||run.health.state==='degraded'?<Details className="run-health-notices" summary={<span className="run-health-notice-heading"><span className="warning">本次运行异常记录</span><span className="run-health-notice-preview">{notices.length?notices.map(notice=>notice.title).join(' · '):'有异常记录，详情尚未提供'}</span></span>}>
   {evidence}
  </Details>:null}
 </section>;
}
