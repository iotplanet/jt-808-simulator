import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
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
 useWorkbenchTranslation();
 const pagination=useCursorPagination<PacketCursor>(`cursor:${terminalId}:${from}:${until}`);const before=pagination.before;
 const history=useProjectPoll(()=>terminalId?adapter.call('runMetrics',{runId,query:{terminalId,from:from||null,until:until||null,before,limit:50}}):Promise.resolve(null),[adapter,runId,terminalId,from,until,before],onError,5000);
 const cumulative=record(history?.cumulative[terminalId]);
 const amount=(counts:unknown,key:string)=>recordingCount(metricValue(counts,key));
 return <ToolDataView name={t('monitor:metrics.history')} value={history}>
  {!terminalId?<Empty>{t('monitor:metrics.choose')}</Empty>:!history?<Empty>{t('monitor:metrics.loading')}</Empty>:<>
   <section className="monitor-data-section"><h3>{t('monitor:metrics.total')}</h3><p className="hint">{t('monitor:metrics.totalHint')}</p>
    <dl className="monitor-fact-grid">{metricFields.map(([key,label,tone])=>{const value=metricValue(cumulative,key);return <MonitorFact key={key} title={label()} tone={value===undefined?'default':tone==='danger'||tone==='warning'?value>0?tone:'success':tone}>{amount(cumulative,key)}</MonitorFact>;})}</dl>
   </section>
   {history.gaps.length>0&&<section className="monitor-data-section"><h3>{t('monitor:metrics.retention')}</h3><p className="hint">{t('monitor:metrics.retentionHint')}</p>{history.gaps.map((gap,i)=>{const notice=metricGapPresentation(gap);return <InlineAlert status={notice.normal?'default':'warning'} className="monitor-data-notice" key={`${gap.reason}-${i}`} title={notice.title}><p>{notice.description}</p><span>{t('monitor:metrics.localRange',{range:recordingRange(gap.firstAt,gap.lastAt)})}</span></InlineAlert>;})}</section>}
   <section className="monitor-data-section"><h3>{t('monitor:metrics.buckets')}</h3><p className="hint">{t('monitor:metrics.bucketHint')}</p>
    {(from||until)&&<p className="hint">{t('monitor:metrics.range',{from:from?recordingTime(from):t('monitor:metrics.unlimited'),until:until?recordingTime(until):t('monitor:metrics.unlimited')})}</p>}
    <div className="project-toolbar"><PageNavigation label={t('monitor:metrics.pagination')} page={pagination.page} hasNext={Boolean(history.next)} summary={<><span>{t('monitor:metrics.page',{page:formatNumber(pagination.page+1),count:history.buckets.length})}</span><Button isDisabled={!before} onPress={pagination.reset}>{t('monitor:metrics.latest')}</Button></>} onPageChange={next=>pagination.change(next,history.next)} previousLabel={t('monitor:metrics.newer')} nextLabel={t('monitor:metrics.older')}/></div>
    {history.buckets.length?<ToolTable label={t('monitor:metrics.table')} columns={[t('monitor:metrics.bucketStart'),t('monitor:metrics.bucketWidth'),t('monitor:metrics.messages'),t('monitor:metrics.success'),t('monitor:metrics.failures'),t('monitor:metrics.retries'),t('monitor:metrics.confirmed')]} rows={history.buckets.map((bucket,i)=>({key:`${bucket.bucketAt}-${bucket.bucketSeconds}-${i}`,cells:[<time>{recordingTime(bucket.bucketAt)}</time>,t('monitor:metrics.seconds',{count:recordingCount(bucket.bucketSeconds)}),<span className="mono">{amount(bucket.counts,'sentMessages')} / {amount(bucket.counts,'receivedMessages')}</span>,<Chip size="sm" variant="soft" color={metricValue(bucket.counts,'successfulOperations')===undefined?'default':'success'}>{amount(bucket.counts,'successfulOperations')}</Chip>,<span className="mono">{amount(bucket.counts,'failedOperations')} / {amount(bucket.counts,'timedOutOperations')}</span>,amount(bucket.counts,'retries'),amount(bucket.counts,'confirmedPositionPoints')]}))}/>:<Empty>{t('monitor:metrics.empty')}</Empty>}
   </section>
  </>}
 </ToolDataView>;
}
