import {useViewState} from './view-state';
import {useEffect,useRef,useState} from 'react';
import {Chip} from '@heroui/react/chip';
import type {Json,ProjectConfig} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button} from './ui';
import {Empty} from './components';
import {MonitorFact,ToolDataView,ToolTable,ValueDetails} from './project-data-view';
import {frozenGroups,record,word} from './monitor-presenters';
import {recordingBytes,recordingCount} from './recording-status';

export function FrozenTool({adapter,runId,onError}:{adapter:ProjectAdapter;runId:string;onError:(error:unknown)=>void}){
 const [frozen,setFrozen]=useViewState<Json|undefined>('frozen',undefined,'data');const [failed,setFailed]=useState(false);const [revision,setRevision]=useState(0);
 const error=useRef(onError);error.current=onError;
 useEffect(()=>{let alive=true;setFailed(false);void adapter.call('runFrozen',{runId}).then(value=>{if(alive)setFrozen(value);}).catch(e=>{if(alive){setFailed(true);error.current(e);}});return()=>{alive=false;};},[adapter,runId,revision]);
 return <ToolDataView name="冻结配置" value={frozen}>
  {failed?<Empty>读取失败。<Button onPress={()=>setRevision(value=>value+1)}>重试读取冻结配置</Button></Empty>:frozen===undefined?<Empty>正在读取启动时的配置快照…</Empty>:<FrozenConfig value={frozen}/>}
 </ToolDataView>;
}
function FrozenConfig({value}:{value:Json}){
 const profile=record(record(value).profile);
 if(!Array.isArray(profile.groups))return <Empty>执行端返回的配置格式无法可视化，请切换到原始 JSON 查看。</Empty>;
 const config=value as unknown as ProjectConfig;
 const groups=frozenGroups(config);const execution=config.execution;const retention=config.retention;
 const reference=record(config.reference);
 return <>
  <div className="monitor-data-heading"><Chip size="sm" variant="soft" color="accent">启动时快照 · 只读</Chip><span className="hint">后续保存项目配置不会改变本次运行。</span></div>
  <section className="monitor-data-section"><h3>模拟终端与目标</h3><dl className="monitor-fact-grid"><MonitorFact title="终端总数" tone="accent">{recordingCount(groups.reduce((total,group)=>total+group.count,0))}</MonitorFact><MonitorFact title="终端分组" tone="accent">{recordingCount(groups.length)}</MonitorFact><MonitorFact title="启动爬坡" tone="time">{word(config.profile.rampUp,'使用默认值')}</MonitorFact></dl>
   <ToolTable label="冻结终端分组" columns={['分组 / 协议','目标地址','数量','号段（保留前导零）','场景']} rows={groups.map(group=>({key:group.key,cells:[<>{group.name}<small>JT/T 808-{group.version}</small></>,<><Chip size="sm" variant="soft" color={group.server.transport==='tcp'?'accent':'success'}>{group.server.transport.toUpperCase()}</Chip><small className="mono">{group.server.host}:{group.server.port}</small></>,recordingCount(group.count),<><code>{group.start}</code><small className="mono">～ {group.end}</small></>,<span className="monitor-value">{group.scenario}</span>]}))}/>
  </section>
  <div className="monitor-data-columns"><section className="monitor-data-section"><h3>运行策略</h3><dl className="recording-facts">
   <MonitorFact title="运行时长" tone="time">{execution.duration.mode==='continuous'?'持续运行，直到手动停止':execution.duration.duration}</MonitorFact>
   <MonitorFact title="重连策略" tone="accent">{execution.reconnect.mode==='continuous'?'持续尝试重连':`最多重连 ${recordingCount(execution.reconnect.attempts)} 次`}</MonitorFact>
   <MonitorFact title="失败后行为" tone={execution.failure==='stopProject'?'warning':'default'}>{execution.failure==='stopProject'?'停止项目':'继续运行'}</MonitorFact>
   <MonitorFact title="恢复动作" tone="accent">{execution.recovery.source==='disabled'?'不执行恢复动作':execution.recovery.source==='builtin'?'内置恢复动作':execution.recovery.reference}</MonitorFact>
  </dl></section><section className="monitor-data-section"><h3>记录保留</h3><dl className="recording-facts">
   <MonitorFact title="近期报文" tone="accent">{recordingCount(retention.recentSeconds)} 秒 / {recordingBytes(retention.recentBytes)}</MonitorFact>
   <MonitorFact title="异常前后窗口" tone="time">前 {recordingCount(retention.anomalyBeforeSeconds)} 秒 / 后 {recordingCount(retention.anomalyAfterSeconds)} 秒</MonitorFact>
   <MonitorFact title="异常证据容量" tone="accent">{recordingBytes(retention.anomalyBytes)}</MonitorFact>
   <MonitorFact title="指标桶宽 / 保存期限" tone="time">{recordingCount(retention.metricBucketSeconds)} 秒 / {recordingCount(retention.metricRetentionSeconds)} 秒</MonitorFact>
   <MonitorFact title="运行历史上限">{recordingCount(retention.historyRuns)} 次</MonitorFact>
  </dl><p className="hint">这里是项目配置值，实际保留还受执行端保护上限约束。</p></section></div>
  <div className="monitor-data-columns"><section className="monitor-data-section"><h3>连接与协议限制</h3>{config.profile.limits?<ValueDetails value={config.profile.limits}/>:<p className="hint">使用执行端默认连接限制。</p>}</section><section className="monitor-data-section"><h3>生成参数</h3>{config.profile.generation?<ValueDetails value={config.profile.generation}/>:<p className="hint">使用默认生成参数。</p>}</section></div>
  <section className="monitor-data-section"><h3>场景资源与参考服务</h3><p className="hint">参考服务：{config.reference===null?'未配置':`已配置 · ${word(reference.baseUrl??record(reference.config).baseUrl,'具体设置见原始 JSON')}`}。资源正文与完整设置可在原始 JSON 中查看。</p>
   {Object.keys(config.resources).length?<ToolTable label="冻结场景资源" columns={['资源名称','文本长度']} rows={Object.entries(config.resources).map(([name,source])=>({key:name,cells:[<code>{name}</code>,`${recordingCount(source.length)} 字符`]}))}/>:<p className="hint">没有内嵌场景资源。</p>}
  </section>
 </>;
}
