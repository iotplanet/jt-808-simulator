import {Chip} from '@heroui/react/chip';
import {Popover} from '@heroui/react/popover';
import {Database,HardDrive,ShieldCheck} from 'lucide-react';
import {useState} from 'react';
import type {PacketGap,ProjectRunMonitor} from './contracts';
import {Button} from './ui';
import {Empty,JsonView} from './components';
import {object} from './terminal-traffic';
import {ProjectToolTabs} from './project-tool-tabs';
import {MonitorFact as Fact,type FactTone} from './project-data-view';
import {packetPersistenceHealth,recordingBytes,recordingCount,recordingGapNotice,recordingRange,recordingTime} from './recording-status';

export function RecordingGaps({gaps,persistence,onShowRecording}:{gaps:PacketGap[];persistence:unknown;onShowRecording:()=>void}){
 const [open,setOpen]=useState(false);
 if(!gaps.length)return null;
 const health=packetPersistenceHealth(persistence);
 const notices=gaps.map(gap=>({gap,...recordingGapNotice(gap,health)}));
 const incomplete=notices.some(notice=>!notice.normal);
 return <Popover isOpen={open} onOpenChange={setOpen}><Button variant="ghost" tone={incomplete?'warning':undefined} aria-label="记录保存说明" title="查看本次运行的收发记录保存说明"><Database size={14}/>{incomplete?'记录不完整':'旧记录已清理'}</Button><Popover.Content placement="bottom end" className="recording-gap-popover"><Popover.Dialog><Popover.Heading>收发记录保存说明</Popover.Heading>
  <div className="recording-status-heading"><Chip size="sm" variant="soft" color={incomplete?'warning':'default'}>{incomplete?'收发记录不完整':'早期记录已清理'}</Chip><span className="hint">本次运行 · 所有终端</span></div>
  <p className="hint">以下为整次运行的记录汇总，未按当前终端或时间筛选。记录缺失数量不代表网络丢包，实际交互结果请看成功、失败和超时统计。</p>
  <dl className="recording-gap-list">{notices.map(({gap,title,description,count},index)=><div key={`${gap.reason}-${index}`}><dt>{title}<span>{count}</span></dt><dd>{description}</dd><dd>首末时间（本地） <time title={recordingRange(gap.firstAt,gap.lastAt)}>{recordingRange(gap.firstAt,gap.lastAt)}</time></dd></div>)}</dl>
  <Button variant="ghost" onPress={()=>{setOpen(false);onShowRecording();}}>查看记录状态</Button>
 </Popover.Dialog></Popover.Content></Popover>;
}

const lossTone=(count:number|undefined):FactTone=>count===undefined?'default':count>0?'warning':'success';
export function RecordingStatus({monitor}:{monitor:ProjectRunMonitor|undefined}){
 const [view,setView]=useState<'visual'|'json'>('visual');
 if(!monitor)return <Empty>正在读取记录保存状态…</Empty>;
 const observation=monitor.observation;
 const persistence=packetPersistenceHealth(object(monitor.snapshot).packetPersistence);
 const dropped=monitor.run.health.droppedObservations;
 const incomplete=dropped>0||!!persistence?.lastError||observation.oversizedEvents>0||monitor.run.health.reasons.includes('packet persistence failure');
 const pending=persistence?.pendingEvents;
 const range=observation.oldestAt||observation.newestAt?recordingRange(observation.oldestAt,observation.newestAt):'当前缓存为空';
 return <section className="recording-status" aria-label="本次运行记录保存状态">
 <ProjectToolTabs label="记录保存显示方式" regionLabel="记录保存视图" tabs={recordingViews} active={view} onSelect={setView} className="recording-views">
 {view==='json'?<JsonView label="记录保存原始数据" value={{observation,packetPersistence:persistence,health:monitor.run.health}}/>:<>
  <div className="recording-status-heading"><Chip size="sm" variant="soft" color={incomplete?'warning':'success'}>{incomplete?'收发记录不完整':'未报告记录丢弃'}</Chip><span className="hint">时间均为本地时间</span></div>
  <p className="hint">这里说明监控记录能否完整回看。终端是否通信成功，请查看成功、失败和超时统计；正常清理旧记录不会减少累计指标。</p>
  <div className="recording-status-sections">
   <section><h3><Chip size="sm" variant="soft" color={incomplete?'warning':'success'}><ShieldCheck size={14} aria-hidden="true"/></Chip>记录完整性</h3><dl className="recording-facts">
    <Fact title="采集队列未接收" tone={lossTone(observation.queueDroppedEvents)} hint="事件未进入后续记录流程。">{recordingCount(observation.queueDroppedEvents)} 条</Fact>
    <Fact title="保存队列未保存" tone={lossTone(persistence?.droppedEvents)} hint="队列已满、已关闭或写入错误可能造成记录缺失。">{persistence?`${recordingCount(persistence.droppedEvents)} 条`:'状态未提供'}</Fact>
    <Fact title="超大记录未缓存" tone={lossTone(observation.oversizedEvents)} hint="记录超过单条缓存容量限制。">{recordingCount(observation.oversizedEvents)} 条</Fact>
    {(persistence?.firstLostAt||persistence?.lastLostAt)&&<Fact title="未保存记录的首末时间" tone="time">{recordingRange(persistence.firstLostAt,persistence.lastLostAt)}</Fact>}
   </dl></section>
   <section><h3><Chip size="sm" variant="soft" color="accent"><Database size={14} aria-hidden="true"/></Chip>近期显示缓存</h3><dl className="recording-facts">
    <Fact title="当前记录" tone="accent">{recordingCount(observation.retainedEvents)} / {recordingCount(observation.capacityEvents)} 条</Fact>
    <Fact title="当前占用" tone="accent">{recordingBytes(observation.retainedBytes)} / {recordingBytes(observation.capacityBytes)}</Fact>
    <Fact title="最长缓存时间" tone="time">{recordingCount(observation.maxAgeSeconds)} 秒</Fact>
    <Fact title="正常清理的旧记录" tone="accent" hint={`按容量或时间淘汰，属于保留策略；其中到期 ${recordingCount(observation.expiredEvents)} 条。`}>{recordingCount(observation.evictedEvents)} 条</Fact>
    <Fact title="当前缓存时间范围" tone={observation.oldestAt||observation.newestAt?'time':'default'} hint="缓存为空不代表磁盘历史也已清空。">{range}</Fact>
   </dl></section>
   <section><h3><Chip size="sm" variant="soft" color={persistence?.lastError?'danger':'accent'}><HardDrive size={14} aria-hidden="true"/></Chip>后台保存</h3><dl className="recording-facts">
    <Fact title="等待保存" tone={pending===undefined?'default':pending===0?'success':'accent'}>{pending===undefined?'状态未提供':pending===0?'0 条 · 当前无积压':`${recordingCount(pending)} 条`}</Fact>
    <Fact title="最近保存时间" tone="time">{recordingTime(persistence?.lastPersistedAt??monitor.run.health.lastPersistedAt)}</Fact>
    <Fact title="最近写入错误" tone={persistence?.lastError?'danger':persistence?.lastError===null?'success':'default'} hint={persistence?.lastError??undefined}>{persistence?.lastError?'保存曾发生错误':persistence?.lastError===null?'未记录写入错误':'状态未提供'}</Fact>
   </dl></section>
  </div>
 </>}
 </ProjectToolTabs>
 </section>;
}
const recordingViews=[['visual','可视化'],['json','原始 JSON']] as const;
