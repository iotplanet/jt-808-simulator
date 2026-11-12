import {InlineAlert} from './inline-alert';
import {Chip} from '@heroui/react/chip';
import type {PacketCursor} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button} from './ui';
import {Empty} from './components';
import {MonitorFact,ToolDataView,ToolTable} from './project-data-view';
import {metricFields,metricGapPresentation,metricValue,record} from './monitor-presenters';
import {recordingCount,recordingRange,recordingTime} from './recording-status';
import {useProjectPoll} from './project-poll';
import {PageNavigation} from './page-navigation';
import {useCursorPagination} from './use-cursor-pagination';

export function MetricTool({adapter,runId,terminalId,from,until,onError}:{adapter:ProjectAdapter;runId:string;terminalId:string;from:string;until:string;onError:(error:unknown)=>void}){
 const pagination=useCursorPagination<PacketCursor>(`cursor:${terminalId}:${from}:${until}`);const before=pagination.before;
 const history=useProjectPoll(()=>terminalId?adapter.call('runMetrics',{runId,query:{terminalId,from:from||null,until:until||null,before,limit:50}}):Promise.resolve(null),[adapter,runId,terminalId,from,until,before],onError,5000);
 const cumulative=record(history?.cumulative[terminalId]);
 const amount=(counts:unknown,key:string)=>recordingCount(metricValue(counts,key));
 return <ToolDataView name="指标历史" value={history}>
  {!terminalId?<Empty>选择终端后查看累计指标与时间桶。</Empty>:!history?<Empty>正在读取所选终端指标…</Empty>:<>
   <section className="monitor-data-section"><h3>本次运行累计 · 所选终端</h3><p className="hint">不受上方时间筛选、历史翻页或明细清理影响。以下为最近保存的累计检查点，缺少的值显示“未提供”。</p>
    <dl className="monitor-fact-grid">{metricFields.map(([key,label,tone])=>{const value=metricValue(cumulative,key);return <MonitorFact key={key} title={label} tone={value===undefined?'default':tone==='danger'||tone==='warning'?value>0?tone:'success':tone}>{amount(cumulative,key)}</MonitorFact>;})}</dl>
   </section>
   {history.gaps.length>0&&<section className="monitor-data-section"><h3>历史明细的保留与采样</h3><p className="hint">以下为整次运行的指标记录状态，未按当前终端或时间筛选；明细缺口不等于协议交互失败。</p>{history.gaps.map((gap,i)=>{const notice=metricGapPresentation(gap);return <InlineAlert status={notice.normal?'default':'warning'} className="monitor-data-notice" key={`${gap.reason}-${i}`} title={notice.title}><p>{notice.description}</p><span>{recordingRange(gap.firstAt,gap.lastAt)}（本地时间）</span></InlineAlert>;})}</section>}
   <section className="monitor-data-section"><h3>时间桶明细 · 每桶增量</h3><p className="hint">每 5 秒刷新当前页，每页最多 50 个时间桶，按时间从新到旧展示。时间筛选作用于桶起点；首尾桶可能只覆盖部分运行时间，缺失的桶不会补零。</p>
    {(from||until)&&<p className="hint">桶起点范围：{from?recordingTime(from):'不限'} ～ {until?recordingTime(until):'不限'}</p>}
    <div className="project-toolbar"><PageNavigation label="指标历史分页" page={pagination.page} hasNext={Boolean(history.next)} summary={<><span>第 {pagination.page+1} 页 · 当前页 {history.buckets.length} 桶</span><Button isDisabled={!before} onPress={pagination.reset}>最新指标</Button></>} onPageChange={next=>pagination.change(next,history.next)} previousLabel="较新指标" nextLabel="更早指标"/></div>
    {history.buckets.length?<ToolTable label="终端指标时间桶" columns={['桶起点（本地）','桶宽','发送 / 接收消息','成功','失败 / 超时','重试','确认位置点']} rows={history.buckets.map((bucket,i)=>({key:`${bucket.bucketAt}-${bucket.bucketSeconds}-${i}`,cells:[<time>{recordingTime(bucket.bucketAt)}</time>,`${recordingCount(bucket.bucketSeconds)} 秒`,<span className="mono">{amount(bucket.counts,'sentMessages')} / {amount(bucket.counts,'receivedMessages')}</span>,<Chip size="sm" variant="soft" color={metricValue(bucket.counts,'successfulOperations')===undefined?'default':'success'}>{amount(bucket.counts,'successfulOperations')}</Chip>,<span className="mono">{amount(bucket.counts,'failedOperations')} / {amount(bucket.counts,'timedOutOperations')}</span>,amount(bucket.counts,'retries'),amount(bucket.counts,'confirmedPositionPoints')]}))}/>:<Empty>当前筛选范围内没有保留的时间桶，累计值见上方。</Empty>}
   </section>
  </>}
 </ToolDataView>;
}
